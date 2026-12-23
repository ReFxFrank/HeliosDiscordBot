import { prisma, type PrismaClient } from '@refx/database';
import type { Module } from '@refx/shared';

export interface AuditEntry {
  guildId: string;
  userId: string;
  action: string;
  module?: Module;
  before?: unknown;
  after?: unknown;
}

/** Record a dashboard configuration change (§10), inside a transaction when given its client. */
export async function writeAuditLog(
  entry: AuditEntry,
  db: Pick<PrismaClient, 'dashboardAuditLog'> = prisma,
): Promise<void> {
  await db.dashboardAuditLog.create({
    data: {
      guildId: entry.guildId,
      userId: entry.userId,
      action: entry.action,
      module: entry.module ?? null,
      before: entry.before === undefined ? undefined : (entry.before as object),
      after: entry.after === undefined ? undefined : (entry.after as object),
    },
  });
}
