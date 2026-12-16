import type { Prisma, PrismaClient, TwitchTtsWebStatus } from '@prisma/client';
// Circular with ./index, which is fine: `prisma` is only read when a function
// is called (as a parameter default), long after both modules have loaded.
import { prisma } from './index';
import { spendPoints } from './twitchPoints';
import { givePointsBack, isUniqueViolation } from './twitchRewards';

/**
 * Text to speech sent from the viewer site (TwitchTtsWebRequest rows): the
 * web app's side of sendWebTts (@refx/shared), the viewer's own list, and the
 * bot's outbox. A request is CHECKING until the bot has screened it, then
 * QUEUED (it became a TwitchTtsMessage, whose own settlement refunds it if it
 * isn't read) or REFUNDED (never got to the queue). Every step is one
 * conditional update, so a request is queued or refunded once, never both.
 */

type Db = PrismaClient | Prisma.TransactionClient;

/** TwitchTtsMessage statuses that count toward the queue (TTS_ACTIVE_STATUSES in @refx/shared). */
const ACTIVE_MESSAGE = ['pending', 'queued', 'playing'];

/** How long finished requests are kept (the TTS messages they became are kept as long). */
export const TTS_WEB_KEEP_DAYS = 30;

// ── Sending (the web app) ───────────────────────────────────────────────────

