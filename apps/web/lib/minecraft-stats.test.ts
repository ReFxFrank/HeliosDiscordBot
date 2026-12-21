import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FEED_MAX_BYTES,
  MINECRAFT_FAILURE_MS,
  MINECRAFT_FAILURE_SERVE_STALE_MS,
  MINECRAFT_FRESH_MS,
  MINECRAFT_LAST_GOOD_KEEP_MS,
  MINECRAFT_PING_HEAD_START_MS,
  MINECRAFT_STATS_URL_DEFAULT,
  fetchMinecraftFeed,
  getMinecraftView,
  isMinecraftEnabled,
  loadMinecraftCard,
  minecraftPingTarget,
  minecraftStatsUrl,
  resetMinecraftCache,
  type MinecraftPingStatus,
} from './minecraft-stats';
import { minecraftFixtureFeed } from './minecraft-fixtures';

const NOW = Date.parse('2026-12-21T18:05:00Z');
/** No real ping in tests: every loader call gets one of these. */
const NO_PING = vi.fn(async (): Promise<MinecraftPingStatus | null> => null);
const ENV = { MINECRAFT_STATS_URL: 'https://feed.test/stats.json' };

function json(body: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
    ...init,
  });
}

beforeEach(() => {
  resetMinecraftCache();
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'info').mockImplementation(() => undefined);
  NO_PING.mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('environment', () => {
  it('reads the feed URL and the off switch', () => {
    expect(minecraftStatsUrl({})).toBe(MINECRAFT_STATS_URL_DEFAULT);
    expect(minecraftStatsUrl({ MINECRAFT_STATS_URL: ' ' })).toBe(MINECRAFT_STATS_URL_DEFAULT);
    expect(minecraftStatsUrl({ MINECRAFT_STATS_URL: 'http://localhost:9000/s.json' })).toBe(
      'http://localhost:9000/s.json',
    );
    expect(minecraftStatsUrl({ MINECRAFT_STATS_URL: 'ftp://x/y' })).toBe(
      MINECRAFT_STATS_URL_DEFAULT,
    );
    expect(minecraftStatsUrl({ MINECRAFT_STATS_URL: 'OFF' })).toBeNull();
    expect(isMinecraftEnabled({ MINECRAFT_STATS_URL: 'off' })).toBe(false);
    expect(isMinecraftEnabled({})).toBe(true);
  });

  it('reads the ping target', () => {
    expect(minecraftPingTarget({})).toEqual({ host: 'play.thesleepyfroggo.com', port: 25565 });
    expect(minecraftPingTarget({ MINECRAFT_SERVER_ADDRESS: '127.0.0.1:25570' })).toEqual({
      host: '127.0.0.1',
      port: 25570,
    });
    expect(minecraftPingTarget({ MINECRAFT_SERVER_ADDRESS: 'mc.example.test' })).toEqual({
      host: 'mc.example.test',
      port: 25565,
    });
    expect(minecraftPingTarget({ MINECRAFT_SERVER_ADDRESS: 'bad host!' })).toEqual({
      host: 'play.thesleepyfroggo.com',
      port: 25565,
    });
    expect(minecraftPingTarget({ MINECRAFT_SERVER_ADDRESS: 'off' })).toBeNull();
  });
});

describe('fetchMinecraftFeed', () => {
  it('fetches without caching, with a timeout signal', async () => {
    const fetchImpl = vi.fn(async () => json(minecraftFixtureFeed('online', NOW)));
    const read = await fetchMinecraftFeed('https://feed.test/stats.json', { fetchImpl });
    expect(read.kind).toBe('ok');
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(init.cache).toBe('no-store');
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it('reports 404, other statuses, bad JSON, wrong shape and oversized bodies', async () => {
    const url = 'https://feed.test/stats.json';
    const read = (response: Response) =>
      fetchMinecraftFeed(url, { fetchImpl: async () => response });
    expect(await read(new Response('Not found', { status: 404 }))).toEqual({ kind: 'missing' });
    expect(await read(new Response('oops', { status: 502 }))).toEqual({
      kind: 'error',
      reason: 'status',
    });
    expect(await read(new Response('<html>'))).toEqual({ kind: 'error', reason: 'not-json' });
    expect(await read(json({ hello: 'world' }))).toEqual({ kind: 'error', reason: 'shape' });
    expect(await read(json({ version: 2 }))).toEqual({ kind: 'error', reason: 'shape' });
    expect(
      await read(new Response('{}', { headers: { 'content-length': String(FEED_MAX_BYTES + 1) } })),
    ).toEqual({ kind: 'error', reason: 'too-large' });
    // No content-length, but the stream runs past the cap.
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.enqueue(new Uint8Array(64 * 1024).fill(0x20));
      },
    });
    expect(await read(new Response(stream))).toEqual({ kind: 'error', reason: 'too-large' });
  });

  it('reports timeouts and network errors', async () => {
    const hang: typeof fetch = (_url, init) =>
      new Promise((_, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
      });
    expect(
      await fetchMinecraftFeed('https://feed.test/s', { fetchImpl: hang, timeoutMs: 30 }),
    ).toEqual({
      kind: 'error',
      reason: 'timeout',
    });
    const down: typeof fetch = async () => {
      throw new TypeError('fetch failed');
    };
    expect(await fetchMinecraftFeed('https://feed.test/s', { fetchImpl: down })).toEqual({
      kind: 'error',
      reason: 'network',
    });
  });
});

