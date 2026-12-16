import { prisma } from '@refx/database';
import { BOT_SHARD_COUNT_KEY, botGuildsKey, shardIdForGuild } from '@refx/shared';
import { getRedis } from './redis';

/**
 * "Is the bot actually in this server?" — checked by every dashboard guard.
 *
 * Why: Manage Server on a guild used to be enough to pass assertCanManage, even
 * for a server the bot had never joined. Anyone could make an empty Discord
 * server, sign in, and reach every action that doesn't need the bot there
 * (channel deletes by id, the Twitch connect flow, media uploads). The bots are
 * private, so "the bot is in it" means "the owner put it there".
 *
 * The answer comes from the bot itself: each shard keeps a Redis SET of the
 * guild ids it's in (rewritten on ready, guildCreate, guildDelete and every few
 * minutes, see apps/bot/src/lib/guildSync.ts), and this asks SISMEMBER. It
 * never asks Discord: a GET /guilds/{id} for a server the bot isn't in is a
 * 403, and enough of those (anyone can trigger them by opening /servers/<id>
 * for their own empty servers) get the shared VPS IP banned at Discord's edge,
 * taking both bots offline.
 *
 * Only when the bot hasn't published a set (it's down, Redis was flushed, or
 * an older bot build is running) does this fall back to the bot-written Guild
 * row (exists and not marked as left). The bot stamps leftAt on rows for
 * servers it isn't in at every start, so that row is a fair stand-in.
 */

const SNOWFLAKE = /^\d{17,20}$/;

/** A Discord id: 17–20 digits. Anything else must never reach a Discord URL. */
export function isSnowflake(value: unknown): value is string {
  return typeof value === 'string' && SNOWFLAKE.test(value);
}

/** Seconds a "yes" from the bot's set is reused in this process. */
export const PRESENT_MEMO_SECONDS = 30;
/** Short, so a server that just invited the bot opens almost straight away. */
export const ABSENT_MEMO_SECONDS = 5;
/** How long to wait on Redis before treating the set as unavailable. */
export const REDIS_TIMEOUT_MS = 1_500;

export type Presence = 'present' | 'absent' | 'unknown';

/** Resolves to `fallback` when `promise` takes longer than `ms`. */
function within<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(fallback);
      },
    );
  });
}

/**
 * What the bot's own guild set says: 'present' / 'absent' when the set for the
 * guild's shard exists, 'unknown' when it doesn't (bot down, not published
 * yet) or Redis can't be reached in time.
 */
export async function botSetPresence(guildId: string): Promise<Presence> {
  if (!isSnowflake(guildId)) return 'absent';
  const lookup = async (): Promise<Presence> => {
    const redis = getRedis();
    const count = Number(await redis.get(BOT_SHARD_COUNT_KEY));
    if (!Number.isInteger(count) || count < 1) return 'unknown';
    const key = botGuildsKey(count === 1 ? 0 : shardIdForGuild(guildId, count));
    const [exists, member] = await Promise.all([redis.exists(key), redis.sismember(key, guildId)]);
    if (!exists) return 'unknown';
    return member === 1 ? 'present' : 'absent';
  };
  return within(lookup(), REDIS_TIMEOUT_MS, 'unknown');
}

/** Per-process memo, so the layout + page + actions of one click share one answer. */
const memo = new Map<string, { present: boolean; until: number }>();
const inFlight = new Map<string, Promise<boolean>>();

/** Test hook: forget everything this process remembered. */
export function clearBotPresenceMemo(): void {
  memo.clear();
  inFlight.clear();
}

function remember(guildId: string, present: boolean, seconds: number): void {
  memo.set(guildId, { present, until: Date.now() + seconds * 1000 });
  if (memo.size > 5_000) {
    const oldest = memo.keys().next().value;
    if (oldest !== undefined) memo.delete(oldest);
  }
}

/** The bot-written Guild row: exists and not marked as left. */
async function guildRowSaysInstalled(guildId: string): Promise<boolean> {
  try {
    const row = await prisma.guild.findUnique({ where: { id: guildId }, select: { leftAt: true } });
    return Boolean(row && !row.leftAt);
  } catch {
    return false;
  }
}

async function resolve(guildId: string): Promise<boolean> {
  const presence = await botSetPresence(guildId);
  if (presence !== 'unknown') {
    const present = presence === 'present';
    remember(guildId, present, present ? PRESENT_MEMO_SECONDS : ABSENT_MEMO_SECONDS);
    return present;
  }
  // The bot hasn't said: fall back to its Guild row, briefly, so the set is
  // used again as soon as the bot publishes it.
  const present = await guildRowSaysInstalled(guildId);
  remember(guildId, present, ABSENT_MEMO_SECONDS);
  return present;
}

/** True when the bot is in the guild (see the file comment for how it's decided). */
export async function isBotInGuild(guildId: string): Promise<boolean> {
  if (!isSnowflake(guildId)) return false;

  const hit = memo.get(guildId);
  if (hit && hit.until > Date.now()) return hit.present;

  const pending = inFlight.get(guildId);
  if (pending) return pending;
  const checking = resolve(guildId).finally(() => inFlight.delete(guildId));
  inFlight.set(guildId, checking);
  return checking;
}
