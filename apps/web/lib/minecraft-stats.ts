import { cache } from 'react';
import {
  MINECRAFT_DEFAULT_ADDRESS,
  composeMinecraftView,
  parseMinecraftAddress,
  parseMinecraftFeed,
  toMinecraftCard,
  unknownMinecraftCard,
  viewFromFeed,
  type MinecraftCardView,
  type MinecraftFeed,
  type MinecraftPingStatus,
  type MinecraftView,
} from './minecraft-feed';
import { pingMinecraftServer, type MinecraftPingTarget } from './minecraft-ping';

export * from './minecraft-feed';
export type { MinecraftPingTarget } from './minecraft-ping';

/**
 * Loads the Ribbit Retreat Minecraft server's view for the home card and the
 * /minecraft page. Server only (it imports node:net through the ping);
 * client components import types and helpers from ./minecraft-feed instead.
 *
 * Source order: the stats feed (fetched here on the server, never by the
 * browser: BlueMap serves it with a one-day Cache-Control); when that's
 * missing or stale, a Server List Ping of the game server. Both are cached in
 * memory, shared by concurrent requests, and failures are cached briefly too,
 * so a down feed or server costs one slow request every few seconds at most.
 * The last good feed is remembered, so the leaderboard and goal outlive a
 * server restart. Nothing here throws into a page.
 *
 * Environment:
 * - MINECRAFT_STATS_URL: the feed URL (default below); "off" switches the
 *   whole feature off (no home card, /minecraft 404s).
 * - MINECRAFT_SERVER_ADDRESS: "host[:port]" to ping (default
 *   play.thesleepyfroggo.com:25565); "off" skips the ping fallback.
 */

type Env = Record<string, string | undefined>;

export const MINECRAFT_STATS_URL_DEFAULT = 'https://map.thesleepyfroggo.com/ribbit/stats.json';
export const MINECRAFT_PING_PORT_DEFAULT = 25_565;
/** Longest the feed request may take (headers and body). */
export const FEED_TIMEOUT_MS = 2_500;
/** Bigger feeds are refused (v1 is a few KiB). */
export const FEED_MAX_BYTES = 256 * 1024;
/** A good feed or ping answer is reused this long… */
export const MINECRAFT_FRESH_MS = 30_000;
/** …a failure this long… */
export const MINECRAFT_FAILURE_MS = 10_000;
/**
 * …and past that, a good answer is still served for this much longer while a
 * refresh runs in the background (so only a cold start ever waits). Kept
 * short so a ping's "online" can't outlive a crash by much. (The feed's own
 * online/offline is worked out from its generatedAt at each request, so a
 * cached feed ages correctly however long it's kept.)
 */
export const MINECRAFT_SERVE_STALE_MS = 60_000;
/**
 * A failure (feed unreachable, ping unanswered) is served this much longer
 * while it's retried in the background. Long, so that while the game server
 * is down (BlueMap, which serves the feed, runs inside it, so the feed times
 * out rather than going stale) a quiet site's visitors don't each wait for
 * the timeouts: one background retry per visit instead.
 */
export const MINECRAFT_FAILURE_SERVE_STALE_MS = 5 * 60_000;
/**
 * The last good feed is kept this long after it was last read, so the
 * leaderboard, goal and player count stay up (with the server shown offline
 * once its generatedAt is old) while the feed itself can't be reached.
 */
export const MINECRAFT_LAST_GOOD_KEEP_MS = 7 * 24 * 60 * 60_000;
/**
 * On a cold start the feed gets this head start; then the ping goes out
 * alongside it, so a feed that hangs doesn't add its timeout to the ping's.
 */
export const MINECRAFT_PING_HEAD_START_MS = 250;
/** Longest the home page waits for the card before showing it as "status unknown". */
export const MINECRAFT_CARD_BUDGET_MS = 1_500;

const OFF = 'off';

/** The feed URL, or null when the feature is switched off (MINECRAFT_STATS_URL=off). */
export function minecraftStatsUrl(env: Env = process.env): string | null {
  const raw = env.MINECRAFT_STATS_URL?.trim();
  if (!raw) return MINECRAFT_STATS_URL_DEFAULT;
  if (raw.toLowerCase() === OFF) return null;
  try {
    const url = new URL(raw);
    if (url.protocol === 'https:' || url.protocol === 'http:') return url.href;
  } catch {
    // fall through to the default
  }
  return MINECRAFT_STATS_URL_DEFAULT;
}

/** Whether the Minecraft home card and /minecraft page are on. */
export function isMinecraftEnabled(env: Env = process.env): boolean {
  return minecraftStatsUrl(env) !== null;
}

