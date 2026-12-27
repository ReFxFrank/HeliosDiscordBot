import type { Prisma, PrismaClient, TwitchFrogChange } from '@prisma/client';
// Circular with ./index, which is fine: `prisma` is only read when a function
// is called (as a parameter default), long after both modules have loaded.
import { prisma } from './index';
import { balanceOf, spendPoints } from './twitchPoints';
import { offlineSince } from './twitchRewards';

/**
 * Frog box: viewers' collections (TwitchFrog) and their history
 * (TwitchFrogChange). The rules are openFrogBox and editFrogs in @refx/shared;
 * this is what they run on.
 */

type Db = PrismaClient | Prisma.TransactionClient;
type FrogChangeKind = 'open' | 'give' | 'remove';

interface Held {
  copies: number;
  shinies: number;
}

/** Owned: a copy or a Shiny (rows can be left at 0 and 0). */
const OWNED = { OR: [{ copies: { gt: 0 } }, { shinies: { gt: 0 } }] };

/**
 * Hold the per-viewer lock until the transaction ends, so everything that
 * changes one viewer's frogs happens one after the other.
 */
async function lockViewer(tx: Db, guildId: string, userId: string): Promise<void> {
  // $executeRaw, not $queryRaw: the lock function returns void, which
  // $queryRaw can't read back.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`twitchfrogs:${guildId}`}), hashtext(${userId}))`;
}

/** Add one copy; the fifth becomes a Shiny in the same statement. */
async function addCopy(tx: Db, guildId: string, userId: string, frogId: number): Promise<Held> {
  const rows = await tx.$queryRaw<Held[]>`
    INSERT INTO "TwitchFrog" ("guildId", "userId", "frogId", "copies", "shinies", "firstAt", "updatedAt")
    VALUES (${guildId}, ${userId}, ${frogId}, 1, 0, NOW(), NOW())
    ON CONFLICT ("guildId", "userId", "frogId") DO UPDATE SET
      "copies" = ("TwitchFrog"."copies" + 1) % 5,
      "shinies" = "TwitchFrog"."shinies" + ("TwitchFrog"."copies" + 1) / 5,
      "updatedAt" = NOW()
    RETURNING "copies", "shinies"`;
  const held = rows[0];
  if (!held) throw new Error('Adding a frog returned no row');
  return held;
}

/** Take one copy; with only Shinies left, one breaks back into 4 copies. Null when they own none. */
async function removeCopy(
  tx: Db,
  guildId: string,
  userId: string,
  frogId: number,
): Promise<Held | null> {
  const rows = await tx.$queryRaw<Held[]>`
    UPDATE "TwitchFrog" SET
      "copies" = CASE WHEN "copies" > 0 THEN "copies" - 1 ELSE 4 END,
      "shinies" = CASE WHEN "copies" > 0 THEN "shinies" ELSE "shinies" - 1 END,
      "updatedAt" = NOW()
    WHERE "guildId" = ${guildId} AND "userId" = ${userId} AND "frogId" = ${frogId}
      AND ("copies" > 0 OR "shinies" > 0)
    RETURNING "copies", "shinies"`;
  return rows[0] ?? null;
}

async function ownedIds(db: Db, guildId: string, userId: string): Promise<number[]> {
  const rows = await db.twitchFrog.findMany({
    where: { guildId, userId, ...OWNED },
    select: { frogId: true },
  });
  return rows.map((row) => row.frogId);
}

/** A viewer's last box and how many they opened this stream (offline: since the last one ended). */
async function usage(
  db: Db,
  { guildId, userId, streamId }: { guildId: string; userId: string; streamId: string | null },
): Promise<{ lastOpenAt: Date | null; streamCount: number }> {
  const since = streamId ? null : await offlineSince(db, guildId);
  const last = await db.twitchFrogChange.findFirst({
    where: { guildId, userId, kind: 'open' },
    orderBy: { createdAt: 'desc' },
    select: { createdAt: true },
  });
  const streamCount = await db.twitchFrogChange.count({
    where: {
      guildId,
      userId,
      kind: 'open',
      streamId,
      ...(since ? { createdAt: { gte: since } } : {}),
    },
  });
  return { lastOpenAt: last?.createdAt ?? null, streamCount };
}

