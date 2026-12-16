import type { Prisma, PrismaClient, TwitchRewardRedemptionStatus } from '@prisma/client';
// Circular with ./index, which is fine: `prisma` is only read when a function
// is called (as a parameter default), long after both modules have loaded.
import { prisma } from './index';
import {
  REWARD_COUNTED_STATUSES,
  givePointsBack,
  offlineSince,
  type ResolvedRedemption,
  type RewardUsage,
} from './twitchRewards';

/**
 * The viewer rewards site's reads (the catalogue's badges, a viewer's own
 * history and standing) and the bot's outbox for web redemptions.
 *
 * Web redemptions are saved unscreened (screenedAt null): the bot checks the
 * text with chat's blocked terms and the viewer against Twitch's bans, then
 * either marks the row screened and announces it in chat, or refunds it with
 * a reason. Every step is one conditional update, so a row is announced or
 * refunded once even when two bot processes (or a restart mid-way) reach it.
 */

type Db = PrismaClient | Prisma.TransactionClient;

// ── Catalogue and history ───────────────────────────────────────────────────

/**
 * Cooldown and limit counts for every reward on the catalogue at once (four
 * grouped queries, not four per reward), worked out exactly like rewardUsage:
 * pending and done rows count, refunded ones don't. Live, the per-stream
 * counts are this stream's; offline, the offline rows since the last stream
 * ended. Live with no stream id yet, they're 0 (the redeem itself refuses
 * limited rewards then).
 */
export async function rewardSiteUsage(
  query: {
    guildId: string;
    rewardIds: string[];
    /** The signed-in viewer, or null for anyone browsing. */
    userId: string | null;
    live: boolean;
    streamId: string | null;
  },
  db: Db = prisma,
): Promise<Map<string, RewardUsage>> {
  const { guildId, rewardIds, userId } = query;
  const usage = new Map<string, RewardUsage>(
    rewardIds.map((id) => [id, { lastAt: null, userLastAt: null, streamCount: 0, userStreamCount: 0 }]),
  );
  if (rewardIds.length === 0) return usage;
  const base: Prisma.TwitchRewardRedemptionWhereInput = {
    guildId,
    rewardId: { in: rewardIds },
    status: { in: REWARD_COUNTED_STATUSES },
  };
  let window: Prisma.TwitchRewardRedemptionWhereInput | null;
  if (query.live) {
    window = query.streamId ? { streamId: query.streamId } : null;
  } else {
    const since = await offlineSince(db, guildId);
    window = { streamId: null, ...(since ? { createdAt: { gte: since } } : {}) };
  }

  const last = await db.twitchRewardRedemption.groupBy({
    by: ['rewardId'],
    where: base,
    _max: { createdAt: true },
  });
  for (const row of last) {
    const entry = usage.get(row.rewardId);
    if (entry) entry.lastAt = row._max.createdAt ?? null;
  }
  if (window) {
    const counts = await db.twitchRewardRedemption.groupBy({
      by: ['rewardId'],
      where: { ...base, ...window },
      _count: { _all: true },
    });
    for (const row of counts) {
      const entry = usage.get(row.rewardId);
      if (entry) entry.streamCount = row._count._all;
    }
  }
  if (userId) {
    const mine = { ...base, userId };
    const userLast = await db.twitchRewardRedemption.groupBy({
      by: ['rewardId'],
      where: mine,
      _max: { createdAt: true },
    });
    for (const row of userLast) {
      const entry = usage.get(row.rewardId);
      if (entry) entry.userLastAt = row._max.createdAt ?? null;
    }
    if (window) {
      const userCounts = await db.twitchRewardRedemption.groupBy({
        by: ['rewardId'],
        where: { ...mine, ...window },
        _count: { _all: true },
      });
      for (const row of userCounts) {
        const entry = usage.get(row.rewardId);
        if (entry) entry.userStreamCount = row._count._all;
      }
    }
  }
  return usage;
}

const HISTORY_SELECT = {
  id: true,
  rewardId: true,
  rewardTitle: true,
  cost: true,
  input: true,
  status: true,
  source: true,
  createdAt: true,
  resolvedAt: true,
  screenedAt: true,
  refundReason: true,
} as const;

export type ViewerRedemptionRow = Prisma.TwitchRewardRedemptionGetPayload<{
  select: typeof HISTORY_SELECT;
}>;

