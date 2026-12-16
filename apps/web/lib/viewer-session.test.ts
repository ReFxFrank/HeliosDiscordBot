import { createHmac, hkdfSync } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** The viewer site's signed session cookie, and the per-server sign-out epoch. */

const since = vi.hoisted(() => ({ value: null as number | null, fail: false }));
let cookieValue: string | undefined;
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => (cookieValue === undefined ? undefined : { value: cookieValue }) }),
}));
vi.mock('@refx/database', () => ({
  viewerSessionsSince: async () => {
    if (since.fail) throw new Error('db down');
    return since.value;
  },
}));

const {
  VIEWER_SESSION_MS,
  ViewerSignInRequired,
  readViewer,
  requireViewer,
  sessionAfterEpoch,
  signViewerSession,
  verifyViewerSession,
  viewerSessionCookieOptions,
} = await import('./viewer-session');

const SECRET = 'test-secret-for-viewer-sessions';
const NOW = new Date('2026-12-16T20:00:00Z').getTime();
const VIEWER = { id: '123456', login: 'FrogFan', name: 'FrogFan' };

/** Sign any payload with the real key, to test what verify does with odd ones. */
function forge(payload: unknown, secret = SECRET, info = 'hopps-viewer-session'): string {
  const key = Buffer.from(hkdfSync('sha256', secret, '', info, 32));
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${body}.${createHmac('sha256', key).update(body).digest('base64url')}`;
}

beforeEach(() => {
  process.env.AUTH_SECRET = SECRET;
  since.value = null;
  since.fail = false;
  cookieValue = undefined;
});

describe('signViewerSession / verifyViewerSession', () => {
  it('round-trips the Twitch id, a lower-case login and the display name', () => {
    const token = signViewerSession(VIEWER, NOW, SECRET)!;
    expect(verifyViewerSession(token, NOW + 1000, SECRET)).toEqual({
      v: 1,
      sub: '123456',
      login: 'frogfan',
      name: 'FrogFan',
      iat: NOW,
      exp: NOW + VIEWER_SESSION_MS,
    });
  });

  it('lasts 14 days, then stops working', () => {
    const token = signViewerSession(VIEWER, NOW, SECRET)!;
    expect(VIEWER_SESSION_MS).toBe(14 * 86_400_000);
    expect(verifyViewerSession(token, NOW + VIEWER_SESSION_MS - 1, SECRET)).not.toBeNull();
    expect(verifyViewerSession(token, NOW + VIEWER_SESSION_MS, SECRET)).toBeNull();
  });

  it('refuses an edited payload or signature', () => {
    const token = signViewerSession(VIEWER, NOW, SECRET)!;
    const [body, mac] = token.split('.') as [string, string];
    const edited = Buffer.from(
      JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url').toString()), sub: '1' }),
    ).toString('base64url');
    expect(verifyViewerSession(`${edited}.${mac}`, NOW, SECRET)).toBeNull();
    expect(verifyViewerSession(`${body}.${mac.slice(0, -2)}AA`, NOW, SECRET)).toBeNull();
    expect(verifyViewerSession(`${body}.`, NOW, SECRET)).toBeNull();
    expect(verifyViewerSession(`${body}.${mac}.x`, NOW, SECRET)).toBeNull();
    expect(verifyViewerSession('', NOW, SECRET)).toBeNull();
    expect(verifyViewerSession(undefined, NOW, SECRET)).toBeNull();
    expect(verifyViewerSession('x'.repeat(5000), NOW, SECRET)).toBeNull();
  });

  it('refuses a cookie signed with another secret or another key label', () => {
    const token = signViewerSession(VIEWER, NOW, 'another-secret-entirely')!;
    expect(verifyViewerSession(token, NOW, SECRET)).toBeNull();
    const payload = { v: 1, sub: '1', login: 'a', name: 'a', iat: NOW, exp: NOW + 1000 };
    expect(verifyViewerSession(forge(payload, SECRET, 'hopps-overlay'), NOW, SECRET)).toBeNull();
    expect(verifyViewerSession(forge(payload), NOW, SECRET)).not.toBeNull();
  });

  it('refuses the wrong version, bad fields, a future issue time and over-long lifetimes', () => {
    const good = { v: 1, sub: '1', login: 'a', name: 'a', iat: NOW, exp: NOW + 1000 };
    const bad = [
      { ...good, v: 2 },
      { ...good, sub: 'abc' },
      { ...good, sub: 123 },
      { ...good, login: 'Not A Login' },
      { ...good, name: 5 },
      { ...good, iat: 'now' },
      { ...good, iat: NOW + 3_600_000, exp: NOW + 3_700_000 },
      { ...good, exp: NOW + VIEWER_SESSION_MS * 2 },
      // Claims it can manage things: still just a viewer, but this one isn't ours anyway.
      null,
      [],
    ];
    for (const payload of bad) expect(verifyViewerSession(forge(payload), NOW, SECRET)).toBeNull();
  });

  it('never carries manage or server claims', () => {
    const token = signViewerSession(VIEWER, NOW, SECRET)!;
    const session = verifyViewerSession(token, NOW, SECRET)!;
    expect(Object.keys(session).sort()).toEqual(['exp', 'iat', 'login', 'name', 'sub', 'v']);
    // Even a validly signed payload with extra claims comes back without them.
    const extra = forge({ ...session, guild: '1', admin: true });
    expect(verifyViewerSession(extra, NOW, SECRET)).toEqual(session);
  });

  it('won’t sign without a secret, or for a malformed id or login', () => {
    expect(signViewerSession(VIEWER, NOW, '')).toBeNull();
    expect(signViewerSession({ ...VIEWER, id: 'x' }, NOW, SECRET)).toBeNull();
    expect(signViewerSession({ ...VIEWER, login: 'bad login' }, NOW, SECRET)).toBeNull();
    expect(verifyViewerSession(signViewerSession(VIEWER, NOW, SECRET), NOW, '')).toBeNull();
  });

  it('drops invisible and direction characters from the display name', () => {
    const token = signViewerSession({ ...VIEWER, name: 'Frog‮Fan​' }, NOW, SECRET)!;
    expect(verifyViewerSession(token, NOW, SECRET)?.name).toBe('Frog Fan');
    const blank = signViewerSession({ ...VIEWER, name: '​' }, NOW, SECRET)!;
    expect(verifyViewerSession(blank, NOW, SECRET)?.name).toBe('frogfan');
  });
});

describe('the session epoch', () => {
  it('lets sessions issued before a sign-out go', () => {
    expect(sessionAfterEpoch({ iat: NOW }, null)).toBe(true);
    expect(sessionAfterEpoch({ iat: NOW }, NOW)).toBe(true);
    expect(sessionAfterEpoch({ iat: NOW }, NOW + 1)).toBe(false);
  });

  it('readViewer checks the cookie and this server’s epoch', async () => {
    cookieValue = signViewerSession(VIEWER, Date.now() - 5000)!;
    expect(await readViewer('g1')).toMatchObject({ sub: '123456' });
    since.value = Date.now();
    expect(await readViewer('g1')).toBeNull();
    await expect(requireViewer('g1')).rejects.toBeInstanceOf(ViewerSignInRequired);
  });

  it('treats a database error as signed out', async () => {
    cookieValue = signViewerSession(VIEWER)!;
    since.fail = true;
    expect(await readViewer('g1')).toBeNull();
  });

  it('is signed out with no cookie or a forged one', async () => {
    expect(await readViewer('g1')).toBeNull();
    cookieValue = 'forged.value';
    expect(await readViewer('g1')).toBeNull();
  });
});

describe('cookie options', () => {
  it('is httpOnly, lax, site-wide and lasts 14 days', () => {
    expect(viewerSessionCookieOptions(true)).toEqual({
      httpOnly: true,
      secure: true,
      sameSite: 'lax',
      path: '/',
      maxAge: 14 * 86_400,
    });
  });
});
