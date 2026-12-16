import { markTtsWebQueued, prisma } from '@refx/database';
import { TTS_ACTIVE_STATUSES, type TtsSource, type TtsStatus } from '@refx/shared';
import { grantPoints, type ViewerRef } from './twitchPointsData';

/**
 * Database side of Twitch text to speech (TwitchTtsMessage rows). The bot
 * inserts, expires and settles rows; the web overlay leases and finishes them.
 */

/** Statuses a message can't leave again (refunds/redemptions are settled for these). */
export const TTS_TERMINAL_STATUSES = [
  'played',
  'skipped',
  'rejected',
  'expired',
  'failed',
] as const;

const ACTIVE = [...TTS_ACTIVE_STATUSES];

export interface TtsRow {
  id: string;
  guildId: string;
  status: string;
  userId: string;
  userLogin: string;
  userName: string;
  cost: number;
  redemptionId: string | null;
  rewardId: string | null;
}

/** Messages waiting or playing, for the whole channel or one viewer. */
export function countActive(guildId: string, userId?: string): Promise<number> {
  return prisma.twitchTtsMessage.count({
    where: { guildId, status: { in: ACTIVE }, ...(userId !== undefined ? { userId } : {}) },
  });
}

export function createTtsMessage(data: {
  id: string;
  guildId: string;
  source: TtsSource;
  status: Extract<TtsStatus, 'pending' | 'queued'>;
  userId: string;
  userLogin: string;
  userName: string;
  text: string;
  voice: string;
  durationMs: number;
  cost: number;
  redemptionId: string | null;
  rewardId: string | null;
}, webRequestId?: string): Promise<{ id: string; createdAt: Date }> {
  if (!webRequestId) return prisma.twitchTtsMessage.create({ data, select: { id: true, createdAt: true } });
  // A website request becomes this message in the same transaction, or not
  // at all (it was refunded meanwhile): it's never both queued and refunded.
  return prisma.$transaction(async (tx) => {
    const row = await tx.twitchTtsMessage.create({ data, select: { id: true, createdAt: true } });
    if (!(await markTtsWebQueued(tx, webRequestId, row.id))) throw new TtsWebRequestGone();
    return row;
  });
}

/** The website request was refunded (or queued) before its message could be saved. */
export class TtsWebRequestGone extends Error {
  constructor() {
    super('The website TTS request was already settled.');
    this.name = 'TtsWebRequestGone';
  }
}

/** 1-based place in line: everything active that came in no later than this one. */
export function queuePosition(guildId: string, createdAt: Date): Promise<number> {
  return prisma.twitchTtsMessage.count({
    where: { guildId, status: { in: ACTIVE }, createdAt: { lte: createdAt } },
  });
}

/** Waiting messages older than the cutoff expire (settlement refunds them). */
export async function expireOld(guildId: string, cutoff: Date): Promise<number> {
  const { count } = await prisma.twitchTtsMessage.updateMany({
    where: { guildId, status: { in: ['pending', 'queued'] }, createdAt: { lt: cutoff } },
    data: { status: 'expired', leaseUntil: null },
  });
  return count;
}

/**
 * Overlay leases that ran out (OBS closed, page reloaded mid-clip): back in
 * line while attempts are left, otherwise failed.
 */
export async function recoverLeases(
  guildId: string,
  now: Date,
  maxAttempts: number,
): Promise<{ requeued: number; failed: number }> {
  const lapsed = { OR: [{ leaseUntil: { lt: now } }, { leaseUntil: null }] };
  const requeued = await prisma.twitchTtsMessage.updateMany({
    where: { guildId, status: 'playing', attempts: { lt: maxAttempts }, ...lapsed },
    data: { status: 'queued', leaseUntil: null },
  });
  const failed = await prisma.twitchTtsMessage.updateMany({
    where: { guildId, status: 'playing', ...lapsed },
    data: { status: 'failed', leaseUntil: null },
  });
  return { requeued: requeued.count, failed: failed.count };
}

/** Finished rows whose refunds/redemption updates haven't run yet, minus `skip` (waiting to retry). */
export function unsettledRows(
  guildIds: string[],
  take: number,
  skip: readonly string[] = [],
): Promise<TtsRow[]> {
  if (guildIds.length === 0) return Promise.resolve([]);
  return prisma.twitchTtsMessage.findMany({
    where: {
      settled: false,
      status: { in: [...TTS_TERMINAL_STATUSES] },
      guildId: { in: guildIds },
      ...(skip.length > 0 ? { id: { notIn: [...skip] } } : {}),
    },
    orderBy: { createdAt: 'asc' },
    take,
    select: {
      id: true,
      guildId: true,
      status: true,
      userId: true,
      userLogin: true,
      userName: true,
      cost: true,
      redemptionId: true,
      rewardId: true,
    },
  });
}

/**
 * Atomically take a row for settlement and refund its points in the same
 * transaction; true for exactly one caller. If the refund fails (or the bot
 * dies half way) nothing is kept, so the next pass tries again.
 */
export async function claimSettlement(
  id: string,
  refund?: { guildId: string; viewer: ViewerRef; points: number },
): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    const { count } = await tx.twitchTtsMessage.updateMany({
      where: { id, settled: false },
      data: { settled: true },
    });
    if (count !== 1) return false;
    if (refund && refund.points > 0 && refund.viewer.id) {
      await grantPoints(refund.guildId, refund.viewer, refund.points, tx);
    }
    return true;
  });
}

/** Give a claim back so the next pass retries it (the redemption update must be retried). */
export async function unclaimSettlement(id: string): Promise<void> {
  await prisma.twitchTtsMessage.updateMany({
    where: { id, settled: true },
    data: { settled: false },
  });
}

/** Delete settled, finished messages older than the cutoff (viewer text isn't kept forever). */
export async function pruneTtsMessages(cutoff: Date): Promise<number> {
  const { count } = await prisma.twitchTtsMessage.deleteMany({
    where: { settled: true, status: { in: [...TTS_TERMINAL_STATUSES] }, createdAt: { lt: cutoff } },
  });
  return count;
}

/** Stop whatever is playing (the overlay notices within a couple of seconds). */
export async function skipPlaying(guildId: string): Promise<number> {
  const { count } = await prisma.twitchTtsMessage.updateMany({
    where: { guildId, status: 'playing' },
    data: { status: 'skipped', leaseUntil: null },
  });
  return count;
}

/** Drop everything still waiting (pending approval or queued). */
export async function clearWaiting(guildId: string): Promise<number> {
  const { count } = await prisma.twitchTtsMessage.updateMany({
    where: { guildId, status: { in: ['pending', 'queued'] } },
    data: { status: 'skipped', leaseUntil: null },
  });
  return count;
}
