import { Prisma, prisma, type CaseType, type ModerationCase } from '@refx/database';

/**
 * Idempotent, race-tolerant guild ensure. Under concurrent first-touch of a new
 * guild, Prisma's `upsert` (with an empty update) can fall back to a
 * select-then-insert and lose the PK race; we swallow the resulting P2002 since
 * it means a concurrent call already created the row.
 */
async function ensureGuild(guildId: string): Promise<void> {
  try {
    await prisma.guild.upsert({ where: { id: guildId }, update: {}, create: { id: guildId } });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') return;
    throw err;
  }
}

/** Cases that say whether someone is banned. The newest of these is the truth. */
const BAN_STATE_TYPES: CaseType[] = ['BAN', 'TEMPBAN', 'SOFTBAN', 'UNBAN'];

export interface CreateCaseInput {
  guildId: string;
  type: CaseType;
  targetId: string;
  moderatorId: string;
  reason?: string | null;
  durationSeconds?: number | null;
  expiresAt?: Date | null;
}

/** Number and store a case. Runs inside the caller's transaction. */
async function insertCase(
  tx: Prisma.TransactionClient,
  input: CreateCaseInput,
): Promise<ModerationCase> {
  // Atomic per-guild allocation: the row-level lock on this UPDATE serializes
  // concurrent allocations, so each call gets a distinct caseNumber.
  const { caseCounter } = await tx.guild.update({
    where: { id: input.guildId },
    data: { caseCounter: { increment: 1 } },
    select: { caseCounter: true },
  });
  if (BAN_STATE_TYPES.includes(input.type)) {
    await tx.moderationCase.updateMany({
      where: {
        guildId: input.guildId,
        targetId: input.targetId,
        type: 'TEMPBAN',
        active: true,
      },
      data: { active: false },
    });
  }
  return tx.moderationCase.create({
    data: {
      guildId: input.guildId,
      caseNumber: caseCounter,
      type: input.type,
      targetId: input.targetId,
      moderatorId: input.moderatorId,
      reason: input.reason ?? null,
      duration: input.durationSeconds ?? null,
      expiresAt: input.expiresAt ?? null,
    },
  });
}

/**
 * Create a numbered moderation case (§6). The per-guild case number is
 * allocated by atomically incrementing `Guild.caseCounter` inside a
 * transaction — the row-level lock serializes concurrent allocations, so two
 * simultaneous actions never collide (the `@@unique([guildId, caseNumber])`
 * constraint is the backstop).
 *
 * A new ban or unban also closes the target's older temp-bans, in the same
 * transaction. Doing it here covers everything that bans (/ban, warn
 * escalation, automod, raid protection, anti-nuke), so an old timer can never
 * lift a newer ban.
 */
export async function createModerationCase(input: CreateCaseInput): Promise<ModerationCase> {
  // Ensure the guild row exists before the atomic counter bump (handled outside
  // the transaction so the create-race is resolved independently).
  await ensureGuild(input.guildId);
  return prisma.$transaction((tx) => insertCase(tx, input));
}

/**
 * Close a member's temp-bans that were made before `before`: someone banned or
 * unbanned them outside the bot at that moment, so those timers no longer count.
 */
export function deactivateTempBans(
  guildId: string,
  targetId: string,
  before: Date,
): Promise<{ count: number }> {
  return prisma.moderationCase.updateMany({
    where: { guildId, targetId, type: 'TEMPBAN', active: true, createdAt: { lt: before } },
    data: { active: false },
  });
}

/** The newest ban or unban recorded for someone, or null if there is none. */
export function newestBanCase(guildId: string, targetId: string): Promise<ModerationCase | null> {
  return prisma.moderationCase.findFirst({
    where: { guildId, targetId, type: { in: BAN_STATE_TYPES } },
    orderBy: { caseNumber: 'desc' },
  });
}

/** True while this case is a temp-ban that is still waiting to be lifted. */
export function isPendingTempBan(
  row: ModerationCase | null,
): row is ModerationCase & { expiresAt: Date } {
  return row?.type === 'TEMPBAN' && row.active && row.expiresAt !== null;
}

/**
 * Every temp-ban still waiting to be lifted in these guilds. An active TEMPBAN
 * row isn't enough: rows from before new bans closed older ones can still be
 * active behind a newer ban, and must not get a timer.
 */
export async function pendingTempBans(
  guildIds: string[],
): Promise<(ModerationCase & { expiresAt: Date })[]> {
  const active = await prisma.moderationCase.findMany({
    where: { type: 'TEMPBAN', active: true, guildId: { in: guildIds } },
    distinct: ['guildId', 'targetId'],
    select: { guildId: true, targetId: true },
  });
  const pending: (ModerationCase & { expiresAt: Date })[] = [];
  for (const { guildId, targetId } of active) {
    const newest = await newestBanCase(guildId, targetId);
    if (isPendingTempBan(newest)) pending.push(newest);
  }
  return pending;
}

/**
 * Close a temp-ban that has just been lifted and record the unban. Returns false
 * (and records nothing) if it was already closed, by a newer ban or by another
 * worker finishing the same expiry.
 */
export async function recordTempBanExpired(
  tempBan: ModerationCase,
  moderatorId: string,
): Promise<boolean> {
  return prisma.$transaction(async (tx) => {
    // Same row lock as insertCase takes, so a ban being recorded right now lands
    // entirely before or entirely after this.
    await tx.$queryRaw`SELECT 1 FROM "Guild" WHERE "id" = ${tempBan.guildId} FOR UPDATE`;
    const { count } = await tx.moderationCase.updateMany({
      where: { id: tempBan.id, active: true },
      data: { active: false },
    });
    if (count === 0) return false;
    await insertCase(tx, {
      guildId: tempBan.guildId,
      type: 'UNBAN',
      targetId: tempBan.targetId,
      moderatorId,
      reason: 'Temporary ban expired',
    });
    return true;
  });
}