/** One viewer's own redemptions in a server, newest first (chat and web). */
export function viewerRedemptions(
  guildId: string,
  userId: string,
  take = 50,
  db: Db = prisma,
): Promise<ViewerRedemptionRow[]> {
  return db.twitchRewardRedemption.findMany({
    where: { guildId, userId },
    orderBy: { createdAt: 'desc' },
    take,
    select: HISTORY_SELECT,
  });
}

/** A redemption's state as the viewer site's polling sees it. */
export interface ViewerRedemptionStatus {
  id: string;
  status: TwitchRewardRedemptionStatus;
  source: 'CHAT' | 'WEB';
  screenedAt: Date | null;
}

/**
 * Just the ids and states of one viewer's newest redemptions (what the
 * history shows), for the polling endpoint: it only needs to notice that
 * something changed, not the text.
 */
export function viewerRedemptionStatuses(
  guildId: string,
  userId: string,
  take = 50,
  db: Db = prisma,
): Promise<ViewerRedemptionStatus[]> {
  return db.twitchRewardRedemption.findMany({
    where: { guildId, userId },
    orderBy: { createdAt: 'desc' },
    take,
    select: { id: true, status: true, source: true, screenedAt: true },
  });
}

/**
 * Whether a redemption is a web one still waiting for the bot's check
 * (pending and unscreened): the dashboard's Done refuses those.
 */
export async function redemptionBeingChecked(guildId: string, id: string, db: Db = prisma): Promise<boolean> {
  const row = await db.twitchRewardRedemption.findFirst({
    where: { id, guildId, status: 'PENDING', source: 'WEB', screenedAt: null },
    select: { id: true },
  });
  return Boolean(row);
}

export interface ViewerStanding {
  points: number;
  watchSeconds: number;
  /** 1 = the most points; null when they have none or their login is ignored. */
  rank: number | null;
}

/**
 * A viewer's balance, watch time and place on the points board (the bot's
 * pointsRank: how many have more, ignoring `ignored` logins, plus one). A
 * viewer with no row yet has 0 of everything.
 */
export async function viewerStanding(
  guildId: string,
  userId: string,
  ignored: readonly string[] = [],
  db: Db = prisma,
): Promise<ViewerStanding> {
  const row = await db.twitchViewer.findUnique({
    where: { guildId_userId: { guildId, userId } },
    select: { points: true, watchSeconds: true, login: true },
  });
  if (!row) return { points: 0, watchSeconds: 0, rank: null };
  const skip = ignored.map((login) => login.toLowerCase());
  if (row.points <= 0 || skip.includes(row.login.toLowerCase())) {
    return { points: row.points, watchSeconds: row.watchSeconds, rank: null };
  }
  const above = await db.twitchViewer.count({
    where: {
      guildId,
      points: { gt: row.points },
      ...(skip.length ? { login: { notIn: skip } } : {}),
    },
  });
  return { points: row.points, watchSeconds: row.watchSeconds, rank: above + 1 };
}

// ── The bot's outbox ────────────────────────────────────────────────────────

/** Unscreened web redemptions: pending, or done straight away (skips the queue) but not checked yet. */
const UNSCREENED_STATUSES: TwitchRewardRedemptionStatus[] = ['PENDING', 'DONE'];

const OUTBOX_SELECT = {
  id: true,
  guildId: true,
  rewardId: true,
  rewardTitle: true,
  command: true,
  cost: true,
  userId: true,
  login: true,
  displayName: true,
  input: true,
  streamId: true,
  status: true,
  createdAt: true,
  attempts: true,
} as const;

export type WebRedemptionRow = Prisma.TwitchRewardRedemptionGetPayload<{
  select: typeof OUTBOX_SELECT;
}>;

const unscreened = (now: Date): Prisma.TwitchRewardRedemptionWhereInput => ({
  source: 'WEB',
  screenedAt: null,
  status: { in: UNSCREENED_STATUSES },
  OR: [{ leaseUntil: null }, { leaseUntil: { lt: now } }],
});

/**
 * Web redemptions waiting for the bot whose lease is free, oldest first: in
 * these servers, or (no `guildIds`) in any server. `before` keeps only the
 * ones made before it (the stale sweep).
 */
export function unscreenedWebRedemptions(
  query: { guildIds?: string[]; now: Date; take: number; before?: Date },
  db: Db = prisma,
): Promise<WebRedemptionRow[]> {
  return db.twitchRewardRedemption.findMany({
    where: {
      ...unscreened(query.now),
      ...(query.guildIds ? { guildId: { in: query.guildIds } } : {}),
      ...(query.before ? { createdAt: { lt: query.before } } : {}),
    },
    orderBy: { createdAt: 'asc' },
    take: query.take,
    select: OUTBOX_SELECT,
  });
}

