import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The mods' preview audio, /api/viewer/tts-queue/<guildId>/audio/<id>: the
 * same plain 404 for everything but the broadcaster or a mod asking for a
 * message that's still waiting, a per-IP limit, and never cached.
 */

const GUILD = '1569957462147080303';
const ID = '0f6b2a8e-5d7c-4b1e-9a3f-2c8d1e6b7a90';

const fake = vi.hoisted(() => ({
  allowed: true,
  site: null as unknown,
  viewer: null as unknown,
  access: { kind: 'staff', role: 'moderator' } as Record<string, unknown>,
  audio: null as Buffer | null,
}));

vi.mock('./public-rate-limit', () => ({
  clientIp: () => '203.0.113.9',
  countPublicView: vi.fn(async () => fake.allowed),
}));
vi.mock('./redis', () => ({ getRedis: () => ({}) }));
const loadSite = vi.hoisted(() => vi.fn(async () => fake.site));
vi.mock('./viewer-site', () => ({ loadViewerSite: loadSite }));
vi.mock('./viewer-session', () => ({ readViewer: async () => fake.viewer }));
const access = vi.hoisted(() => vi.fn(async () => fake.access));
const audio = vi.hoisted(() => vi.fn(async () => fake.audio));
vi.mock('./viewer-tts-queue', () => ({ loadTtsQueueAccess: access, pendingTtsAudio: audio }));
vi.mock('@refx/database', () => ({ prisma: {} }));

const route = await import('../app/api/viewer/tts-queue/[guildId]/audio/[id]/route');

const get = (guildId = GUILD, id = ID) =>
  route.GET(new Request(`https://thesleepyfroggo.com/api/viewer/tts-queue/${guildId}/audio/${id}`), {
    params: Promise.resolve({ guildId, id }),
  });

beforeEach(() => {
  fake.allowed = true;
  fake.site = { guild: { id: GUILD }, channel: 'thesleepyfroggo', config: {} };
  fake.viewer = { sub: '77', login: 'mossymod', name: 'MossyMod' };
  fake.access = { kind: 'staff', role: 'moderator' };
  fake.audio = Buffer.from('RIFF....WAVE');
  vi.clearAllMocks();
});

describe('the queue preview audio', () => {
  it('serves a waiting message’s WAV to a mod, never cached', async () => {
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('audio/wav');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(Buffer.from(await res.arrayBuffer()).toString()).toBe('RIFF....WAVE');
    expect(loadSite).toHaveBeenCalledWith(GUILD, 'ttsqueue');
    expect(audio).toHaveBeenCalledWith(GUILD, ID);
  });

  it('is a plain 404 for anyone who isn’t staff, without touching the audio', async () => {
    for (const kind of [{ kind: 'denied' }, { kind: 'signin' }, { kind: 'no-mod-check', check: 'missing' }]) {
      fake.access = kind;
      expect((await get()).status).toBe(404);
    }
    fake.viewer = null;
    expect((await get()).status).toBe(404);
    expect(audio).not.toHaveBeenCalled();
  });

  it('is a 404 for a bad address, a closed page, or a message that isn’t waiting', async () => {
    expect((await get('nope')).status).toBe(404);
    expect((await get(GUILD, 'NOT-AN-ID')).status).toBe(404);
    fake.site = null;
    expect((await get()).status).toBe(404);
    fake.site = { guild: { id: GUILD }, channel: 'thesleepyfroggo', config: {} };
    fake.audio = null;
    expect((await get()).status).toBe(404);
  });

  it('slows down a visitor asking too often', async () => {
    fake.allowed = false;
    const res = await get();
    expect(res.status).toBe(429);
    expect(loadSite).not.toHaveBeenCalled();
  });
});