/** Where the ping fallback connects, or null when it's off (MINECRAFT_SERVER_ADDRESS=off). */
export function minecraftPingTarget(env: Env = process.env): MinecraftPingTarget | null {
  const raw = env.MINECRAFT_SERVER_ADDRESS?.trim();
  if (raw && raw.toLowerCase() === OFF) return null;
  const parsed = parseMinecraftAddress(raw) ?? parseMinecraftAddress(MINECRAFT_DEFAULT_ADDRESS);
  if (!parsed) return null;
  return { host: parsed.host, port: parsed.port ?? MINECRAFT_PING_PORT_DEFAULT };
}

// ---------------------------------------------------------------------------
// The feed request

export type MinecraftFeedRead =
  | { kind: 'ok'; feed: MinecraftFeed }
  /** 404: the exporter isn't writing the file (yet). */
  | { kind: 'missing' }
  | {
      kind: 'error';
      reason: 'status' | 'timeout' | 'network' | 'too-large' | 'not-json' | 'shape';
    };

async function readCappedText(response: Response, maxBytes: number): Promise<string | null> {
  const declared = response.headers.get('content-length');
  if (declared !== null) {
    const length = Number(declared);
    if (!Number.isFinite(length) || length < 0 || length > maxBytes) {
      await response.body?.cancel().catch(() => undefined);
      return null;
    }
  }
  if (!response.body) return '';
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}

/** Fetch and validate the feed. Never throws. */
export async function fetchMinecraftFeed(
  url: string,
  {
    fetchImpl = fetch,
    timeoutMs = FEED_TIMEOUT_MS,
    maxBytes = FEED_MAX_BYTES,
  }: { fetchImpl?: typeof fetch; timeoutMs?: number; maxBytes?: number } = {},
): Promise<MinecraftFeedRead> {
  try {
    const response = await fetchImpl(url, {
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
      headers: { accept: 'application/json' },
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      return response.status === 404 ? { kind: 'missing' } : { kind: 'error', reason: 'status' };
    }
    const text = await readCappedText(response, maxBytes);
    if (text === null) return { kind: 'error', reason: 'too-large' };
    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      return { kind: 'error', reason: 'not-json' };
    }
    const feed = parseMinecraftFeed(json);
    return feed ? { kind: 'ok', feed } : { kind: 'error', reason: 'shape' };
  } catch (error) {
    const name = error instanceof Error ? error.name : '';
    return {
      kind: 'error',
      reason: name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'network',
    };
  }
}

// ---------------------------------------------------------------------------
// In-memory cache: fresh for a while, then served stale while one shared
// refresh runs. Loaders passed in must not reject.

interface Entry<T> {
  value: T;
  at: number;
}

interface SharedCacheOptions<T> {
  /** How long a value counts as fresh. */
  ttlMs: (value: T) => number;
  /** How much longer it's served while a refresh runs behind it. */
  serveStaleMs: (value: T) => number;
  /** Called with every value a load brings in. */
  onStore?: (key: string, value: T, now: number) => void;
}

class SharedCache<T> {
  private readonly entries = new Map<string, Entry<T>>();
  private readonly flights = new Map<string, Promise<T>>();
  /** Bumped by clear(), so a load that was already running can't fill the emptied cache. */
  private generation = 0;

  constructor(private readonly options: SharedCacheOptions<T>) {}

  get(key: string, now: number, load: () => Promise<T>): Promise<T> {
    const hit = this.entries.get(key);
    if (hit && now - hit.at < this.options.ttlMs(hit.value)) return Promise.resolve(hit.value);
    const flight = this.flights.get(key) ?? this.start(key, now, load);
    if (
      hit &&
      now - hit.at < this.options.ttlMs(hit.value) + this.options.serveStaleMs(hit.value)
    ) {
      return Promise.resolve(hit.value);
    }
    return flight;
  }

  private start(key: string, now: number, load: () => Promise<T>): Promise<T> {
    const generation = this.generation;
    const flight = load()
      .then((value) => {
        if (generation === this.generation) {
          this.entries.set(key, { value, at: now });
          this.options.onStore?.(key, value, now);
        }
        return value;
      })
      .finally(() => {
        if (generation === this.generation) this.flights.delete(key);
      });
    this.flights.set(key, flight);
    // A background refresh nobody awaits must never surface as an unhandled rejection.
    flight.catch(() => undefined);
    return flight;
  }

  clear(): void {
    this.generation++;
    this.entries.clear();
    this.flights.clear();
  }
}

/** The last feed that was read successfully, and when. */
let lastGood: { url: string; feed: MinecraftFeed; at: number } | null = null;

/** What was last logged per source, so the log gets one line per change, not one per request. */
const lastLogged = new Map<string, string>();

