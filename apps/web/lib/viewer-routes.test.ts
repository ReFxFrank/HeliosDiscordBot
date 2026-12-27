import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Viewer "Sign in with Twitch": /api/viewer/login and /api/viewer/callback.
 * Twitch is a fake fetch; the database is a fake with one server whose viewer
 * site is on (or off).
 */

const GUILD = '1569957462147080303';
const STATE = 'a'.repeat(48);
const BASE = 'https://thesleepyfroggo.com';

const site = vi.hoisted(() => ({
  config: {} as Record<string, unknown>,
  enabled: true,
}));
let cookieValue = '';
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => (cookieValue ? { value: cookieValue } : undefined) }),
}));
const twitchTokenRequest = vi.fn();
vi.mock('@refx/database', () => ({
  twitchTokenRequest,
  prisma: {
    guild: { findUnique: async () => ({ id: GUILD, name: 'Froggo', icon: null }) },
    guildModuleConfig: {
      findUnique: async () => ({ config: site.config, enabled: site.enabled }),
    },
  },
  twitchChannelLogin: (value: string) => value,
  // This server holds the channel (another server naming it gets no site: viewer-site.test).
  twitchChannelOwner: async () => ({ guildId: GUILD }),
  viewerSessionsSince: async () => null,
}));
const counts = new Map<string, number>();
vi.mock('./redis', () => ({
  getRedis: () => ({
    incr: async (key: string) => {
      counts.set(key, (counts.get(key) ?? 0) + 1);
      return counts.get(key) as number;
    },
    expire: async () => 1,
  }),
}));

const login = await import('../app/api/viewer/login/route');
const callback = await import('../app/api/viewer/callback/route');
const { VIEWER_SESSION_COOKIE, verifyViewerSession } = await import('./viewer-session');

const OPEN = {
  channel: 'thesleepyfroggo',
  points: { enabled: true, name: 'Ribbits' },
  rewards: {
    viewerSite: true,
    rewards: [{ id: 'hug', title: 'Hug', command: 'hug', cost: 10, allowWeb: true }],
  },
};

const fetchMock = vi.fn();
const calls = () => fetchMock.mock.calls.map((call) => String(call[0]));

function twitchAnswers(identity: Record<string, unknown> | null = { client_id: 'client', user_id: '42', login: 'FrogFan' }) {
  fetchMock.mockImplementation(async (url: string) => {
    if (url.endsWith('/oauth2/validate')) {
      return identity ? Response.json(identity) : new Response('', { status: 401 });
    }
    if (url.endsWith('/helix/users')) return Response.json({ data: [{ id: '42', display_name: 'FrogFan' }] });
    if (url.endsWith('/oauth2/revoke')) return new Response('');
    throw new Error(`unexpected ${url}`);
  });
}

const cookieHeader = (res: Response) => res.headers.getSetCookie?.() ?? [];
const sessionCookie = (res: Response) =>
  cookieHeader(res)
    .find((line) => line.startsWith(`${VIEWER_SESSION_COOKIE}=`))
    ?.split(';')[0]
    ?.slice(VIEWER_SESSION_COOKIE.length + 1);

