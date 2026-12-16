import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetTwitchAvatarCache } from './twitch-avatars';
import {
  LIVE_STALE_MAX_MS,
  LIVE_TTL_MS,
  PROFILE_TTL_MS,
  getChannelProfile,
  getLiveState,
  getTopClips,
  resetChannelInfoCache,
} from './twitch-channel-info';

const T0 = Date.parse('2026-12-16T17:00:00Z');
const AVATAR = 'https://static-cdn.jtvnw.net/jtv_user_pictures/froggo-profile_image-300x300.png';
const BANNER = 'https://static-cdn.jtvnw.net/jtv_user_pictures/froggo-channel_offline_image-1920x1080.png';

type Answer = { status: number; body?: unknown } | 'hang';

/** Fake Twitch: the token endpoint always works; Helix answers from `answers` in order. */
function fakeTwitch(answers: Answer[]) {
  const queue = [...answers];
  const helix: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL) => {
      const url = String(input);
      if (url.startsWith('https://id.twitch.tv/oauth2/token')) {
        return new Response(JSON.stringify({ access_token: 'app-token', expires_in: 3600 }));
      }
      helix.push(url);
      const next = queue.shift() ?? { status: 500 };
      if (next === 'hang') return new Promise<Response>(() => undefined);
      return new Response(JSON.stringify(next.body ?? {}), { status: next.status });
    }),
  );
  return helix;
}

const ok = (data: unknown[]): Answer => ({ status: 200, body: { data } });
const STREAM = {
  title: 'cozy spooky night',
  game_name: 'Dead by Daylight',
  viewer_count: 23,
  started_at: '2026-12-16T16:00:00Z',
  thumbnail_url: 'https://static-cdn.jtvnw.net/previews-ttv/live_user_thesleepyfroggo-{width}x{height}.jpg',
};