function logChange(source: string, problem: string | null): void {
  const state = problem ?? 'ok';
  if ((lastLogged.get(source) ?? 'ok') === state) return;
  lastLogged.set(source, state);
  if (problem) console.warn(`[minecraft] ${source}: ${problem}`);
  else console.info(`[minecraft] ${source}: working again`);
}

const feedCache = new SharedCache<MinecraftFeedRead>({
  ttlMs: (read) => (read.kind === 'ok' ? MINECRAFT_FRESH_MS : MINECRAFT_FAILURE_MS),
  serveStaleMs: (read) =>
    read.kind === 'ok' ? MINECRAFT_SERVE_STALE_MS : MINECRAFT_FAILURE_SERVE_STALE_MS,
  onStore: (url, read, now) => {
    if (read.kind === 'ok') lastGood = { url, feed: read.feed, at: now };
    logChange(
      'stats feed',
      read.kind === 'ok' ? null : read.kind === 'missing' ? 'missing (404)' : read.reason,
    );
  },
});
const pingCache = new SharedCache<MinecraftPingStatus | null>({
  ttlMs: (status) => (status ? MINECRAFT_FRESH_MS : MINECRAFT_FAILURE_MS),
  serveStaleMs: (status) => (status ? MINECRAFT_SERVE_STALE_MS : MINECRAFT_FAILURE_SERVE_STALE_MS),
  onStore: (_target, status) => logChange('server ping', status ? null : 'no answer'),
});

/** Forget everything cached (tests). */
export function resetMinecraftCache(): void {
  feedCache.clear();
  pingCache.clear();
  lastGood = null;
  lastLogged.clear();
}

export interface MinecraftLoadOptions {
  now?: number;
  env?: Env;
  fetchImpl?: typeof fetch;
  ping?: (target: MinecraftPingTarget) => Promise<MinecraftPingStatus | null>;
}

/**
 * The server's view now, or null when the feature is off. Never throws: with
 * nothing reachable it's an offline view, from the last good feed if there
 * was one (source 'feed', leaderboard and goal kept), else source 'none'.
 */
export async function getMinecraftView(
  options: MinecraftLoadOptions = {},
): Promise<MinecraftView | null> {
  const env = options.env ?? process.env;
  const url = minecraftStatsUrl(env);
  if (!url) return null;
  const now = options.now ?? Date.now();
  try {
    const target = minecraftPingTarget(env);
    const ping = options.ping ?? pingMinecraftServer;
    let pinged: Promise<MinecraftPingStatus | null> | undefined;
    const askServer = () =>
      (pinged ??= target
        ? pingCache.get(`${target.host}:${target.port}`, now, async () => {
            try {
              return await ping(target);
            } catch {
              return null;
            }
          })
        : Promise.resolve(null));

    const headStart = setTimeout(askServer, MINECRAFT_PING_HEAD_START_MS);
    let read: MinecraftFeedRead;
    try {
      read = await feedCache.get(url, now, () =>
        fetchMinecraftFeed(url, { fetchImpl: options.fetchImpl }),
      );
    } finally {
      clearTimeout(headStart);
    }

    let feed = read.kind === 'ok' ? read.feed : null;
    if (!feed && lastGood?.url === url && now - lastGood.at <= MINECRAFT_LAST_GOOD_KEEP_MS) {
      feed = lastGood.feed;
    }
    const feedView = feed ? viewFromFeed(feed, now) : null;
    if (feedView?.status === 'online') return feedView;
    return composeMinecraftView(feedView, await askServer());
  } catch {
    return composeMinecraftView(null, null);
  }
}

/** The view for this request (shared by a page and its metadata), or null when off. */
export const loadMinecraftView = cache((): Promise<MinecraftView | null> => getMinecraftView());

/**
 * The home page card, or null to leave it out (only when the feature is off).
 * When nothing is cached and the answer takes longer than `budgetMs` (a cold
 * start with the feed down) it's the "status unknown" card, so the section
 * and its links stay put; the lookup carries on for the next view.
 */
export async function loadMinecraftCard(
  budgetMs: number = MINECRAFT_CARD_BUDGET_MS,
  options?: MinecraftLoadOptions,
): Promise<MinecraftCardView | null> {
  if (!isMinecraftEnabled(options?.env)) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<'late'>((resolve) => {
    timer = setTimeout(() => resolve('late'), budgetMs);
  });
  try {
    const view = await Promise.race([
      options ? getMinecraftView(options) : loadMinecraftView(),
      timeout,
    ]);
    if (view === 'late') return unknownMinecraftCard();
    return view ? toMinecraftCard(view) : null;
  } finally {
    clearTimeout(timer);
  }
}
