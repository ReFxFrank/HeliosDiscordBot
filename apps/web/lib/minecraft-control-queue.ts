import type { MinecraftCommand, Prisma, PrismaClient } from '@refx/database';
import {
  MC_ACCEPT_MS,
  MC_HISTORY,
  MC_KEEP_MS,
  MC_LONG_ACTIONS,
  MC_OPEN_STATUSES,
  MC_PROVISIONAL_STATUSES,
  MC_SILENT_MS,
  isLongAction,
  type McAction,
  type McArgs,
  type McHistoryItem,
  type McRefusal,
  type McStatus,
} from './minecraft-control';

/**
 * The commands on their way to the game server (table MinecraftCommand).
 *
 * Every change of status is an update that names the statuses it may replace,
 * so a late or repeated word from the agent can never undo a final one. There
 * is no scheduler: whoever reads or writes the queue applies the timeouts
 * first. Adding a command and handling a sync each hold one Postgres lock, so
 * two people pressing at once can't both get through.
 */

type Db = PrismaClient | Prisma.TransactionClient;

const MINUTE = 60_000;
export const MC_PER_PERSON = { limit: 20, ms: 10 * MINUTE };
/** Console commands are counted by themselves. */
export const MC_CONSOLE_PER_PERSON = { limit: 60, ms: 10 * MINUTE };
export const MC_POWER = { limit: 3, ms: 30 * MINUTE };
export const MC_BACKUP_MS = { manager: 60 * MINUTE, admin: 10 * MINUTE };

/** What the agent may still change: everything but done, failed and refused. */
const CHANGEABLE: McStatus[] = [...MC_OPEN_STATUSES, ...MC_PROVISIONAL_STATUSES];

/** Runs `fn` while holding the queue's lock (released when the transaction ends). */
export function withQueueLock<T>(
  db: PrismaClient,
  guildId: string,
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  const key = `minecraft-commands:${guildId}`;
  return db.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
      return fn(tx);
    },
    { maxWait: 5_000, timeout: 10_000 },
  );
}

/** Commands whose time is up, by our clock. */
export async function applyTimeouts(db: Db, guildId: string, now: number): Promise<void> {
  const finishedAt = new Date(now);
  const acceptBy = new Date(now - MC_ACCEPT_MS);
  // Never delivered, so it did not happen.
  await db.minecraftCommand.updateMany({
    where: { guildId, status: 'queued', createdAt: { lt: acceptBy } },
    data: { status: 'expired', finishedAt },
  });
  // Delivered, and then nothing.
  await db.minecraftCommand.updateMany({
    where: { guildId, status: 'sent', sentAt: { lt: acceptBy } },
    data: { status: 'unknown', finishedAt },
  });
  await db.minecraftCommand.updateMany({
    where: { guildId, status: 'running', lastNewsAt: { lt: new Date(now - MC_SILENT_MS) } },
    data: { status: 'unknown', finishedAt },
  });
}

export interface AgentResult {
  id: string;
  status: 'running' | 'done' | 'failed' | 'refused' | 'unknown';
  message: string | null;
}

/** Saves what the agent said, oldest first. An unknown id or a final row changes nothing. */
export async function saveResults(
  db: Db,
  guildId: string,
  results: readonly AgentResult[],
  now: number,
): Promise<void> {
  for (const { id, status, message } of results) {
    await db.minecraftCommand.updateMany({
      where: { id: id.toLowerCase(), guildId, status: { in: CHANGEABLE } },
      data: {
        status,
        message,
        lastNewsAt: new Date(now),
        finishedAt: status === 'running' ? null : new Date(now),
      },
    });
  }
}

/** The agent is still busy with this one. */
export async function noteJob(db: Db, guildId: string, id: string, now: number): Promise<void> {
  await db.minecraftCommand.updateMany({
    where: { id, guildId, status: { in: [...MC_OPEN_STATUSES] } },
    data: { lastNewsAt: new Date(now) },
  });
}

/**
 * The commands to hand the agent now, oldest first, saved as `sent`. One that
 * was sent before is sent again while its time isn't up: the agent runs each
 * id once.
 */
