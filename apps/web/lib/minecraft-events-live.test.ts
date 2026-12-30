import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { McSnapshot } from './minecraft-control';
import type { McStore } from './minecraft-control-state';
import {
  PUBLIC_EVENTS_CACHE_MS,
  PUBLIC_EVENTS_TIMEOUT_MS,
  loadPublicEvents,
  resetPublicEvents,
  toPublicEvents,
} from './minecraft-events-live';

/** What the public page may learn from the dashboard's report, and what never leaves the server. */

const redis = vi.hoisted(() => ({ mget: vi.fn(), set: vi.fn() }));
vi.mock('./redis', () => ({ getRedis: () => redis }));
const { GET } = await import('../app/api/minecraft/events/route');

const NOW = 1_798_600_000_000;
const snapshot = (over: Partial<McSnapshot> = {}): McSnapshot => ({
  at: NOW - 5_000,
  capabilities: ['kick', 'console', 'event_start'],
  server: {
    state: 'running',
    stateSince: 1,
    tps: 20,
    mspt: 3,
    maxPlayers: 20,
    players: [{ uuid: '069a79f4-44e9-4726-a5be-fca90e38aaf5', name: 'SecretMoss' }],
    memoryGb: 11.5,
    diskFreeGb: 99,
    lastBackup: { at: 2, ok: true, sizeMb: 5 },
  },
  job: null,
  events: {
    auto: true,
    nextInMs: 1_000,
    minPlayers: 2,
    running: [
      { id: 'frost', name: 'x', on: true, startsInMs: 0, leftMs: 60_000, by: 'SecretAdmin' },
      { id: 'newone', name: 'Brand New', on: false, startsInMs: 30_000, leftMs: 300_000, by: null },
    ],
    list: [
      { id: 'frost', name: 'x', kind: 'fight', minutes: 5, about: 'the game’s words' },
      { id: 'newone', name: 'Brand New', kind: 'game', minutes: 5, about: 'Something new!' },
      { id: 'hidden', name: 'SecretEvent', kind: 'fight', minutes: 5, about: '' },
    ],
  },
  ...over,
});

const store: McStore = redis;
const answers = (value: McSnapshot | null) =>
  redis.mget.mockResolvedValue([value && JSON.stringify(value), String(NOW)]);

beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  resetPublicEvents();
  redis.mget.mockReset();
  redis.set.mockReset();
  vi.stubEnv('MINECRAFT_STATS_URL', '');
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe('toPublicEvents', () => {
  it('gives name, words and times, and nothing else', () => {
    const answer = toPublicEvents(snapshot(), NOW);
    expect(answer).toEqual({
      auto: true,
      running: [
        {
          id: 'frost',
          name: 'Frost Giant',
          about: expect.stringContaining('ice and fur') as string,
          fight: true,
          on: true,
          startsAt: NOW - 5_000,
          endsAt: NOW + 55_000,
        },
        {
          id: 'newone',
          name: 'Brand New',
          about: 'Something new!',
          fight: false,
          on: false,
          startsAt: NOW + 25_000,
          endsAt: NOW + 325_000,
        },
      ],
    });
    expect(JSON.stringify(answer)).not.toMatch(/Secret|069a79f4|11\.5|console/);
  });

  it('knows nothing without a fresh report of a running game that has events', () => {
    const { server } = snapshot();
    expect(toPublicEvents(null, NOW)).toBeNull();
    expect(toPublicEvents(snapshot({ at: NOW - 31_000 }), NOW)).toBeNull();
    expect(toPublicEvents(snapshot({ events: null }), NOW)).toBeNull();
    expect(toPublicEvents(snapshot({ server: { ...server, state: 'stopping' } }), NOW)).toBeNull();
  });
});

describe('loadPublicEvents', () => {
  it('reads once for everybody, again after a few seconds, and never writes', async () => {
    answers(snapshot());
    const both = await Promise.all([loadPublicEvents(() => store), loadPublicEvents(() => store)]);
    expect(both[0]?.running).toHaveLength(2);
    expect(both[1]).toBe(both[0]);
    await loadPublicEvents(() => store);
    expect(redis.mget).toHaveBeenCalledTimes(1);
    vi.setSystemTime(NOW + PUBLIC_EVENTS_CACHE_MS + 1);
    await loadPublicEvents(() => store);
    expect(redis.mget).toHaveBeenCalledTimes(2);
    expect(redis.set).not.toHaveBeenCalled();
  });

  it('gives up in time when Redis hangs, fails or holds rubbish', async () => {
    redis.mget.mockReturnValue(new Promise(() => undefined));
    const hanging = loadPublicEvents(() => store);
    await vi.advanceTimersByTimeAsync(PUBLIC_EVENTS_TIMEOUT_MS);
    await expect(hanging).resolves.toBeNull();

    resetPublicEvents();
    redis.mget.mockRejectedValue(new Error('down'));
    await expect(loadPublicEvents(() => store)).resolves.toBeNull();

    resetPublicEvents();
    redis.mget.mockResolvedValue(['{"at":', null]);
    await expect(loadPublicEvents(() => store)).resolves.toBeNull();

    resetPublicEvents();
    const broken = () => {
      throw new Error('no client');
    };
    await expect(loadPublicEvents(broken)).resolves.toBeNull();
  });
});

describe('GET /api/minecraft/events', () => {
  it('answers anybody with the public part only, never cached', async () => {
    answers(snapshot());
    const answer = await GET();
    expect(answer.status).toBe(200);
    expect(answer.headers.get('cache-control')).toBe('no-store');
    const body = await answer.text();
    expect(Object.keys(JSON.parse(body) as object)).toEqual(['events']);
    expect(body).toContain('Frost Giant');
    expect(body).not.toMatch(/Secret|069a79f4|console/);
  });

  it('says so when nothing is known, and is gone when the feature is off', async () => {
    answers(null);
    expect(await (await GET()).json()).toEqual({ events: null });
    vi.stubEnv('MINECRAFT_STATS_URL', 'off');
    expect((await GET()).status).toBe(404);
  });
});
