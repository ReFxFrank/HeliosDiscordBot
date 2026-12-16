import { Prisma, prisma } from '@refx/database';
import { TWITCH_POINTS_MAX } from '@refx/shared';

/**
 * Database side of loyalty points (TwitchViewer rows). Every balance change is
 * a single SQL statement clamped to 0..TWITCH_POINTS_MAX, and spends only
 * succeed when the balance covers them, so concurrent games can't overdraw.
 */

export interface ViewerRef {
  id: string;
  login: string;
  name: string;
}

export interface ViewerRow {
  userId: string;
  login: string;
  displayName: string;
  points: number;
  watchSeconds: number;
}

const SELECT = {
  userId: true,
  login: true,
  displayName: true,
  points: true,
  watchSeconds: true,
} as const;

export async function getViewer(guildId: string, userId: string): Promise<ViewerRow | null> {
  return prisma.twitchViewer.findUnique({
    where: { guildId_userId: { guildId, userId } },
    select: SELECT,
  });
}

/** The most recently seen viewer with this login (logins can be reused). */
export async function findViewerByLogin(guildId: string, login: string): Promise<ViewerRow | null> {
  return prisma.twitchViewer.findFirst({
    where: { guildId, login: login.toLowerCase() },
    orderBy: { lastSeen: 'desc' },
    select: SELECT,
  });
}

export async function balanceOf(guildId: string, userId: string): Promise<number> {
  return (await getViewer(guildId, userId))?.points ?? 0;
}

/** Add (or with a negative delta, take) points; returns the new balance. */
export async function grantPoints(
  guildId: string,
  viewer: ViewerRef,
  delta: number,
  tx: Prisma.TransactionClient = prisma,
): Promise<number> {
  const amount = Math.trunc(delta);
  const rows = await tx.$queryRaw<{ points: number }[]>`
    INSERT INTO "TwitchViewer" ("guildId", "userId", "login", "displayName", "points", "lastSeen", "updatedAt")
    VALUES (${guildId}, ${viewer.id}, ${viewer.login.toLowerCase()}, ${viewer.name},
            GREATEST(0, LEAST(${amount}::bigint, ${TWITCH_POINTS_MAX}::bigint))::int, NOW(), NOW())
    ON CONFLICT ("guildId", "userId") DO UPDATE SET
      "points" = GREATEST(0, LEAST("TwitchViewer"."points"::bigint + ${amount}::bigint, ${TWITCH_POINTS_MAX}::bigint))::int,
      "login" = EXCLUDED."login",
      "displayName" = EXCLUDED."displayName",
      "updatedAt" = NOW()
    RETURNING "points"`;
  return rows[0]?.points ?? 0;
}

/** Set a balance outright; returns it. */
export async function setPoints(
  guildId: string,
  viewer: ViewerRef,
  value: number,
): Promise<number> {
  const points = Math.max(0, Math.min(Math.trunc(value), TWITCH_POINTS_MAX));
  const row = await prisma.twitchViewer.upsert({
    where: { guildId_userId: { guildId, userId: viewer.id } },
    create: {
      guildId,
      userId: viewer.id,
      login: viewer.login.toLowerCase(),
      displayName: viewer.name,
      points,
    },
    update: { points, login: viewer.login.toLowerCase(), displayName: viewer.name },
    select: { points: true },
  });
  return row.points;
}

/** Take `amount` if the viewer has it. Returns the new balance, or null when short. */
export async function spendPoints(
  guildId: string,
  userId: string,
  amount: number,
  tx: Prisma.TransactionClient = prisma,
): Promise<number | null> {
  if (amount <= 0) return balanceOf(guildId, userId);
  const rows = await tx.$queryRaw<{ points: number }[]>`
    UPDATE "TwitchViewer" SET "points" = "points" - ${amount}, "updatedAt" = NOW()
    WHERE "guildId" = ${guildId} AND "userId" = ${userId} AND "points" >= ${amount}
    RETURNING "points"`;
  return rows[0]?.points ?? null;
}

/** Take `amount` from both, or from neither. */
export async function spendBoth(
  guildId: string,
  a: string,
  b: string,
  amount: number,
): Promise<boolean> {
  try {
    await prisma.$transaction(async (tx) => {
      if ((await spendPoints(guildId, a, amount, tx)) === null) throw new Error('short');
      if ((await spendPoints(guildId, b, amount, tx)) === null) throw new Error('short');
    });
    return true;
  } catch {
    return false;
  }
}

export interface Award {
  id: string;
  login: string;
  name: string;
  points: number;
  watchSeconds: number;
}

/** Credit many viewers at once (interval earnings, !points addall). */
export async function awardMany(guildId: string, list: readonly Award[]): Promise<number> {
  // One row per viewer: Postgres refuses to upsert the same key twice in one INSERT.
  const merged = new Map<string, Award>();
  for (const award of list) {
    const prev = merged.get(award.id);
    merged.set(
      award.id,
      prev
        ? {
            ...award,
            points: prev.points + award.points,
            watchSeconds: Math.max(prev.watchSeconds, award.watchSeconds),
          }
        : award,
    );
  }
  const awards = [...merged.values()];
  let written = 0;
  for (let i = 0; i < awards.length; i += 500) {
    const chunk = awards.slice(i, i + 500);
    const values = chunk.map(
      (a) =>
        Prisma.sql`(${guildId}, ${a.id}, ${a.login.toLowerCase()}, ${a.name},
          ${Math.max(0, Math.min(Math.trunc(a.points), TWITCH_POINTS_MAX))},
          ${Math.max(0, Math.trunc(a.watchSeconds))}, NOW(), NOW())`,
    );
    written += await prisma.$executeRaw`
      INSERT INTO "TwitchViewer" ("guildId", "userId", "login", "displayName", "points", "watchSeconds", "lastSeen", "updatedAt")
      VALUES ${Prisma.join(values)}
      ON CONFLICT ("guildId", "userId") DO UPDATE SET
        "points" = LEAST("TwitchViewer"."points"::bigint + EXCLUDED."points", ${TWITCH_POINTS_MAX}::bigint)::int,
        "watchSeconds" = LEAST("TwitchViewer"."watchSeconds"::bigint + EXCLUDED."watchSeconds", 2147483647)::int,
        "login" = EXCLUDED."login",
        "displayName" = EXCLUDED."displayName",
        "lastSeen" = NOW(),
        "updatedAt" = NOW()`;
  }
  return written;
}

/** 1-based place by points (ties share the better place), skipping `exclude` logins. */
export async function pointsRank(
  guildId: string,
  points: number,
  exclude: readonly string[] = [],
): Promise<number> {
  const where = {
    guildId,
    points: { gt: points },
    ...(exclude.length ? { login: { notIn: [...exclude] } } : {}),
  };
  return (await prisma.twitchViewer.count({ where })) + 1;
}

export async function topViewers(
  guildId: string,
  by: 'points' | 'watch',
  take: number,
  exclude: readonly string[] = [],
): Promise<ViewerRow[]> {
  return prisma.twitchViewer.findMany({
    where: {
      guildId,
      ...(by === 'points' ? { points: { gt: 0 } } : { watchSeconds: { gt: 0 } }),
      ...(exclude.length ? { login: { notIn: [...exclude] } } : {}),
    },
    orderBy: by === 'points' ? { points: 'desc' } : { watchSeconds: 'desc' },
    take,
    select: SELECT,
  });
}
