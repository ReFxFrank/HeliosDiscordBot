import type { Prisma, PrismaClient, TwitchRewardRedemptionStatus } from '@prisma/client';
// Circular with ./index, which is fine: `prisma` is only read when a function
// is called (as a parameter default), long after both modules have loaded.
import { prisma } from './index';

/**
 * Rewards: viewers redeem the bot's own rewards with loyalty points from chat.
 * Each redemption is a TwitchRewardRedemption row: PENDING in the streamer's
 * queue until a mod marks it DONE or REFUNDED (which gives the points back),
 * or DONE straight away for rewards that skip the queue. Refunded
 * redemptions don't count towards cooldowns or per-stream limits.
 */

type Db = PrismaClient | Prisma.TransactionClient;

/** Statuses that count towards cooldowns and per-stream limits. */
export const REWARD_COUNTED_STATUSES: TwitchRewardRedemptionStatus[] = ['PENDING', 'DONE'];

/** How long resolved redemptions are kept (pending ones stay until someone resolves them). */
export const REWARD_REDEMPTION_KEEP_DAYS = 30;

/**
 * Hold the per-reward lock until the transaction ends, so two viewers
 * redeeming the same reward at once are checked and recorded one after the
 * other (the second sees the first's row when it counts).
 */
export async function lockReward(
  tx: Prisma.TransactionClient,
  guildId: string,
  rewardId: string,
): Promise<void> {
  // $executeRaw, not $queryRaw: the lock function returns void, which
  // $queryRaw can't read back.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`twitchreward:${guildId}`}), hashtext(${rewardId}))`;
}

export interface RewardUsage {
  /** The reward's latest counted redemption by anyone, or null. */
  lastAt: Date | null;
  /** This viewer's latest counted redemption of it, or null. */
  userLastAt: Date | null;
  /**
   * Counted redemptions in this stream. Offline (no stream), the ones made
   * offline since the last stream ended: an offline stretch counts as one
   * "stream" for the limits.
   */
  streamCount: number;
  /** This viewer's counted redemptions in this stream (or offline stretch, as above). */
  userStreamCount: number;
}

/**
 * Where the current offline stretch starts: when the channel's latest stream
 * ended (or started, if it was never closed). Null when no stream was ever
 * recorded, so every offline redemption counts.
 */
export async function offlineSince(db: Db, guildId: string): Promise<Date | null> {
  const latest = await db.twitchStream.findFirst({
    where: { guildId },
    orderBy: { startedAt: 'desc' },
    select: { startedAt: true, endedAt: true },
  });
  return latest ? (latest.endedAt ?? latest.startedAt) : null;
}

/** What the cooldowns and per-stream limits need, read in one go. */
export async function rewardUsage(
  db: Db,
  query: { guildId: string; rewardId: string; userId: string; streamId: string | null },
): Promise<RewardUsage> {
  const { guildId, rewardId, userId, streamId } = query;
  const counted = { in: REWARD_COUNTED_STATUSES };
  // Live: this stream's rows. Offline: the offline rows since the last stream.
  const since = streamId ? null : await offlineSince(db, guildId);
  const window: Prisma.TwitchRewardRedemptionWhereInput = streamId
    ? { streamId }
    : { streamId: null, ...(since ? { createdAt: { gte: since } } : {}) };
  const [last, userLast, streamCount, userStreamCount] = await Promise.all([
    db.twitchRewardRedemption.findFirst({
      where: { guildId, rewardId, status: counted },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    }),
    db.twitchRewardRedemption.findFirst({
      where: { guildId, rewardId, userId, status: counted },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    }),
    db.twitchRewardRedemption.count({ where: { guildId, rewardId, ...window, status: counted } }),
    db.twitchRewardRedemption.count({
      where: { guildId, rewardId, ...window, userId, status: counted },
    }),
  ]);
  return {
    lastAt: last?.createdAt ?? null,
    userLastAt: userLast?.createdAt ?? null,
    streamCount,
    userStreamCount,
  };
}

export interface NewRedemption {
  guildId: string;
  rewardId: string;
  rewardTitle: string;
  command: string;
  cost: number;
  userId: string;
  login: string;
  displayName: string;
  input: string | null;
  streamId: string | null;
  /** Skips the queue: recorded as done straight away. */
  done: boolean;
  /**
   * When it happened, from the same clock the cooldown check used (the bot's),
   * so a clock difference with the database can't shorten or stretch cooldowns.
   */
  at?: Date;
}

export function createRedemption(
  db: Db,
  data: NewRedemption,
): Promise<{ id: string; createdAt: Date }> {
  const { done, at, ...row } = data;
  const createdAt = at ?? new Date();
  return db.twitchRewardRedemption.create({
    data: {
      ...row,
      login: row.login.toLowerCase(),
      createdAt,
      status: done ? 'DONE' : 'PENDING',
      ...(done ? { resolvedAt: createdAt, resolvedBy: 'auto' } : {}),
    },
    select: { id: true, createdAt: true },
  });
}

