import { unstable_doesMiddlewareMatch } from 'next/experimental/testing/server';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { config, middleware } from './middleware';

function run(url: string, headers: Record<string, string> = {}) {
  const host = new URL(url).host;
  return middleware(new NextRequest(url, { headers: { host, ...headers } }));
}

describe('which addresses it runs for', () => {
  const runs = (url: string) => unstable_doesMiddlewareMatch({ config, nextConfig: {}, url });

  it('leaves uploads alone, since Next loses the start of a file still arriving', () => {
    expect(runs('/api/servers/123/media')).toBe(false);
    expect(runs('/api/servers/123/media?kind=music')).toBe(false);
  });

  it('leaves the video editor’s files alone for the same reason', () => {
    expect(runs('/api/servers/123/editor')).toBe(false);
    expect(runs('/api/servers/123/editor/files/abc?at=0&size=9')).toBe(false);
    expect(runs('/api/servers/123/editors')).toBe(true);
    expect(runs('/servers/123/twitch/editor')).toBe(true);
  });

  it('leaves the Minecraft agent alone too, whose body would lose its start the same way', () => {
    expect(runs('/api/mc-agent/v1/sync')).toBe(false);
    expect(runs('/api/mc-agents')).toBe(true);
    expect(runs('/api/servers/123/minecraft')).toBe(true);
    expect(runs('/dashboard/minecraft')).toBe(true);
  });

  it('still runs for pages and every other endpoint', () => {
    for (const url of [
      '/',
      '/dashboard/twitch/stream-alerts',
      '/servers/123/twitch',
      '/api/servers/123/tts-preview',
      '/api/servers/123/media/other',
      '/api/stream-alerts/abc',
    ]) {
      expect(runs(url), url).toBe(true);
    }
  });
});