/**
 * Take a web redemption for `leaseMs` and count the attempt. False when
 * someone else holds it, or it was screened or refunded meanwhile. A lease
 * that runs out (the bot died mid-way) frees the row for the next tick.
 */
export async function claimWebRedemption(
  id: string,
  now: Date,
  leaseMs: number,
  db: Db = prisma,
): Promise<boolean> {
  const { count } = await db.twitchRewardRedemption.updateMany({
    where: { id, ...unscreened(now) },
    data: { leaseUntil: new Date(now.getTime() + leaseMs), attempts: { increment: 1 } },
  });
  return count === 1;
}

/**
 * The redemption passed the checks: mark it screened, and hold it for
 * `leaseMs` while its announcement is sent. True only for the call that did
 * it, so exactly one caller announces it.
 */
export async function passWebRedemption(
  id: string,
  now: Date,
  leaseMs: number,
  db: Db = prisma,
): Promise<boolean> {
  const { count } = await db.twitchRewardRedemption.updateMany({
    where: { id, source: 'WEB', screenedAt: null, status: { in: UNSCREENED_STATUSES } },
    data: { screenedAt: now, leaseUntil: new Date(now.getTime() + leaseMs) },
  });
  return count === 1;
}

/** Screened web redemptions whose announcement didn't go out (yet): not refunded, lease free. */
const unannounced = (now: Date, since: Date): Prisma.TwitchRewardRedemptionWhereInput => ({
  source: 'WEB',
  screenedAt: { gte: since },
  announcedAt: null,
  status: { in: UNSCREENED_STATUSES },
  OR: [{ leaseUntil: null }, { leaseUntil: { lt: now } }],
});

/**
 * Web redemptions that passed the checks but whose chat announcement wasn't
 * sent (the send budget was spent, Twitch refused it, the bot died right
 * after passing it), screened since `since`, oldest first: the bot tries
 * again, so every web redeem is announced.
 */
export function unannouncedWebRedemptions(
  query: { guildIds: string[]; now: Date; since: Date; take: number },
  db: Db = prisma,
): Promise<WebRedemptionRow[]> {
  return db.twitchRewardRedemption.findMany({
    where: { ...unannounced(query.now, query.since), guildId: { in: query.guildIds } },
    orderBy: { createdAt: 'asc' },
    take: query.take,
    select: OUTBOX_SELECT,
  });
}

/**
 * Take an unannounced (screened) web redemption for `leaseMs` to send its
 * announcement again. False when someone else holds it, it was announced or
 * refunded meanwhile, or it was screened before `since` (given up on).
 */
export async function claimWebAnnouncement(
  id: string,
  now: Date,
  since: Date,
  leaseMs: number,
  db: Db = prisma,
): Promise<boolean> {
  const { count } = await db.twitchRewardRedemption.updateMany({
    where: { id, ...unannounced(now, since) },
    data: { leaseUntil: new Date(now.getTime() + leaseMs), attempts: { increment: 1 } },
  });
  return count === 1;
}

/** The bot posted the chat announcement (and lets go of the row). */
export async function markRedemptionAnnounced(id: string, at: Date, db: Db = prisma): Promise<void> {
  await db.twitchRewardRedemption.updateMany({ where: { id }, data: { announcedAt: at, leaseUntil: null } });
}

/**
 * Refund an unscreened web redemption (pending, or done for a reward that
 * skips the queue) with a reason for the viewer's history, and give the
 * points back in the same transaction. Once: null when it was screened,
 * refunded or resolved meanwhile.
 */
export async function refundWebRedemption(
  input: {
    guildId: string;
    id: string;
    /** A RewardRefundReason ("blocked", "banned", "stream_ended", "not_processed", "unchecked"). */
    reason: string;
    /** Highest balance a viewer can hold (TWITCH_POINTS_MAX). */
    pointsMax: number;
    now?: Date;
  },
  db: PrismaClient = prisma,
): Promise<ResolvedRedemption | null> {
  const { guildId, id, reason, pointsMax } = input;
  const now = input.now ?? new Date();
  return db.$transaction(async (tx) => {
    const { count } = await tx.twitchRewardRedemption.updateMany({
      where: { id, guildId, source: 'WEB', screenedAt: null, status: { in: UNSCREENED_STATUSES } },
      data: {
        status: 'REFUNDED',
        refundReason: reason,
        resolvedAt: now,
        resolvedBy: 'bot',
        leaseUntil: null,
      },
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
    return { ...row, ...(await givePointsBack(tx, guildId, row, pointsMax)) };
  });
}
