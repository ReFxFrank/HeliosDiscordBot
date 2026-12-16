import type { Prisma, PrismaClient } from '@prisma/client';
// Circular with ./index, which is fine: `prisma` is only read when a function
// is called (as a parameter default), long after both modules have loaded.
import { prisma } from './index';

/**
 * The viewer rewards site's per-server session epoch. A viewer's sign-in
 * cookie is not tied to one server, so "sign every viewer out" on one
 * server's dashboard can't delete cookies: it records a time instead, and a
 * session issued before it no longer works on that server's site (it still
 * works on other servers' sites).
 */

type Db = PrismaClient | Prisma.TransactionClient;

/** When this server last signed every viewer out (epoch ms), or null when it never did. */
export async function viewerSessionsSince(guildId: string, db: Db = prisma): Promise<number | null> {
  const row = await db.twitchViewerSessionEpoch.findUnique({
    where: { guildId },
    select: { since: true },
  });
  return row ? row.since.getTime() : null;
}

/** Sign every viewer out of this server's site from now on. Returns the new epoch (ms). */
export async function signOutAllViewers(
  guildId: string,
  by: string,
  db: Db = prisma,
  now = new Date(),
): Promise<number> {
  const row = await db.twitchViewerSessionEpoch.upsert({
    where: { guildId },
    create: { guildId, since: now, updatedBy: by },
    update: { since: now, updatedBy: by },
    select: { since: true },
  });
  return row.since.getTime();
}