describe('getMinecraftView', () => {
  it('is null when switched off, without fetching', async () => {
    const fetchImpl = vi.fn();
    expect(
      await getMinecraftView({ env: { MINECRAFT_STATS_URL: 'off' }, fetchImpl, ping: NO_PING }),
    ).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('serves a fresh feed without pinging', async () => {
    const fetchImpl = vi.fn(async () => json(minecraftFixtureFeed('online', NOW)));
    const view = await getMinecraftView({ env: ENV, now: NOW, fetchImpl, ping: NO_PING });
    expect(view).toMatchObject({ status: 'online', source: 'feed', onlineCount: 6 });
    expect(NO_PING).not.toHaveBeenCalled();
  });

  it('is offline (never throws) on 404, timeout, bad JSON and network errors', async () => {
    const failures: (typeof fetch)[] = [
      async () => new Response('Not found', { status: 404 }),
      async () => new Response('not json'),
      async () => {
        throw new DOMException('timed out', 'TimeoutError');
      },
      async () => {
        throw new TypeError('fetch failed');
      },
      () => {
        throw new Error('sync boom');
      },
    ];
    for (const fetchImpl of failures) {
      resetMinecraftCache();
      const view = await getMinecraftView({ env: ENV, now: NOW, fetchImpl, ping: NO_PING });
      expect(view).toMatchObject({ status: 'offline', source: 'none', detailsAvailable: false });
    }
    expect(NO_PING).toHaveBeenCalledTimes(failures.length);
  });

  it('uses the global fetch by default', async () => {
    const stub = vi.fn(async () => new Response('Not found', { status: 404 }));
    vi.stubGlobal('fetch', stub);
    const view = await getMinecraftView({
      env: { ...ENV, MINECRAFT_SERVER_ADDRESS: 'off' },
      now: NOW,
    });
    expect(view).toMatchObject({ status: 'offline', source: 'none' });
    expect(stub).toHaveBeenCalledWith(
      'https://feed.test/stats.json',
      expect.objectContaining({ cache: 'no-store' }),
    );
  });

  it('falls back to the ping when the feed is missing or stale', async () => {
    const ping = vi.fn(async () => ({
      onlineCount: 2,
      maxPlayers: 20,
      sample: [{ name: 'Ribbiton', uuid: null }],
      version: '1.21.1',
    }));
    const missing = await getMinecraftView({
      env: { ...ENV, MINECRAFT_SERVER_ADDRESS: '127.0.0.1:25599' },
      now: NOW,
      fetchImpl: async () => new Response('', { status: 404 }),
      ping,
    });
    expect(missing).toMatchObject({
      status: 'online',
      source: 'ping',
      onlineCount: 2,
      detailsAvailable: false,
    });
    expect(ping).toHaveBeenCalledWith({ host: '127.0.0.1', port: 25599 });

    resetMinecraftCache();
    const stale = await getMinecraftView({
      env: ENV,
      now: NOW,
      fetchImpl: async () => json(minecraftFixtureFeed('offline', NOW)),
      ping,
    });
    expect(stale).toMatchObject({ status: 'online', source: 'ping', detailsAvailable: true });
    expect(stale?.online[0]).toMatchObject({ name: 'Ribbiton', rank: 'froglet' });

    resetMinecraftCache();
    const staleNoPing = await getMinecraftView({
      env: ENV,
      now: NOW,
      fetchImpl: async () => json(minecraftFixtureFeed('offline', NOW)),
      ping: NO_PING,
    });
    expect(staleNoPing).toMatchObject({
      status: 'offline',
      source: 'feed',
      detailsAvailable: true,
    });
  });

  it('a throwing ping counts as no answer', async () => {
    const view = await getMinecraftView({
      env: ENV,
      now: NOW,
      fetchImpl: async () => new Response('', { status: 404 }),
      ping: async () => {
        throw new Error('boom');
      },
    });
    expect(view).toMatchObject({ status: 'offline', source: 'none' });
  });

  it('shares one request between concurrent callers and caches it', async () => {
    let release: (r: Response) => void = () => undefined;
    const fetchImpl = vi.fn(() => new Promise<Response>((resolve) => (release = resolve)));
    const options = { env: ENV, now: NOW, fetchImpl, ping: NO_PING };
    const pending = Promise.all([
      getMinecraftView(options),
      getMinecraftView(options),
      getMinecraftView(options),
    ]);
    release(json(minecraftFixtureFeed('online', NOW)));
    const views = await pending;
    expect(views.every((v) => v?.status === 'online')).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    await getMinecraftView({ ...options, now: NOW + MINECRAFT_FRESH_MS - 1 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('serves the old answer while refreshing, then the new one', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json(minecraftFixtureFeed('online', NOW)))
      .mockResolvedValueOnce(json(minecraftFixtureFeed('online-empty', NOW + MINECRAFT_FRESH_MS)));
    const options = { env: ENV, fetchImpl, ping: NO_PING };
    expect((await getMinecraftView({ ...options, now: NOW }))?.onlineCount).toBe(6);
    const later = NOW + MINECRAFT_FRESH_MS + 1;
    // Past fresh but within the serve-stale window: the old feed now, a refresh behind it.
    expect((await getMinecraftView({ ...options, now: later }))?.onlineCount).toBe(6);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    await new Promise((r) => setTimeout(r, 20));
    expect((await getMinecraftView({ ...options, now: later }))?.onlineCount).toBe(0);
  });

  it('caches failures briefly, then tries again', async () => {
    const fetchImpl = vi.fn(async () => new Response('', { status: 404 }));
    const options = { env: ENV, fetchImpl, ping: NO_PING };
    await getMinecraftView({ ...options, now: NOW });
    await getMinecraftView({ ...options, now: NOW + MINECRAFT_FAILURE_MS - 1 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(NO_PING).toHaveBeenCalledTimes(1);
    // Past the failure TTL: retried.
    await getMinecraftView({ ...options, now: NOW + MINECRAFT_FAILURE_MS });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('serves a failure at once while retrying it, up to a point', async () => {
    const hang: typeof fetch = () => new Promise(() => undefined);
    const options = { env: ENV, ping: NO_PING };
    await getMinecraftView({
      ...options,
      now: NOW,
      fetchImpl: async () => new Response('', { status: 502 }),
    });
    const until = NOW + MINECRAFT_FAILURE_MS + MINECRAFT_FAILURE_SERVE_STALE_MS;
    const settled = (now: number) =>
      Promise.race([
        getMinecraftView({ ...options, now, fetchImpl: hang }).then(() => 'answered'),
        new Promise((r) => setTimeout(() => r('waiting'), 30)),
      ]);
    expect(await settled(until - 1)).toBe('answered');
    expect(await settled(until)).toBe('waiting');
  });

  it('keeps the last good leaderboard and goal when the feed goes away', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json(minecraftFixtureFeed('online', NOW)))
      .mockImplementation(async () => new Response('', { status: 502 }));
    const options = { env: ENV, fetchImpl, ping: NO_PING };
    const first = await getMinecraftView({ ...options, now: NOW });
    const later = NOW + 60 * 60_000;
    const down = await getMinecraftView({ ...options, now: later });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(down).toMatchObject({
      status: 'offline',
      source: 'feed',
      online: [],
      onlineCount: 0,
      uniquePlayers: 27,
      detailsAvailable: true,
      generatedAt: first?.generatedAt,
    });
    expect(down?.leaderboard).toEqual(first?.leaderboard);
    expect(down?.goal).toEqual(first?.goal);

    // A ping still turns it online, with the details kept.
    const up = await getMinecraftView({
      ...options,
      now: later + 60 * 60_000,
      ping: async () => ({ onlineCount: 1, maxPlayers: 20, sample: [], version: null }),
    });
    expect(up).toMatchObject({ status: 'online', source: 'ping', detailsAvailable: true });

    // Only for the same feed URL, and not forever.
    const other = await getMinecraftView({
      ...options,
      env: {
        MINECRAFT_STATS_URL: 'https://other.test/stats.json',
        MINECRAFT_SERVER_ADDRESS: 'off',
      },
      now: later,
    });
    expect(other).toMatchObject({ source: 'none', detailsAvailable: false });
    const old = await getMinecraftView({
      ...options,
      env: { ...ENV, MINECRAFT_SERVER_ADDRESS: 'off' },
      now: NOW + MINECRAFT_LAST_GOOD_KEEP_MS + 1,
    });
    expect(old).toMatchObject({ source: 'none', detailsAvailable: false });
  });

  it('pings alongside a feed that hangs, not after it', async () => {
    vi.useFakeTimers({ now: NOW });
    const pingedAt: number[] = [];
    const ping = vi.fn(async () => {
      pingedAt.push(Date.now() - NOW);
      return null;
    });
    // Times out after 2.5 s, as FEED_TIMEOUT_MS would make it.
    const hang: typeof fetch = () =>
      new Promise((_, reject) => {
        setTimeout(() => reject(new DOMException('timed out', 'TimeoutError')), 2_500);
      });
    const pending = getMinecraftView({ env: ENV, now: NOW, fetchImpl: hang, ping });
    await vi.advanceTimersByTimeAsync(2_500);
    expect(await pending).toMatchObject({ status: 'offline', source: 'none' });
    expect(pingedAt).toEqual([MINECRAFT_PING_HEAD_START_MS]);
  });

  it('a load still running when the cache is reset does not refill it', async () => {
    let release: (r: Response) => void = () => undefined;
    const slow: typeof fetch = () => new Promise((resolve) => (release = resolve));
    const old = getMinecraftView({ env: ENV, now: NOW, fetchImpl: slow, ping: NO_PING });
    resetMinecraftCache();
    release(json(minecraftFixtureFeed('online', NOW)));
    expect((await old)?.status).toBe('online');
    const fetchImpl = vi.fn(async () => new Response('', { status: 404 }));
    const view = await getMinecraftView({ env: ENV, now: NOW, fetchImpl, ping: NO_PING });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(view).toMatchObject({ source: 'none', detailsAvailable: false });
  });

  it('logs a problem once, and again only when it changes', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json({ version: 'one' }))
      .mockResolvedValueOnce(json({ version: 'one' }))
      .mockResolvedValueOnce(json(minecraftFixtureFeed('online', NOW)));
    const options = { env: { ...ENV, MINECRAFT_SERVER_ADDRESS: 'off' }, fetchImpl };
    for (let i = 0; i < 3; i++) {
      await getMinecraftView({ ...options, now: NOW + i * 60 * 60_000 });
    }
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(vi.mocked(console.warn).mock.calls).toEqual([['[minecraft] stats feed: shape']]);
    expect(vi.mocked(console.info).mock.calls).toEqual([['[minecraft] stats feed: working again']]);
  });
});

describe('loadMinecraftCard', () => {
  it('returns the card slice', async () => {
    const card = await loadMinecraftCard(1_000, {
      env: ENV,
      now: NOW,
      fetchImpl: async () => json(minecraftFixtureFeed('online', NOW)),
      ping: NO_PING,
    });
    expect(card).toMatchObject({
      status: 'online',
      onlineCount: 6,
      morePlayers: 1,
      address: 'play.thesleepyfroggo.com',
    });
    expect(card?.players).toHaveLength(5);
  });

  it('leaves the card out when switched off', async () => {
    expect(await loadMinecraftCard(1_000, { env: { MINECRAFT_STATS_URL: 'off' } })).toBeNull();
  });

  it('says the status is unknown when the answer is too slow', async () => {
    const slow: typeof fetch = () => new Promise(() => undefined);
    expect(
      await loadMinecraftCard(20, { env: ENV, now: NOW, fetchImpl: slow, ping: NO_PING }),
    ).toEqual({
      status: 'unknown',
      source: 'none',
      address: 'play.thesleepyfroggo.com',
      onlineCount: 0,
      maxPlayers: null,
      players: [],
      morePlayers: 0,
      updatedAgoSeconds: null,
    });
  });
});