const toChange = ({ createdAt, refId: _refId, kind, ...row }: TwitchFrogChange) => ({
  ...row,
  kind: kind as FrogChangeKind,
  at: createdAt,
});

interface NewChange {
  guildId: string;
  userId: string;
  login: string;
  displayName: string;
  kind: FrogChangeKind;
  frogId: number;
  copiesDelta: number;
  shiniesDelta: number;
  copiesAfter: number;
  shiniesAfter: number;
  ownedAfter: number;
  cost: number;
  streamId: string | null;
  source: string;
  by: string | null;
  requestKey: string | null;
  at: Date;
}

/** The database side of openFrogBox and editFrogs (the bot and the dashboard). */
export function frogStore(db: PrismaClient = prisma) {
  const inside = (tx: Prisma.TransactionClient) => ({
    lockViewer: (guildId: string, userId: string) => lockViewer(tx, guildId, userId),
    findChange: async (guildId: string, requestKey: string) => {
      const row = await tx.twitchFrogChange.findUnique({
        where: { guildId_requestKey: { guildId, requestKey } },
      });
      return row && toChange(row);
    },
    usage: (query: { guildId: string; userId: string; streamId: string | null }) =>
      usage(tx, query),
    spendPoints: (guildId: string, userId: string, amount: number) =>
      spendPoints(guildId, userId, amount, tx),
    balance: (guildId: string, userId: string) => balanceOf(guildId, userId, tx),
    addCopy: (guildId: string, userId: string, frogId: number) =>
      addCopy(tx, guildId, userId, frogId),
    removeCopy: (guildId: string, userId: string, frogId: number) =>
      removeCopy(tx, guildId, userId, frogId),
    ownedIds: (guildId: string, userId: string) => ownedIds(tx, guildId, userId),
    createChange: ({ at, ...row }: NewChange) =>
      tx.twitchFrogChange.create({ data: { ...row, createdAt: at }, select: { id: true } }),
  });
  return {
    transaction: <T>(fn: (tx: ReturnType<typeof inside>) => Promise<T>): Promise<T> =>
      db.$transaction((tx) => fn(inside(tx)), { maxWait: 5_000, timeout: 10_000 }),
  };
}

/** What a viewer holds, one row per frog (rows at 0 and 0 left out). */
export function frogHoldings(
  guildId: string,
  userId: string,
  db: Db = prisma,
): Promise<{ frogId: number; copies: number; shinies: number }[]> {
  return db.twitchFrog.findMany({
    where: { guildId, userId, ...OWNED },
    orderBy: { frogId: 'asc' },
    select: { frogId: true, copies: true, shinies: true },
  });
}

/** The latest changes to anyone's frogs, newest first. */
export async function recentFrogChanges(guildId: string, take = 50, db: Db = prisma) {
  const rows = await db.twitchFrogChange.findMany({
    where: { guildId },
    orderBy: { createdAt: 'desc' },
    take,
  });
  return rows.map(toChange);
}

/**
 * Frog owners who ever went by this login, for an account Twitch says is
 * gone. Logins get reused, so more than one means nobody can tell which.
 */
export async function frogOwnersByLogin(
  guildId: string,
  login: string,
  db: Db = prisma,
): Promise<{ userId: string; login: string; displayName: string }[]> {
  const name = login.toLowerCase();
  const [changes, viewers] = await Promise.all([
    db.twitchFrogChange.findMany({
      where: { guildId, login: name },
      distinct: ['userId'],
      select: { userId: true },
      take: 5,
    }),
    db.twitchViewer.findMany({
      where: { guildId, login: name },
      select: { userId: true },
      take: 5,
    }),
  ]);
  const ids = [...new Set([...changes, ...viewers].map((row) => row.userId))];
  const latest = await Promise.all(
    ids.map((userId) =>
      db.twitchFrogChange.findFirst({
        where: { guildId, userId },
        orderBy: { createdAt: 'desc' },
        select: { userId: true, login: true, displayName: true },
      }),
    ),
  );
  return latest.filter((row) => row !== null);
}