beforeEach(() => {
  process.env.TWITCH_CLIENT_ID = 'client';
  process.env.TWITCH_CLIENT_SECRET = 'secret';
  process.env.AUTH_SECRET = 'viewer-route-test-secret';
  process.env.AUTH_URL = BASE;
  site.config = OPEN;
  site.enabled = true;
  cookieValue = '';
  counts.clear();
  twitchTokenRequest.mockReset();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

const get = (handler: { GET: (r: Request) => Promise<Response> }, path: string, ip = '1.2.3.4') =>
  handler.GET(new Request(`${BASE}${path}`, { headers: { 'cf-connecting-ip': ip } }));

describe('/api/viewer/login', () => {
  it('sends the viewer to Twitch with no scopes and a state cookie for /api/viewer', async () => {
    const res = await get(login, `/api/viewer/login?guild=${GUILD}&to=me`);
    const location = new URL(res.headers.get('location') ?? '');
    expect(location.origin + location.pathname).toBe('https://id.twitch.tv/oauth2/authorize');
    expect(location.searchParams.get('scope')).toBe('');
    expect(location.searchParams.get('response_type')).toBe('code');
    expect(location.searchParams.get('redirect_uri')).toBe(`${BASE}/api/viewer/callback`);
    const state = location.searchParams.get('state') ?? '';
    expect(state).toMatch(/^[0-9a-f]{48}$/);
    const cookie = cookieHeader(res).find((line) => line.startsWith('hopps_viewer_oauth='))!;
    expect(cookie).toContain(`hopps_viewer_oauth=${state}.${GUILD}.me`);
    expect(cookie).toMatch(/Path=\/api\/viewer/);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/Secure/i);
    expect(cookie).toMatch(/SameSite=lax/i);
    expect(cookie).toMatch(/Max-Age=600/);
  });

  it('404s a bad server id, a server without the site, and the site switched off', async () => {
    expect((await get(login, '/api/viewer/login?guild=evil.com')).status).toBe(404);
    expect((await get(login, '/api/viewer/login')).status).toBe(404);
    site.config = { ...OPEN, rewards: { ...OPEN.rewards, viewerSite: false } };
    expect((await get(login, `/api/viewer/login?guild=${GUILD}`)).status).toBe(404);
    site.config = OPEN;
    site.enabled = false;
    expect((await get(login, `/api/viewer/login?guild=${GUILD}`)).status).toBe(404);
  });

  it('limits sign-ins per IP', async () => {
    const statuses = [];
    for (let i = 0; i < 11; i++) statuses.push((await get(login, `/api/viewer/login?guild=${GUILD}`)).status);
    expect(statuses.slice(0, 10).every((status) => status === 307)).toBe(true);
    expect(statuses[10]).toBe(429);
    expect((await get(login, `/api/viewer/login?guild=${GUILD}`, '5.6.7.8')).status).toBe(307);
  });
});

describe('/api/viewer/callback', () => {
  const back = (result: string | null, page = '') =>
    `${BASE}/c/thesleepyfroggo${page}${result ? `?signin=${result}` : ''}`;

  it('signs the viewer in, revokes the token and goes back to the page they came from', async () => {
    cookieValue = `${STATE}.${GUILD}.me`;
    twitchTokenRequest.mockResolvedValue({ access_token: 'tok', refresh_token: 'ref', expires_in: 3600 });
    twitchAnswers();
    const res = await get(callback, `/api/viewer/callback?state=${STATE}&code=abc`);
    expect(res.headers.get('location')).toBe(back(null, '/me'));
    expect(twitchTokenRequest).toHaveBeenCalledWith({
      grant_type: 'authorization_code',
      code: 'abc',
      redirect_uri: `${BASE}/api/viewer/callback`,
    });
    expect(calls()).toEqual([
      'https://id.twitch.tv/oauth2/validate',
      'https://api.twitch.tv/helix/users',
      'https://id.twitch.tv/oauth2/revoke',
    ]);
    const session = verifyViewerSession(sessionCookie(res));
    expect(session).toMatchObject({ sub: '42', login: 'frogfan', name: 'FrogFan' });
    // The state cookie is cleared.
    expect(cookieHeader(res).find((line) => line.startsWith('hopps_viewer_oauth='))).toMatch(/Max-Age=0/);
  });

  it('goes back to the short address on the homepage channel’s site', async () => {
    process.env.HOMEPAGE_CHANNEL = 'thesleepyfroggo';
    try {
      cookieValue = `${STATE}.${GUILD}.me`;
      twitchTokenRequest.mockResolvedValue({ access_token: 'tok', refresh_token: 'ref', expires_in: 3600 });
      twitchAnswers();
      const res = await get(callback, `/api/viewer/callback?state=${STATE}&code=abc`);
      expect(res.headers.get('location')).toBe(`${BASE}/rewards/me`);
      cookieValue = `${'b'.repeat(48)}.${GUILD}.rewards`;
      const expired = await get(callback, `/api/viewer/callback?state=${STATE}&code=abc`);
      expect(expired.headers.get('location')).toBe(`${BASE}/rewards?signin=expired`);
    } finally {
      delete process.env.HOMEPAGE_CHANNEL;
    }
  });

  it('goes back to the TTS page, or to the part of the site that is open', async () => {
    twitchTokenRequest.mockResolvedValue({ access_token: 'tok', refresh_token: 'ref', expires_in: 3600 });
    cookieValue = `${STATE}.${GUILD}.tts`;
    site.config = { ...OPEN, tts: { enabled: true, web: { enabled: true } } };
    twitchAnswers();
    expect((await get(callback, `/api/viewer/callback?state=${STATE}&code=abc`)).headers.get('location')).toBe(
      back(null, '/tts'),
    );
    // TTS on the website switched off meanwhile: the catalogue instead.
    fetchMock.mockReset();
    site.config = OPEN;
    twitchAnswers();
    expect((await get(callback, `/api/viewer/callback?state=${STATE}&code=abc`)).headers.get('location')).toBe(
      back(null),
    );
    // Only TTS open: a viewer coming from the catalogue lands on the TTS page.
    fetchMock.mockReset();
    cookieValue = `${STATE}.${GUILD}.rewards`;
    site.config = { ...OPEN, rewards: { ...OPEN.rewards, rewards: [] }, tts: { enabled: true, web: { enabled: true } } };
    twitchAnswers();
    expect((await get(callback, `/api/viewer/callback?state=${STATE}&code=abc`)).headers.get('location')).toBe(
      back(null, '/tts'),
    );
  });

  it('comes back to the frogs, also with the rewards site closed', async () => {
    twitchTokenRequest.mockResolvedValue({ access_token: 'tok', refresh_token: 'ref', expires_in: 3600 });
    const boxes = { enabled: true };
    const closed = { channel: 'thesleepyfroggo', frogBox: boxes };
    for (const config of [{ ...OPEN, frogBox: boxes }, closed]) {
      site.config = config;
      const start = await get(login, `/api/viewer/login?guild=${GUILD}&to=frogs`);
      expect(start.status).toBe(307);
      expect(cookieHeader(start).join()).toContain(`.${GUILD}.frogs`);
      cookieValue = `${STATE}.${GUILD}.frogs`;
      fetchMock.mockReset();
      twitchAnswers();
      const res = await get(callback, `/api/viewer/callback?state=${STATE}&code=abc`);
      expect(res.headers.get('location')).toBe(back(null, '/frogs'));
      expect(sessionCookie(res)).toBeTruthy();
    }
    // The homepage channel's short address, with why it didn't work.
    process.env.HOMEPAGE_CHANNEL = 'thesleepyfroggo';
    try {
      const res = await get(callback, `/api/viewer/callback?state=${STATE}&error=access_denied`);
      expect(res.headers.get('location')).toBe(`${BASE}/frogs?signin=cancelled`);
    } finally {
      delete process.env.HOMEPAGE_CHANNEL;
    }
    // The box switched off meanwhile: the catalogue, or a 404 with nothing open.
    site.config = OPEN;
    const off = await get(callback, `/api/viewer/callback?state=${STATE}&error=access_denied`);
    expect(off.headers.get('location')).toBe(back('cancelled'));
    site.config = { channel: 'thesleepyfroggo' };
    expect((await get(callback, `/api/viewer/callback?state=${STATE}&error=access_denied`)).status).toBe(404);
  });

  it('refuses a state mismatch or a missing state cookie before touching Twitch', async () => {
    cookieValue = `${'b'.repeat(48)}.${GUILD}.rewards`;
    const res = await get(callback, `/api/viewer/callback?state=${STATE}&code=abc`);
    expect(res.headers.get('location')).toBe(back('expired'));
    cookieValue = '';
    expect((await get(callback, `/api/viewer/callback?state=${STATE}&code=abc`)).status).toBe(404);
    expect(twitchTokenRequest).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('never redirects anywhere but the validated server’s own site', async () => {
    cookieValue = `${STATE}.evil.com.me`;
    const res = await get(callback, `/api/viewer/callback?state=${STATE}&code=abc`);
    expect(res.status).toBe(404);
    expect(res.headers.get('location')).toBeNull();
    // Whatever the page part says, it's the catalogue or "me".
    cookieValue = `${STATE}.${GUILD}.https:%2F%2Fevil.com`;
    const other = await get(callback, `/api/viewer/callback?state=${STATE}&error=access_denied`);
    expect(other.headers.get('location')).toBe(back('cancelled'));
  });

  it('404s when the site was switched off before Twitch sent the viewer back', async () => {
    cookieValue = `${STATE}.${GUILD}.rewards`;
    // The site switch itself: with it on and no reward left, the mods' hub
    // (and so sign-in) is still open.
    site.config = { ...OPEN, rewards: { ...OPEN.rewards, viewerSite: false } };
    expect((await get(callback, `/api/viewer/callback?state=${STATE}&code=abc`)).status).toBe(404);
    expect(twitchTokenRequest).not.toHaveBeenCalled();
  });

  it('sends a mod back to the mods’ hub, even when it is all that’s open', async () => {
    cookieValue = `${STATE}.${GUILD}.mods`;
    site.config = { ...OPEN, rewards: { ...OPEN.rewards, rewards: [] } };
    const res = await get(callback, `/api/viewer/callback?state=${STATE}&error=access_denied`);
    expect(res.status).toBe(307);
    expect(res.headers.get('location')).toMatch(/\/mods\?signin=cancelled$/);
  });

  it('reports a failed code exchange without a session', async () => {
    cookieValue = `${STATE}.${GUILD}.rewards`;
    twitchTokenRequest.mockResolvedValue({ error: 'Twitch answered 400' });
    const res = await get(callback, `/api/viewer/callback?state=${STATE}&code=abc`);
    expect(res.headers.get('location')).toBe(back('failed'));
    expect(sessionCookie(res)).toBeUndefined();
  });

  it('still revokes the token when Twitch won’t say who it is, or it was made for another app', async () => {
    cookieValue = `${STATE}.${GUILD}.rewards`;
    twitchTokenRequest.mockResolvedValue({ access_token: 'tok', refresh_token: 'ref', expires_in: 3600 });
    twitchAnswers(null);
    const res = await get(callback, `/api/viewer/callback?state=${STATE}&code=abc`);
    expect(res.headers.get('location')).toBe(back('failed'));
    expect(calls()).toContain('https://id.twitch.tv/oauth2/revoke');
    expect(sessionCookie(res)).toBeUndefined();

    fetchMock.mockReset();
    twitchAnswers({ client_id: 'someone-else', user_id: '42', login: 'frogfan' });
    const other = await get(callback, `/api/viewer/callback?state=${STATE}&code=abc`);
    expect(other.headers.get('location')).toBe(back('failed'));
    expect(calls()).toContain('https://id.twitch.tv/oauth2/revoke');
  });
});