beforeEach(() => {
  vi.stubEnv('TWITCH_CLIENT_ID', 'client-id');
  vi.stubEnv('TWITCH_CLIENT_SECRET', 'client-secret');
  resetTwitchAvatarCache();
  resetChannelInfoCache();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('getChannelProfile', () => {
  it('reads the avatar and banner, and only trusts Twitch’s CDN', async () => {
    fakeTwitch([
      ok([
        {
          id: '123',
          login: 'thesleepyfroggo',
          display_name: 'thesleepyfroggo',
          profile_image_url: AVATAR,
          offline_image_url: 'https://evil.example/banner.png',
        },
      ]),
    ]);
    const profile = await getChannelProfile('TheSleepyFroggo', T0);
    expect(profile).toEqual({
      id: '123',
      login: 'thesleepyfroggo',
      displayName: 'thesleepyfroggo',
      avatar: AVATAR,
      banner: null,
    });
  });

  it('keeps serving the last profile while Twitch is failing', async () => {
    const helix = fakeTwitch([
      ok([{ id: '123', login: 'thesleepyfroggo', display_name: 'Froggo', profile_image_url: AVATAR, offline_image_url: BANNER }]),
      { status: 503 },
    ]);
    expect((await getChannelProfile('thesleepyfroggo', T0))?.banner).toBe(BANNER);
    const later = await getChannelProfile('thesleepyfroggo', T0 + PROFILE_TTL_MS + 1);
    expect(helix).toHaveLength(2);
    expect(later?.displayName).toBe('Froggo');
  });

  it('is null (the page shows the frog) when Twitch never answered', async () => {
    fakeTwitch([{ status: 500 }]);
    expect(await getChannelProfile('thesleepyfroggo', T0)).toBeNull();
  });

  it('never asks Twitch without credentials or for a bad login', async () => {
    vi.stubEnv('TWITCH_CLIENT_SECRET', '');
    const helix = fakeTwitch([]);
    expect(await getChannelProfile('thesleepyfroggo', T0)).toBeNull();
    expect(await getChannelProfile('not a login!', T0)).toBeNull();
    expect(helix).toHaveLength(0);
  });
});

describe('getLiveState', () => {
  it('reports a live stream with a sized preview', async () => {
    fakeTwitch([ok([STREAM])]);
    const state = await getLiveState('thesleepyfroggo', T0);
    expect(state).toEqual({
      status: 'live',
      stream: {
        title: 'cozy spooky night',
        game: 'Dead by Daylight',
        viewers: 23,
        startedAt: '2026-12-16T16:00:00Z',
        thumbnail:
          'https://static-cdn.jtvnw.net/previews-ttv/live_user_thesleepyfroggo-640x360.jpg',
        thumbnailHd:
          'https://static-cdn.jtvnw.net/previews-ttv/live_user_thesleepyfroggo-1280x720.jpg',
      },
    });
  });

  it('is offline when Twitch lists no stream', async () => {
    fakeTwitch([ok([])]);
    expect(await getLiveState('thesleepyfroggo', T0)).toEqual({ status: 'offline' });
  });

  it('is unknown, never live, when Twitch fails with nothing cached', async () => {
    fakeTwitch([{ status: 500 }]);
    expect(await getLiveState('thesleepyfroggo', T0)).toEqual({ status: 'unknown' });
  });

  it('trusts a cached answer only briefly once Twitch starts failing', async () => {
    const helix = fakeTwitch([ok([STREAM]), { status: 500 }, { status: 500 }]);
    expect((await getLiveState('thesleepyfroggo', T0)).status).toBe('live');
    // Fresh: no new request.
    expect((await getLiveState('thesleepyfroggo', T0 + LIVE_TTL_MS - 1)).status).toBe('live');
    expect(helix).toHaveLength(1);
    // Expired, Twitch fails, but the answer is still recent enough.
    expect((await getLiveState('thesleepyfroggo', T0 + LIVE_TTL_MS + 1)).status).toBe('live');
    // Too old to show a LIVE badge from.
    expect((await getLiveState('thesleepyfroggo', T0 + LIVE_STALE_MAX_MS + 60_000)).status).toBe(
      'unknown',
    );
    expect(helix).toHaveLength(3);
  });

  it('never makes the page wait on a hung Twitch', async () => {
    fakeTwitch(['hang']);
    const started = Date.now();
    expect(await getLiveState('thesleepyfroggo', T0, 50)).toEqual({ status: 'unknown' });
    expect(Date.now() - started).toBeLessThan(1_000);
  });
});

describe('getTopClips', () => {
  it('keeps only clips with a real Twitch clip link and CDN thumbnail', async () => {
    fakeTwitch([
      ok([
        {
          id: 'a',
          url: 'https://clips.twitch.tv/AwkwardFrog',
          title: 'escape!',
          view_count: 40,
          duration: 28.4,
          thumbnail_url: 'https://clips-media-assets2.twitch.tv/a-preview-480x272.jpg',
          created_at: '2026-11-01T00:00:00Z',
        },
        { id: 'b', url: 'javascript:alert(1)', title: 'bad' },
        {
          id: 'c',
          url: 'https://www.twitch.tv/thesleepyfroggo/clip/SleepyFrog',
          title: '',
          view_count: -1,
          thumbnail_url: 'https://evil.example/c.jpg',
        },
      ]),
    ]);
    const clips = await getTopClips('123', T0);
    expect(clips.map((c) => c.id)).toEqual(['a', 'c']);
    expect(clips[0]).toMatchObject({ durationSeconds: 28, views: 40 });
    expect(clips[1]).toMatchObject({ title: 'Untitled clip', thumbnail: null, views: 0 });
  });

  it('is empty when Twitch fails or the id is bad', async () => {
    fakeTwitch([{ status: 500 }]);
    expect(await getTopClips('123', T0)).toEqual([]);
    expect(await getTopClips('abc', T0)).toEqual([]);
  });
});
