import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { middleware } from './middleware';

function run(url: string, headers: Record<string, string> = {}) {
  const host = new URL(url).host;
  return middleware(new NextRequest(url, { headers: { host, ...headers } }));
}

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
    for (const path of ['/commands', '/emotes', '/leaderboard?sort=watch', '/rewards', '/rewards/me', '/tts']) {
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
});