export async function takeCommands(
  db: Db,
  guildId: string,
  now: number,
): Promise<MinecraftCommand[]> {
  const waiting = await db.minecraftCommand.findMany({
    where: {
      guildId,
      status: { in: ['queued', 'sent'] },
      createdAt: { gt: new Date(now - MC_ACCEPT_MS) },
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: 20,
    select: { id: true },
  });
  if (waiting.length === 0) return [];
  const ids = waiting.map((row) => row.id);
  await db.minecraftCommand.updateMany({
    where: { id: { in: ids }, status: 'queued' },
    data: { status: 'sent', sentAt: new Date(now) },
  });
  // Read back: a page read may have timed one out in between.
  return db.minecraftCommand.findMany({
    where: { id: { in: ids }, status: 'sent' },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
}

export async function hasOpenCommand(db: Db, guildId: string): Promise<boolean> {
  const row = await db.minecraftCommand.findFirst({
    where: { guildId, status: { in: [...MC_OPEN_STATUSES] } },
    select: { id: true },
  });
  return row !== null;
}

// ── Adding one ──────────────────────────────────────────────────────────────

export interface NewCommand {
  id: string;
  guildId: string;
  userId: string;
  userName: string;
  /** Owner or in MC_ADMIN_IDS: may back up more often. */
  admin: boolean;
  action: McAction;
  /** Exactly what the browser sent. */
  values: McArgs;
  /** The player's name for `values.uuid`, from the snapshot. */
  playerName?: string;
  /** The agent is busy with a long action, as far as a fresh snapshot knows. */
  agentBusy: boolean;
}

export type AddResult =
  | { ok: true; created: boolean; row: MinecraftCommand }
  | { ok: false; reason: McRefusal; message: string };

/** Whether a stored command is this same press (the player's name is ours, not the browser's). */
function isSamePress(
  row: MinecraftCommand,
  ask: Pick<NewCommand, 'guildId' | 'userId' | 'action' | 'values'>,
): boolean {
  if (row.guildId !== ask.guildId || row.userId !== ask.userId || row.action !== ask.action) {
    return false;
  }
  const stored = { ...(row.args as McArgs) };
  if ('uuid' in stored) delete stored.name;
  const keys = Object.keys(ask.values);
  return (
    keys.length === Object.keys(stored).length &&
    keys.every((key) => stored[key] === ask.values[key])
  );
}

/** The same press again (a retry), found by its id; `null` when the id is new. */
export async function findPress(
  db: Db,
  ask: Pick<NewCommand, 'id' | 'guildId' | 'userId' | 'action' | 'values'>,
): Promise<AddResult | null> {
  const row = await db.minecraftCommand.findUnique({ where: { id: ask.id } });
  if (!row) return null;
  if (isSamePress(row, ask)) return { ok: true, created: false, row };
  return {
    ok: false,
    reason: 'id_used',
    message: 'That was already sent with something else in it. Close this and start again.',
  };
}

const minutes = (ms: number) => {
  const count = Math.max(1, Math.ceil(ms / MINUTE));
  return `${count} ${count === 1 ? 'minute' : 'minutes'}`;
};

/** Counted from the rows themselves, so they hold when Redis doesn't answer. */
async function overLimit(db: Db, ask: NewCommand, now: number): Promise<string | null> {
  // Never blocked, or the server could be stuck switched off.
  if (ask.action === 'start' || ask.action === 'cancel') return null;
  const { guildId } = ask;

  const typed = ask.action === 'console';
  const most = typed ? MC_CONSOLE_PER_PERSON : MC_PER_PERSON;
  const mine = await db.minecraftCommand.count({
    where: {
      guildId,
      userId: ask.userId,
      action: typed ? 'console' : { not: 'console' },
      createdAt: { gt: new Date(now - most.ms) },
    },
  });
  if (mine >= most.limit) {
    return `That’s ${most.limit} ${typed ? 'commands' : 'actions'} in 10 minutes. Wait a little.`;
  }

  if (ask.action === 'restart' || ask.action === 'stop') {
    const power = await db.minecraftCommand.count({
      where: {
        guildId,
        action: { in: ['restart', 'stop'] },
        status: { notIn: ['refused', 'expired'] },
        createdAt: { gt: new Date(now - MC_POWER.ms) },
      },
    });
    if (power >= MC_POWER.limit) {
      return `The server was already restarted or stopped ${MC_POWER.limit} times in 30 minutes. Wait a little.`;
    }
  }

  if (ask.action === 'backup') {
    const every = ask.admin ? MC_BACKUP_MS.admin : MC_BACKUP_MS.manager;
    const last = await db.minecraftCommand.findFirst({
      where: {
        guildId,
        action: 'backup',
        status: { notIn: ['refused', 'expired'] },
        createdAt: { gt: new Date(now - every) },
      },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    });
    if (last) {
      const wait = last.createdAt.getTime() + every - now;
      return `A backup was asked for a short while ago. You can ask again in ${minutes(wait)}.`;
    }
  }
  return null;
}

export const MC_BUSY_TEXT =
  'The server is busy with a backup, restart, stop or start. Wait until that’s done.';

/** Puts a command in the queue, unless a limit or a long action in progress is in the way. */
export function addCommand(
  db: PrismaClient,
  ask: NewCommand,
  clock: () => number = Date.now,
): Promise<AddResult> {
  return withQueueLock(db, ask.guildId, async (tx): Promise<AddResult> => {
    // Read once the lock is ours: waiting for it may have taken a while.
    const now = clock();
    await applyTimeouts(tx, ask.guildId, now);
    await tx.minecraftCommand.deleteMany({
      where: { guildId: ask.guildId, createdAt: { lt: new Date(now - MC_KEEP_MS) } },
    });

    const again = await findPress(tx, ask);
    if (again) return again;

    const limit = await overLimit(tx, ask, now);
    if (limit) return { ok: false, reason: 'limit', message: limit };

    if (isLongAction(ask.action)) {
      const open = await tx.minecraftCommand.findFirst({
        where: {
          guildId: ask.guildId,
          action: { in: [...MC_LONG_ACTIONS] },
          status: { in: [...MC_OPEN_STATUSES] },
        },
        select: { id: true },
      });
      if (open || ask.agentBusy) return { ok: false, reason: 'busy', message: MC_BUSY_TEXT };
    }

    const args: McArgs = ask.playerName
      ? { ...ask.values, name: ask.playerName }
      : { ...ask.values };
    const row = await tx.minecraftCommand.create({
      data: {
        id: ask.id,
        guildId: ask.guildId,
        userId: ask.userId,
        userName: ask.userName,
        action: ask.action,
        args,
        createdAt: new Date(now),
      },
    });
    return { ok: true, created: true, row };
  });
}

/**
 * The last actions, newest first, with the timeouts applied. Console commands
 * are left out here, in the query, for everybody: managers read this list, and
 * may never see a command or its answer.
 */
export async function readHistory(db: Db, guildId: string, now: number): Promise<McHistoryItem[]> {
  await applyTimeouts(db, guildId, now);
  const rows = await db.minecraftCommand.findMany({
    where: { guildId, action: { not: 'console' } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: MC_HISTORY,
  });
  return rows.map((row) => ({
    id: row.id,
    action: row.action as McAction,
    args: row.args as McArgs,
    by: row.userName,
    status: row.status as McStatus,
    message: row.message,
    at: row.createdAt.getTime(),
  }));
}
