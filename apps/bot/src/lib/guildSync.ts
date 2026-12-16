import { prisma } from '@refx/database';
import {
  BOT_GUILDS_REFRESH_MS,
  BOT_GUILDS_SENTINEL,
  BOT_GUILDS_TTL_SECONDS,
  BOT_SHARD_COUNT_KEY,
  botGuildsKey,
  shardIdForGuild,
} from '@refx/shared';
import type { Client, Guild } from 'discord.js';
import type { Redis } from 'ioredis';

/** Upsert a guild's metadata mirror (§4.4) from a gateway Guild object. */
export async function upsertGuildMeta(guild: Guild): Promise<void> {
  const data = {
    name: guild.name,
    icon: guild.icon,
    ownerId: guild.ownerId,
    memberCount: guild.memberCount,
    // We're in this guild right now — clear any stale "bot was kicked" marker
    // (set by guildDelete) so the dashboard offers it again after a re-invite.
    leftAt: null,
  };
  await prisma.guild.upsert({
    where: { id: guild.id },
    update: data,
    create: { id: guild.id, joinedAt: guild.joinedAt ?? new Date(), ...data },
  });
}

/**
 * Backfill the guild-metadata mirror for every guild this shard is currently in.
 * `guildCreate` only fires for joins that happen while the bot is online, so a
 * guild the bot was already in at startup would otherwise have no `Guild` row —
 * which makes the dashboard show "Invite" for a server the bot is actually in.
 * Run on ClientReady. Per-guild failures are isolated so one bad row can't abort
 * the rest.
 *
 * It also stamps `leftAt` on rows this shard owns but isn't in (the bot was
 * removed while offline, or the row was made by an old dashboard save for a
 * server the bot never joined), publishes the guild set the dashboard checks,
 * and starts the periodic re-publish.
 */
export async function syncAllGuilds(client: Client): Promise<void> {
  const guilds = [...client.guilds.cache.values()];
  await Promise.all(guilds.map((guild) => upsertGuildMeta(guild).catch(() => undefined)));
  await markDepartedGuilds(client).catch(() => undefined);
  await publishGuildSet(client).catch(() => undefined);
  startGuildSetRefresh(client);
}

/** Which shards this client runs, and how many there are in total. */
export function shardLayout(client: Client): { ids: number[]; count: number } {
  if (client.shard) return { ids: [...client.shard.ids], count: client.shard.count };
  const configured = client.options.shardCount;
  const count = typeof configured === 'number' && configured > 0 ? configured : 1;
  const shards = client.options.shards;
  const ids = Array.isArray(shards) ? [...shards] : Array.from({ length: count }, (_, i) => i);
  return { ids, count };
}

/** The shard a guild id belongs to, or null for something that isn't a Discord id. */
function shardOf(guildId: string, count: number): number | null {
  if (!/^\d{1,20}$/.test(guildId)) return null;
  return count === 1 ? 0 : shardIdForGuild(guildId, count);
}

/**
 * Stamp `leftAt` on Guild rows that belong to this client's shards but aren't
 * in its guild cache. At ready the cache lists every guild the bot is in
 * (unavailable ones included), so anything else isn't one. A re-invite clears
 * the stamp again through upsertGuildMeta. Returns how many were stamped.
 *
 * The bot can join a guild while this runs (its GUILD_CREATE adds it to the
 * cache and upserts its row). So membership is checked against the live
 * cache after the query, not a snapshot from before it, and once the stamp
 * is written any guild that has turned up in the cache since gets it cleared
 * again, in case its upsert landed just before our write.
 */
export async function markDepartedGuilds(client: Client): Promise<number> {
  const { ids, count } = shardLayout(client);
  const mine = new Set(ids);
  const rows = await prisma.guild.findMany({ where: { leftAt: null }, select: { id: true } });
  const gone = rows
    .map((row) => row.id)
    .filter((id) => {
      if (client.guilds.cache.has(id)) return false;
      const shard = shardOf(id, count);
      return shard !== null && mine.has(shard);
    });
  if (gone.length === 0) return 0;
  const result = await prisma.guild.updateMany({
    where: { id: { in: gone }, leftAt: null },
    data: { leftAt: new Date() },
  });
  const rejoined = gone.filter((id) => client.guilds.cache.has(id));
  if (rejoined.length > 0) {
    await prisma.guild.updateMany({
      where: { id: { in: rejoined } },
      data: { leftAt: null },
    });
  }
  return result.count;
}

