import type { Prisma, PrismaClient } from '@prisma/client';
// Circular with ./index, which is fine: `prisma` is only read when a function
// is called (as a parameter default), long after both modules have loaded.
import { prisma } from './index';

/**
 * Loyalty point balances (TwitchViewer rows) that both the bot and the web app
 * change: every change is one SQL statement, and a spend only succeeds when
 * the balance covers it, so two spends at once can't overdraw. The bot's
 * twitchPointsData re-exports these.
 */

type Db = PrismaClient | Prisma.TransactionClient;

/** A viewer's balance (0 when they have no row yet). */
export async function balanceOf(guildId: string, userId: string, db: Db = prisma): Promise<number> {
  const row = await db.twitchViewer.findUnique({
    where: { guildId_userId: { guildId, userId } },
    select: { points: true },
  });
  return row?.points ?? 0;
}

/** Take `amount` if the viewer has it. Returns the new balance, or null when short. */
export async function spendPoints(
  guildId: string,
  userId: string,
  amount: number,
  tx: Db = prisma,
): Promise<number | null> {
  if (amount <= 0) return balanceOf(guildId, userId);
  const rows = await tx.$queryRaw<{ points: number }[]>`
    UPDATE "TwitchViewer" SET "points" = "points" - ${amount}, "updatedAt" = NOW()
    WHERE "guildId" = ${guildId} AND "userId" = ${userId} AND "points" >= ${amount}
    RETURNING "points"`;
  return rows[0]?.points ?? null;
}

/**
 * Add (or with a negative delta, take) points, clamped to 0..`max`
 * (TWITCH_POINTS_MAX), creating the viewer's row when needed. Returns the new
 * balance.
 */
export async function grantPoints(
  guildId: string,
  viewer: { id: string; login: string; name: string },
  delta: number,
  max: number,
  tx: Db = prisma,
): Promise<number> {
  const amount = Math.trunc(delta);
  const rows = await tx.$queryRaw<{ points: number }[]>`
    INSERT INTO "TwitchViewer" ("guildId", "userId", "login", "displayName", "points", "lastSeen", "updatedAt")
    VALUES (${guildId}, ${viewer.id}, ${viewer.login.toLowerCase()}, ${viewer.name},
            GREATEST(0, LEAST(${amount}::bigint, ${max}::bigint))::int, NOW(), NOW())
    ON CONFLICT ("guildId", "userId") DO UPDATE SET
      "points" = GREATEST(0, LEAST("TwitchViewer"."points"::bigint + ${amount}::bigint, ${max}::bigint))::int,
      "login" = EXCLUDED."login",
      "displayName" = EXCLUDED."displayName",
      "updatedAt" = NOW()
    RETURNING "points"`;
  return rows[0]?.points ?? 0;
}
