import { Prisma, type PrismaClient } from '@prisma/client';
// Circular with ./index, which is fine: `prisma` is only read when a function
// is called (as a parameter default), long after both modules have loaded.
import { prisma } from './index';

/**
 * !ribbit check-ins: each viewer can check in once per stream. A streak counts
 * the channel's streams in a row the viewer checked in on, where "the
 * channel's streams" are the ones anybody checked in on (a stream nobody
 * checked in on doesn't break anyone's streak, since we never saw it).
 */

type Db = PrismaClient | Prisma.TransactionClient;

export type CheckInResult = { fresh: false } | { fresh: true; streak: number; total: number };

/**
 * Record a viewer's check-in for a stream (Twitch's stream id). Returns
 * `{ fresh: false }` when they already checked in on this stream, including
 * when two of their messages race each other.
 */
export async function recordCheckIn(
  guildId: string,
  viewer: { id: string; login: string },
  streamKey: string,
  db: Db = prisma,
): Promise<CheckInResult> {
  const existing = await db.twitchCheckIn.findUnique({
    where: { guildId_streamKey_userId: { guildId, streamKey, userId: viewer.id } },
    select: { id: true },
  });
  if (existing) return { fresh: false };

  const [previous, last] = await Promise.all([
    // The channel's previous stream: the latest one anybody checked in on.
    db.twitchCheckIn.findFirst({
      where: { guildId, streamKey: { not: streamKey } },
      orderBy: { createdAt: 'desc' },
      select: { streamKey: true },
    }),
    db.twitchCheckIn.findFirst({
      where: { guildId, userId: viewer.id },
      orderBy: { createdAt: 'desc' },
      select: { streamKey: true, streak: true, total: true },
    }),
  ]);
  const streak = last && previous && last.streamKey === previous.streamKey ? last.streak + 1 : 1;
  const total = (last?.total ?? 0) + 1;

  const create = () =>
    db.twitchCheckIn.create({
      data: { guildId, userId: viewer.id, login: viewer.login.toLowerCase(), streamKey, streak, total },
    });
  try {
    try {
      await create();
    } catch (err) {
      // Twitch settings live on the Guild row, so it's nearly always there;
      // only when it isn't, make it and try once more (rather than an extra
      // write on every check-in, all landing at once when the stream starts).
      if (!prismaError(err, 'P2003')) throw err;
      await db.guild.upsert({ where: { id: guildId }, update: {}, create: { id: guildId } });
      await create();
    }
  } catch (err) {
    // Two !ribbit messages at once: the other one checked them in.
    if (prismaError(err, 'P2002')) return { fresh: false };
    throw err;
  }
  return { fresh: true, streak, total };
}

const prismaError = (err: unknown, code: string) =>
  err instanceof Prisma.PrismaClientKnownRequestError && err.code === code;

/** A viewer's latest check-in: their total, the streak it was on, and when. */
export async function checkInStats(
  guildId: string,
  userId: string,
  db: Db = prisma,
): Promise<{ total: number; streak: number; lastAt: Date } | null> {
  const last = await db.twitchCheckIn.findFirst({
    where: { guildId, userId },
    orderBy: { createdAt: 'desc' },
    select: { total: true, streak: true, createdAt: true },
  });
  return last ? { total: last.total, streak: last.streak, lastAt: last.createdAt } : null;
}