export interface ResolvedRedemption {
  id: string;
  rewardTitle: string;
  cost: number;
  userId: string;
  login: string;
  displayName: string;
  input: string | null;
  /** The viewer's balance after a refund (null when nothing was given back). */
  balance: number | null;
  /**
   * Points actually given back: the cost, or less when the viewer's balance
   * hit the points cap (0 when marked done).
   */
  refunded: number;
}

/**
 * Mark a pending redemption done or refunded. It's one conditional update
 * (PENDING → the new status), so a double click or two mods at once change it
 * once: the second gets null. A refund gives the points back in the same
 * transaction, only when that update changed the row.
 */
export async function resolveRedemption(
  input: {
    guildId: string;
    id: string;
    status: Exclude<TwitchRewardRedemptionStatus, 'PENDING'>;
    by: string;
    /** Highest balance a viewer can hold (TWITCH_POINTS_MAX). */
    pointsMax: number;
  },
  db: PrismaClient = prisma,
): Promise<ResolvedRedemption | null> {
  const { guildId, id, status, by, pointsMax } = input;
  return db.$transaction(async (tx) => {
    const { count } = await tx.twitchRewardRedemption.updateMany({
      where: { id, guildId, status: 'PENDING' },
      data: { status, resolvedAt: new Date(), resolvedBy: by },
    });
    if (count !== 1) return null;
    const row = await tx.twitchRewardRedemption.findUnique({
      where: { id },
      select: {
        id: true,
        rewardTitle: true,
        cost: true,
        userId: true,
        login: true,
        displayName: true,
        input: true,
      },
    });
    if (!row) return null;
    let balance: number | null = null;
    let refunded = 0;
    if (status === 'REFUNDED' && row.cost > 0) {
      const amount = Math.trunc(row.cost);
      // The balance before, locked so nothing else changes it until the
      // refund lands: the difference is what was really given back (the cap
      // can make it less than the cost).
      const before = await tx.$queryRaw<{ points: number }[]>`
        SELECT "points" FROM "TwitchViewer"
        WHERE "guildId" = ${guildId} AND "userId" = ${row.userId}
        FOR UPDATE`;
      const rows = await tx.$queryRaw<{ points: number }[]>`
        INSERT INTO "TwitchViewer" ("guildId", "userId", "login", "displayName", "points", "lastSeen", "updatedAt")
        VALUES (${guildId}, ${row.userId}, ${row.login}, ${row.displayName},
                LEAST(${amount}::bigint, ${pointsMax}::bigint)::int, NOW(), NOW())
        ON CONFLICT ("guildId", "userId") DO UPDATE SET
          "points" = LEAST("TwitchViewer"."points"::bigint + ${amount}::bigint, ${pointsMax}::bigint)::int,
          "updatedAt" = NOW()
        RETURNING "points"`;
      balance = rows[0]?.points ?? null;
      if (balance !== null) {
        refunded = Math.min(amount, Math.max(0, balance - (before[0]?.points ?? 0)));
      }
    }
    return { ...row, balance, refunded };
  });
}

const QUEUE_SELECT = {
  id: true,
  rewardId: true,
  rewardTitle: true,
  command: true,
  cost: true,
  userId: true,
  login: true,
  displayName: true,
  input: true,
  status: true,
  createdAt: true,
  resolvedAt: true,
  resolvedBy: true,
} as const;

export type RedemptionListRow = Prisma.TwitchRewardRedemptionGetPayload<{
  select: typeof QUEUE_SELECT;
}>;

/** Redemptions waiting for the streamer, newest first. */
export function pendingRedemptions(
  guildId: string,
  take = 100,
  db: Db = prisma,
): Promise<RedemptionListRow[]> {
  return db.twitchRewardRedemption.findMany({
    where: { guildId, status: 'PENDING' },
    orderBy: { createdAt: 'desc' },
    take,
    select: QUEUE_SELECT,
  });
}

/** How many redemptions are waiting in all (the queue only lists the newest). */
export function pendingRedemptionCount(guildId: string, db: Db = prisma): Promise<number> {
  return db.twitchRewardRedemption.count({ where: { guildId, status: 'PENDING' } });
}

/** Done and refunded redemptions, latest first. */
export function recentRedemptions(
  guildId: string,
  take = 50,
  db: Db = prisma,
): Promise<RedemptionListRow[]> {
  return db.twitchRewardRedemption.findMany({
    where: { guildId, status: { in: ['DONE', 'REFUNDED'] } },
    orderBy: { createdAt: 'desc' },
    take,
    select: QUEUE_SELECT,
  });
}

/** Delete resolved redemptions older than the cutoff (viewer text isn't kept forever). */
export async function pruneRewardRedemptions(cutoff: Date, db: Db = prisma): Promise<number> {
  const { count } = await db.twitchRewardRedemption.deleteMany({
    where: { status: { in: ['DONE', 'REFUNDED'] }, createdAt: { lt: cutoff } },
  });
  return count;
}