/** Hold the channel's web TTS lock until the transaction ends. */
async function lockChannel(tx: Prisma.TransactionClient, guildId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'twitchttsweb'}), hashtext(${guildId}))`;
}

function findRequestByKey(db: Db, guildId: string, idempotencyKey: string) {
  return db.twitchTtsWebRequest.findUnique({
    where: { guildId_idempotencyKey: { guildId, idempotencyKey } },
    select: { id: true, userId: true, status: true },
  });
}

/**
 * What the checks before a web TTS need: the channel's queue (waiting or
 * playing messages, plus web requests the bot hasn't checked yet), the same
 * for this viewer, and their latest message or request (the cooldown).
 */
export async function ttsWebUsage(
  db: Db,
  guildId: string,
  userId: string,
): Promise<{ active: number; mine: number; lastAt: Date | null }> {
  const active = { status: { in: ACTIVE_MESSAGE } };
  const [messages, checking, myMessages, myChecking, lastMessage, lastRequest] = await Promise.all([
    db.twitchTtsMessage.count({ where: { guildId, ...active } }),
    db.twitchTtsWebRequest.count({ where: { guildId, status: 'CHECKING' } }),
    db.twitchTtsMessage.count({ where: { guildId, userId, ...active } }),
    db.twitchTtsWebRequest.count({ where: { guildId, userId, status: 'CHECKING' } }),
    db.twitchTtsMessage.findFirst({
      where: { guildId, userId },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    }),
    db.twitchTtsWebRequest.findFirst({
      where: { guildId, userId, status: { not: 'REFUNDED' } },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    }),
  ]);
  const times = [lastMessage?.createdAt, lastRequest?.createdAt].filter((at): at is Date => Boolean(at));
  const lastAt = times.length > 0 ? new Date(Math.max(...times.map((at) => at.getTime()))) : null;
  return { active: messages + checking, mine: myMessages + myChecking, lastAt };
}

export interface NewTtsWebRequest {
  guildId: string;
  userId: string;
  login: string;
  displayName: string;
  text: string;
  voice: string;
  cost: number;
  staff: boolean;
  streamId: string | null;
  idempotencyKey: string;
  at: Date;
}

function createTtsWebRequest(db: Db, row: NewTtsWebRequest): Promise<{ id: string }> {
  const { at, ...data } = row;
  return db.twitchTtsWebRequest.create({ data: { ...data, createdAt: at }, select: { id: true } });
}

/**
 * The database side of sendWebTts (@refx/shared): one interactive
 * transaction holding the channel's lock, the key lookup, the counts, the
 * conditional spend and the insert.
 */
export function ttsWebStore(db: PrismaClient = prisma) {
  return {
    transaction: <T>(
      fn: (tx: {
        lock(guildId: string): Promise<void>;
        findByKey(
          guildId: string,
          key: string,
        ): Promise<{ id: string; userId: string; status: TwitchTtsWebStatus } | null>;
        usage(guildId: string, userId: string): Promise<{ active: number; mine: number; lastAt: Date | null }>;
        spendPoints(guildId: string, userId: string, amount: number): Promise<number | null>;
        createRequest(row: NewTtsWebRequest): Promise<{ id: string }>;
      }) => Promise<T>,
    ): Promise<T> =>
      db.$transaction((tx) =>
        fn({
          lock: (guildId) => lockChannel(tx, guildId),
          findByKey: (guildId, key) => findRequestByKey(tx, guildId, key),
          usage: (guildId, userId) => ttsWebUsage(tx, guildId, userId),
          spendPoints: (guildId, userId, amount) => spendPoints(guildId, userId, amount, tx),
          createRequest: (row) => createTtsWebRequest(tx, row),
        }),
      ),
    findByKey: (guildId: string, key: string) => findRequestByKey(db, guildId, key),
    isDuplicateKey: isUniqueViolation,
  };
}

// ── The viewer's own list ───────────────────────────────────────────────────

export interface ViewerTtsRow {
  id: string;
  text: string;
  voice: string;
  cost: number;
  status: TwitchTtsWebStatus;
  refundReason: string | null;
  refundDetail: string | null;
  createdAt: Date;
  /** The queue's message it became (null before, or once it was tidied away), with the voice it was really read in. */
  message: { status: string; playedAt: Date | null; voice: string } | null;
}

/** One viewer's own web TTS messages in a server, newest first, with what the queue did with each. */
export async function viewerTtsRequests(
  guildId: string,
  userId: string,
  take = 20,
  db: Db = prisma,
): Promise<ViewerTtsRow[]> {
  const rows = await db.twitchTtsWebRequest.findMany({
    where: { guildId, userId },
    orderBy: { createdAt: 'desc' },
    take,
    select: {
      id: true,
      text: true,
      voice: true,
      cost: true,
      status: true,
      refundReason: true,
      refundDetail: true,
      createdAt: true,
      ttsMessageId: true,
    },
  });
  const ids = rows.map((row) => row.ttsMessageId).filter((id): id is string => Boolean(id));
  const messages = ids.length
    ? await db.twitchTtsMessage.findMany({
        // Scoped to the server and viewer too: a row can only show its own message.
        where: { id: { in: ids }, guildId, userId },
        select: { id: true, status: true, playedAt: true, voice: true },
      })
    : [];
  const byId = new Map(messages.map((message) => [message.id, message]));
  return rows.map(({ ttsMessageId, ...row }) => {
    const message = ttsMessageId ? byId.get(ttsMessageId) : undefined;
    return { ...row, message: message ? { status: message.status, playedAt: message.playedAt, voice: message.voice } : null };
  });
}

// ── The bot's outbox ────────────────────────────────────────────────────────

const OUTBOX_SELECT = {
  id: true,
  guildId: true,
  userId: true,
  login: true,
  displayName: true,
  text: true,
  voice: true,
  cost: true,
  staff: true,
  streamId: true,
  createdAt: true,
  attempts: true,
} as const;

export type TtsWebRow = Prisma.TwitchTtsWebRequestGetPayload<{ select: typeof OUTBOX_SELECT }>;

const waiting = (now: Date): Prisma.TwitchTtsWebRequestWhereInput => ({
  status: 'CHECKING',
  OR: [{ leaseUntil: null }, { leaseUntil: { lt: now } }],
});

/**
 * Web TTS requests waiting for the bot whose lease is free, oldest first: in
 * these servers, or (no `guildIds`) in any server. `before` keeps only the
 * ones made before it (the stale sweep).
 */
export function waitingTtsWebRequests(
  query: { guildIds?: string[]; now: Date; take: number; before?: Date },
  db: Db = prisma,
): Promise<TtsWebRow[]> {
  return db.twitchTtsWebRequest.findMany({
    where: {
      ...waiting(query.now),
      ...(query.guildIds ? { guildId: { in: query.guildIds } } : {}),
      ...(query.before ? { createdAt: { lt: query.before } } : {}),
    },
    orderBy: { createdAt: 'asc' },
    take: query.take,
    select: OUTBOX_SELECT,
  });
}

/**
 * Take a request for `leaseMs` and count the attempt. False when someone else
 * holds it, or it was queued or refunded meanwhile.
 */
export async function claimTtsWebRequest(id: string, now: Date, leaseMs: number, db: Db = prisma): Promise<boolean> {
  const { count } = await db.twitchTtsWebRequest.updateMany({
    where: { id, ...waiting(now) },
    data: { leaseUntil: new Date(now.getTime() + leaseMs), attempts: { increment: 1 } },
  });
  return count === 1;
}

/**
 * Hold a request this bot is still working on (making the voice can take
 * longer than the lease) for another `leaseMs`. False when it isn't CHECKING
 * any more.
 */
export async function renewTtsWebRequest(id: string, now: Date, leaseMs: number, db: Db = prisma): Promise<boolean> {
  const { count } = await db.twitchTtsWebRequest.updateMany({
    where: { id, status: 'CHECKING' },
    data: { leaseUntil: new Date(now.getTime() + leaseMs) },
  });
  return count === 1;
}

/** How long the bot that queued a request holds it while it says so in chat. */
export const TTS_WEB_ANNOUNCE_LEASE_MS = 30_000;

/**
 * Mark a request queued as message `messageId`, inside the transaction that
 * creates that message, held for TTS_WEB_ANNOUNCE_LEASE_MS so only this bot
 * announces it (unless it fails to). False when it was refunded (or queued)
 * meanwhile: the caller must then roll the message back.
 */
export async function markTtsWebQueued(
  tx: Prisma.TransactionClient,
  id: string,
  messageId: string,
  now: Date = new Date(),
): Promise<boolean> {
  const { count } = await tx.twitchTtsWebRequest.updateMany({
    where: { id, status: 'CHECKING' },
    data: {
      status: 'QUEUED',
      ttsMessageId: messageId,
      resolvedAt: now,
      leaseUntil: new Date(now.getTime() + TTS_WEB_ANNOUNCE_LEASE_MS),
    },
  });
  return count === 1;
}

/** A queued request whose chat line didn't go out, with what the queue is doing with it. */
export interface UnannouncedTtsWeb {
  id: string;
  guildId: string;
  login: string;
  displayName: string;
  /** The queue's message status (pending, queued, playing, played, …); null once it's gone. */
  messageStatus: string | null;
}

const unannounced = (now: Date, since: Date): Prisma.TwitchTtsWebRequestWhereInput => ({
  status: 'QUEUED',
  announcedAt: null,
  resolvedAt: { gte: since },
  OR: [{ leaseUntil: null }, { leaseUntil: { lt: now } }],
});

/** Queued requests in these servers not announced yet, queued since `since`, lease free. */
export async function unannouncedTtsWebRequests(
  query: { guildIds: string[]; now: Date; since: Date; take: number },
  db: Db = prisma,
): Promise<UnannouncedTtsWeb[]> {
  const rows = await db.twitchTtsWebRequest.findMany({
    where: { ...unannounced(query.now, query.since), guildId: { in: query.guildIds } },
    orderBy: { resolvedAt: 'asc' },
    take: query.take,
    select: { id: true, guildId: true, login: true, displayName: true, ttsMessageId: true },
  });
  const ids = rows.map((row) => row.ttsMessageId).filter((id): id is string => Boolean(id));
  const messages = ids.length
    ? await db.twitchTtsMessage.findMany({ where: { id: { in: ids } }, select: { id: true, status: true } })
    : [];
  const status = new Map(messages.map((message) => [message.id, message.status]));
  return rows.map(({ ttsMessageId, ...row }) => ({
    ...row,
    messageStatus: ttsMessageId ? (status.get(ttsMessageId) ?? null) : null,
  }));
}

/** Take a queued request's announcement for `leaseMs`. False when someone else holds it or it's done. */
export async function claimTtsWebAnnouncement(
  id: string,
  now: Date,
  since: Date,
  leaseMs: number,
  db: Db = prisma,
): Promise<boolean> {
  const { count } = await db.twitchTtsWebRequest.updateMany({
    where: { id, ...unannounced(now, since) },
    data: { leaseUntil: new Date(now.getTime() + leaseMs) },
  });
  return count === 1;
}

/** The chat line went out (or isn't worth sending any more): never sent again. */
export async function markTtsWebAnnounced(id: string, at: Date, db: Db = prisma): Promise<void> {
  await db.twitchTtsWebRequest.updateMany({
    where: { id, status: 'QUEUED', announcedAt: null },
    data: { announcedAt: at, leaseUntil: null },
  });
}

export interface RefundedTtsWeb {
  id: string;
  cost: number;
  userId: string;
  login: string;
  displayName: string;
  text: string;
  /** The balance after (null when nothing went back). */
  balance: number | null;
  /** Points really given back (less than the cost when the balance hit the cap). */
  refunded: number;
}

/**
 * Refund a request that never reached the queue, with a reason for the
 * viewer's list, giving the points back in the same transaction. Once: null
 * when it was queued or refunded meanwhile.
 */
export async function refundTtsWebRequest(
  input: {
    id: string;
    /** A TtsWebRefundReason ("blocked", "banned", "stream_ended", "not_processed", "unchecked", "refused"). */
    reason: string;
    /** The TTS queue's own words, for "refused". */
    detail?: string | null;
    /** Highest balance a viewer can hold (TWITCH_POINTS_MAX). */
    pointsMax: number;
    now?: Date;
  },
  db: PrismaClient = prisma,
): Promise<RefundedTtsWeb | null> {
  const now = input.now ?? new Date();
  return db.$transaction(async (tx) => {
    const { count } = await tx.twitchTtsWebRequest.updateMany({
      where: { id: input.id, status: 'CHECKING' },
      data: {
        status: 'REFUNDED',
        refundReason: input.reason,
        refundDetail: input.detail ? input.detail.slice(0, 200) : null,
        resolvedAt: now,
        leaseUntil: null,
      },
    });
    if (count !== 1) return null;
    const row = await tx.twitchTtsWebRequest.findUnique({
      where: { id: input.id },
      select: { id: true, guildId: true, cost: true, userId: true, login: true, displayName: true, text: true },
    });
    if (!row) return null;
    const { guildId, ...rest } = row;
    return { ...rest, ...(await givePointsBack(tx, guildId, row, input.pointsMax)) };
  });
}

/** Delete finished requests older than the cutoff (viewer text isn't kept forever). */
export async function pruneTtsWebRequests(cutoff: Date, db: Db = prisma): Promise<number> {
  const { count } = await db.twitchTtsWebRequest.deleteMany({
    where: { status: { in: ['QUEUED', 'REFUNDED'] }, createdAt: { lt: cutoff } },
  });
  return count;
}