describe('middleware hosts', () => {
  const saved = { ...process.env };
  beforeEach(() => {
    process.env.DASHBOARD_URL = 'https://thesleepyfroggo.com';
    process.env.LEGACY_OVERLAY_HOSTS = 'hopps.refx.gg';
  });
  afterEach(() => {
    process.env = { ...saved };
  });

  it('redirects www to the canonical host, keeping path and query', () => {
    const res = run('https://www.thesleepyfroggo.com/c/thesleepyfroggo?x=1');
    expect(res.status).toBe(308);
    expect(res.headers.get('location')).toBe('https://thesleepyfroggo.com/c/thesleepyfroggo?x=1');
  });

  it('serves overlays and their endpoints on the old host', () => {
    for (const path of [
      '/overlay/bonk/abc',
      '/overlay/tts/abc',
      '/api/tts/abc/audio/1',
      '/api/bonk/abc',
      '/api/counters/abc',
      '/api/songs/abc',
      '/overlay/rewards/abc',
      '/api/reward-alerts/abc',
      '/overlay/alerts/abc',
      '/api/stream-alerts/abc',
      '/overlay/frogs/abc',
      '/api/frog-box/abc',
      '/media/file',
    ]) {
      const res = run(`https://hopps.refx.gg${path}`);
      expect(res.status, path).toBe(200);
    }
  });

  it('switches everything else off on the old host', async () => {
    for (const path of [
      '/',
      '/servers/1/twitch',
      '/api/auth/signin',
      '/leaderboard/1/twitch',
      // The homepage channel's short addresses are public pages too, not overlays.
      '/commands',
      '/emotes',
      '/leaderboard',
      '/rewards',
      '/rewards/me',
      '/tts',
      '/tts/',
    ]) {
      const res = run(`https://hopps.refx.gg${path}`);
      expect(res.status, path).toBe(404);
    }
    const res = run('https://hopps.refx.gg/');
    expect(await res.text()).toContain('https://thesleepyfroggo.com');
  });

  it('matches hosts case-insensitively and ignores a port', () => {
    expect(run('https://hopps.refx.gg/', { host: 'HOPPS.refx.gg:443' }).status).toBe(404);
  });

  it('leaves the canonical host alone', () => {
    expect(run('https://thesleepyfroggo.com/servers/1').status).toBe(200);
    for (const path of [
      '/commands',
      '/emotes',
      '/leaderboard?sort=watch',
      '/rewards',
      '/rewards/me',
      '/tts',
    ]) {
      expect(run(`https://thesleepyfroggo.com${path}`).status, path).toBe(200);
    }
    const www = run('https://www.thesleepyfroggo.com/leaderboard?sort=watch');
    expect(www.status).toBe(308);
    expect(www.headers.get('location')).toBe('https://thesleepyfroggo.com/leaderboard?sort=watch');
    expect(run('https://thesleepyfroggo.com/').status).toBe(200);
  });

  it('does nothing extra when the env vars are unset', () => {
    delete process.env.DASHBOARD_URL;
    delete process.env.AUTH_URL;
    delete process.env.LEGACY_OVERLAY_HOSTS;
    expect(run('https://hopps.refx.gg/servers/1').status).toBe(200);
    expect(run('https://www.thesleepyfroggo.com/').status).toBe(200);
  });

  it('only forwards x-pathname for dashboard pages and drops a client copy', () => {
    const dash = run('https://thesleepyfroggo.com/servers/1/twitch');
    expect(dash.headers.get('x-middleware-request-x-pathname')).toBe('/servers/1/twitch');
    const other = run('https://thesleepyfroggo.com/overlay/tts/secret', { 'x-pathname': '/evil' });
    expect(other.headers.get('x-middleware-request-x-pathname')).toBeNull();
  });

  it('lets the Frog Deck device API through untouched, on the canonical host only', () => {
    const key = '1569957462147080303-k3v9q2m7xa-Q2xXb0VjZ3J1bl9tYXJrX2EzZmQ5wxyz';
    const res = middleware(
      new NextRequest(`https://thesleepyfroggo.com/api/deck-device/${key}/status`, {
        method: 'POST',
        headers: { host: 'thesleepyfroggo.com', 'x-pathname': '/evil' },
      }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('x-middleware-rewrite')).toBeNull();
    expect(res.headers.get('location')).toBeNull();
    expect(res.headers.get('x-middleware-request-x-pathname')).toBeNull();
    // Not an overlay: the old host doesn't serve it.
    expect(run(`https://hopps.refx.gg/api/deck-device/${key}/status`).status).toBe(404);
  });
});

describe('middleware short dashboard addresses', () => {
  const HOME = '1569957462147080303';
  const OTHER = '1400000000000000000';
  const saved = { ...process.env };
  beforeEach(() => {
    process.env.DASHBOARD_URL = 'https://thesleepyfroggo.com';
    process.env.LEGACY_OVERLAY_HOSTS = 'hopps.refx.gg';
    process.env.HOMEPAGE_GUILD_ID = HOME;
  });
  afterEach(() => {
    process.env = { ...saved };
  });

  function send(url: string, init: { method?: string; headers?: Record<string, string> } = {}) {
    const host = new URL(url).host;
    return middleware(
      new NextRequest(url, { method: init.method ?? 'GET', headers: { host, ...init.headers } }),
    );
  }
  const rewrittenTo = (res: Response) => res.headers.get('x-middleware-rewrite');

  it('serves /dashboard/… from the homepage server’s real route, query kept', () => {
    for (const [short, long] of [
      ['/dashboard', `/servers/${HOME}`],
      ['/dashboard/twitch/deck', `/servers/${HOME}/twitch/deck`],
      ['/dashboard/twitch/deck/screen', `/servers/${HOME}/twitch/deck/screen`],
      ['/dashboard/twitch/tts', `/servers/${HOME}/twitch/tts`],
      ['/dashboard/settings', `/servers/${HOME}/settings`],
    ]) {
      const res = send(`https://thesleepyfroggo.com${short}?range=7`);
      expect(res.status, short).toBe(200);
      expect(rewrittenTo(res), short).toBe(`https://thesleepyfroggo.com${long}?range=7`);
      // The guild layout reads the real route (module blocks, the deck's screen page).
      expect(res.headers.get('x-middleware-request-x-pathname'), short).toBe(long);
    }
  });

  it('rewrites server actions and client navigations on the short address too', () => {
    const action = send('https://thesleepyfroggo.com/dashboard/twitch/deck', {
      method: 'POST',
      headers: { 'next-action': 'abc123' },
    });
    expect(action.status).toBe(200);
    expect(rewrittenTo(action)).toBe(`https://thesleepyfroggo.com/servers/${HOME}/twitch/deck`);
    const rsc = send('https://thesleepyfroggo.com/dashboard/twitch/deck?_rsc=x1', {
      headers: { rsc: '1' },
    });
    expect(rewrittenTo(rsc)).toBe(
      `https://thesleepyfroggo.com/servers/${HOME}/twitch/deck?_rsc=x1`,
    );
  });

  it('moves the homepage server’s long page addresses to the short ones (uncached 307, query kept)', () => {
    for (const [long, short] of [
      [`/servers/${HOME}`, '/dashboard'],
      [`/servers/${HOME}/twitch/deck`, '/dashboard/twitch/deck'],
      [`/servers/${HOME}/twitch/deck/screen`, '/dashboard/twitch/deck/screen'],
      [`/servers/${HOME}/twitch/analytics?range=7`, '/dashboard/twitch/analytics?range=7'],
    ]) {
      const res = send(`https://thesleepyfroggo.com${long}`);
      // Temporary and never cached, so unsetting HOMEPAGE_GUILD_ID brings the
      // long links back at once (no browser keeps a stale permanent redirect).
      expect(res.status, long).toBe(307);
      expect(res.headers.get('cache-control'), long).toBe('no-store');
      expect(res.headers.get('location'), long).toBe(`https://thesleepyfroggo.com${short}`);
    }
    const head = send(`https://thesleepyfroggo.com/servers/${HOME}/twitch/deck`, {
      method: 'HEAD',
    });
    expect(head.status).toBe(307);
    expect(head.headers.get('cache-control')).toBe('no-store');
    // A client navigation (RSC fetch): Next follows the redirect and shows the new address.
    const rsc = send(`https://thesleepyfroggo.com/servers/${HOME}/twitch?_rsc=x1`, {
      headers: { rsc: '1' },
    });
    expect(rsc.status).toBe(307);
    expect(rsc.headers.get('cache-control')).toBe('no-store');
    expect(rsc.headers.get('location')).toBe(
      'https://thesleepyfroggo.com/dashboard/twitch?_rsc=x1',
    );
  });

  it('never redirects a POST or server action on the long address', () => {
    const action = send(`https://thesleepyfroggo.com/servers/${HOME}/twitch/deck`, {
      method: 'POST',
      headers: { 'next-action': 'abc123' },
    });
    expect(action.status).toBe(200);
    expect(rewrittenTo(action)).toBeNull();
    expect(action.headers.get('x-middleware-request-x-pathname')).toBe(
      `/servers/${HOME}/twitch/deck`,
    );
    const getAction = send(`https://thesleepyfroggo.com/servers/${HOME}/twitch/deck`, {
      headers: { 'next-action': 'abc123' },
    });
    expect(getAction.status).toBe(200);
    const post = send(`https://thesleepyfroggo.com/servers/${HOME}`, { method: 'POST' });
    expect(post.status).toBe(200);
  });

  it('leaves other servers, the server list, APIs, overlays and sign-in alone', () => {
    for (const path of [
      `/servers/${OTHER}`,
      `/servers/${OTHER}/twitch/deck`,
      '/servers',
      `/servers/${HOME}0/twitch`,
      `/api/servers/${HOME}/media`,
      `/api/servers/${HOME}/tts-preview`,
      '/api/auth/callback/discord',
      '/api/auth/signin',
      '/overlay/bonk/abc',
      '/dashboards',
      '/deck',
      '/tts',
    ]) {
      const res = send(`https://thesleepyfroggo.com${path}`);
      expect(res.status, path).toBe(200);
      expect(rewrittenTo(res), path).toBeNull();
    }
  });

  it('keeps the old overlay host switched off for the short address', () => {
    expect(send('https://hopps.refx.gg/dashboard/twitch/deck').status).toBe(404);
    expect(send(`https://hopps.refx.gg/servers/${HOME}/twitch/deck`).status).toBe(404);
  });

  it('redirects www first, then the short address works there', () => {
    const res = send(`https://www.thesleepyfroggo.com/servers/${HOME}/twitch/deck`);
    expect(res.status).toBe(308);
    expect(res.headers.get('location')).toBe(
      `https://thesleepyfroggo.com/servers/${HOME}/twitch/deck`,
    );
  });

  it('is off without a valid HOMEPAGE_GUILD_ID', () => {
    for (const value of [undefined, '', 'thesleepyfroggo', '123']) {
      if (value === undefined) delete process.env.HOMEPAGE_GUILD_ID;
      else process.env.HOMEPAGE_GUILD_ID = value;
      const short = send('https://thesleepyfroggo.com/dashboard/twitch/deck');
      expect(short.status, String(value)).toBe(200);
      expect(rewrittenTo(short), String(value)).toBeNull();
      const long = send(`https://thesleepyfroggo.com/servers/${HOME}/twitch/deck`);
      expect(long.status, String(value)).toBe(200);
    }
  });
});
