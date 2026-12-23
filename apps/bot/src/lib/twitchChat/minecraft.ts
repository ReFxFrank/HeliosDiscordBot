import {
  MC_SNAPSHOT_KEY,
  minecraftChatFacts,
  minecraftStatsUrl,
  minecraftStatusFromFeed,
  minecraftStatusFromSnapshot,
  parseMinecraftChatFeed,
  type MinecraftChatFacts,
  type MinecraftChatFeed,
  type MinecraftChatStatus,
} from '@refx/shared';
import { safeFetchText } from '../safeFetch';

/**
 * What !minecraft answers with. The pack, versions and address come from the
 * stats feed the website's /minecraft page reads. Whether the server is up
 * comes from the game server agent's last report (the website keeps it in
 * Redis, a few seconds old), else from that feed. When neither knows, the
 * status is left out rather than guessed. Nothing here throws.
 */

const FEED_TIMEOUT_MS = 2_500;
const FEED_MAX_BYTES = 256 * 1024;
/** A feed answer is reused this long, a failure a little shorter. */
const FEED_FRESH_MS = 30_000;
const FEED_FAILURE_MS = 10_000;
/** The bot's Redis client waits forever while Redis is down. */
const REDIS_TIMEOUT_MS = 1_500;

/** The feed as last read; `last` outlives failures, so a restart doesn't undo a pack update. */
let feedCache: { url: string; until: number; last: MinecraftChatFeed | null } | null = null;
let feedFlight: Promise<MinecraftChatFeed | null> | null = null;

/** For the tests. */
export function forgetMinecraftFeed(): void {
  feedCache = null;
  feedFlight = null;
}

async function readFeed(url: string, now: number): Promise<MinecraftChatFeed | null> {
  if (feedCache?.url === url && now < feedCache.until) return feedCache.last;
  feedFlight ??= (async () => {
    const last = feedCache?.url === url ? feedCache.last : null;
    let next: MinecraftChatFeed | null = null;
    try {
      const raw = await safeFetchText(url, {
        maxBytes: FEED_MAX_BYTES,
        timeoutMs: FEED_TIMEOUT_MS,
      });
      next = parseMinecraftChatFeed(raw);
    } catch {
      // Down or slow (the map that serves it stops with the game server).
    }
    feedCache = {
      url,
      until: Date.now() + (next ? FEED_FRESH_MS : FEED_FAILURE_MS),
      last: next ?? last,
    };
    return feedCache.last;
  })().finally(() => {
    feedFlight = null;
  });
  return feedFlight;
}

/** The agent's last report, or null when there is none or Redis doesn't answer in time. */
async function readSnapshot(get: (key: string) => Promise<string | null>): Promise<string | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), REDIS_TIMEOUT_MS);
  });
  try {
    return await Promise.race([get(MC_SNAPSHOT_KEY), late]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Everything !minecraft says, or null when this bot has no Minecraft server (MINECRAFT_STATS_URL=off). */
export async function minecraftForChat(
  get: (key: string) => Promise<string | null>,
  env: Record<string, string | undefined> = process.env,
): Promise<{ facts: MinecraftChatFacts; status: MinecraftChatStatus | null } | null> {
  const url = minecraftStatsUrl(env);
  if (!url) return null;
  const [feed, snapshot] = await Promise.all([readFeed(url, Date.now()), readSnapshot(get)]);
  const now = Date.now();
  return {
    facts: minecraftChatFacts(feed),
    status: minecraftStatusFromSnapshot(snapshot, now) ?? minecraftStatusFromFeed(feed, now),
  };
}