/** The Redis calls the guild-set publisher makes (the bot's ioredis client has them). */
export type GuildSetStore = Pick<Redis, 'multi'>;

/** Guilds the bot was just removed from, in case the cache still lists them. */
const departed = new Set<string>();

/** guildDelete: never publish this guild again until the bot rejoins it. */
export function noteGuildLeft(guildId: string): void {
  departed.add(guildId);
}

/** guildCreate: the bot is back in this guild. */
export function noteGuildJoined(guildId: string): void {
  departed.delete(guildId);
}

const SADD_CHUNK = 1_000;

/**
 * Rewrite this client's guild sets in Redis in one MULTI: for each shard it
 * runs, the ids of the guilds it's in (plus the sentinel), with a TTL, and the
 * shard count. Replacing the whole set (instead of SADD/SREM) means a missed
 * event can't leave a stale id behind past the next refresh.
 */
export async function writeGuildSet(store: GuildSetStore, client: Client): Promise<void> {
  if (!client.isReady()) return;
  const { ids, count } = shardLayout(client);
  const byShard = new Map<number, string[]>(ids.map((id) => [id, []]));
  for (const guildId of client.guilds.cache.keys()) {
    if (departed.has(guildId)) continue;
    const shard = shardOf(guildId, count);
    if (shard === null) continue;
    byShard.get(shard)?.push(guildId);
  }
  const tx = store.multi();
  for (const [shard, members] of byShard) {
    const key = botGuildsKey(shard);
    const all = [BOT_GUILDS_SENTINEL, ...members];
    tx.del(key);
    for (let i = 0; i < all.length; i += SADD_CHUNK) tx.sadd(key, ...all.slice(i, i + SADD_CHUNK));
    tx.expire(key, BOT_GUILDS_TTL_SECONDS);
  }
  tx.set(BOT_SHARD_COUNT_KEY, String(count), 'EX', BOT_GUILDS_TTL_SECONDS);
  await tx.exec();
}

async function defaultStore(): Promise<GuildSetStore> {
  const { redis } = await import('../services/redis');
  return redis;
}

let running: Promise<void> | null = null;
let rerun = false;

/**
 * Publish this client's guild set (see writeGuildSet). Calls that land while
 * one is running are folded into a single re-run, so a burst of joins makes at
 * most two writes and the last one always sees the newest cache.
 */
export function publishGuildSet(client: Client, store?: GuildSetStore): Promise<void> {
  if (running) {
    rerun = true;
    return running;
  }
  running = (async () => {
    try {
      const target = store ?? (await defaultStore());
      do {
        rerun = false;
        await writeGuildSet(target, client);
      } while (rerun);
    } finally {
      running = null;
    }
  })();
  return running;
}

let refreshTimer: NodeJS.Timeout | null = null;

/** Re-publish every few minutes so the set's TTL never runs out while the bot is up. */
export function startGuildSetRefresh(client: Client): void {
  if (refreshTimer) return;
  refreshTimer = setInterval(() => {
    void publishGuildSet(client).catch(() => undefined);
  }, BOT_GUILDS_REFRESH_MS);
  refreshTimer.unref();
}

/** Test hook. */
export function resetGuildSetState(): void {
  if (refreshTimer) clearInterval(refreshTimer);
  refreshTimer = null;
  running = null;
  rerun = false;
  departed.clear();
}

/**
 * Debounced member-count refresh. Member add/remove can burst, so we coalesce
 * updates per guild. This is a best-effort cache refresh, NOT a durable
 * scheduled effect, so an in-memory timer is appropriate here (it does not need
 * to survive a restart — the count is re-read on the next event or guildCreate).
 */
const pending = new Map<string, NodeJS.Timeout>();

export function scheduleMemberCountSync(guild: Guild, delayMs = 30_000): void {
  const existing = pending.get(guild.id);
  if (existing) clearTimeout(existing);
  const timer = setTimeout(() => {
    pending.delete(guild.id);
    void prisma.guild
      .update({ where: { id: guild.id }, data: { memberCount: guild.memberCount } })
      .catch(() => {
        /* guild row may not exist yet; guildCreate will create it */
      });
  }, delayMs);
  timer.unref();
  pending.set(guild.id, timer);
}
