import type { PrismaClient } from '@refx/database';
import { writeAuditLog } from './audit';
import {
  cancellable,
  cleanByName,
  isAdminAction,
  isFresh,
  mcRequestSchema,
  type McAction,
  type McActionResult,
  type McArgs,
  type McRefusal,
  type McRequest,
  type McSnapshot,
  type McStatus,
} from './minecraft-control';
import { addCommand, findPress, type AddResult } from './minecraft-control-queue';
import { McStateError, inTime, readMcState, type McStore } from './minecraft-control-state';

/**
 * One press on the Minecraft server page, once the person is known to manage
 * the server: their values, whether they may, whether the game server is
 * there to do it, and then the queue. Every rule is checked here whatever the
 * page showed.
 */

export interface McPresser {
  userId: string;
  name: string | null | undefined;
  /** An owner, or in MC_ADMIN_IDS. */
  admin: boolean;
}

export interface McRunDeps {
  db: PrismaClient;
  store: McStore;
  guildId: string;
  now: () => number;
}

type Refusal = { ok: false; reason: McRefusal; message: string };
const refuse = (reason: McRefusal, message: string): Refusal => ({ ok: false, reason, message });

const REFUSALS_LOGGED = 10;
const REFUSALS_MS = 10 * 60_000;
/** The person waits for their answer, not for the audit log. */
const AUDIT_TIMEOUT_MS = 3_000;

/** The history and the audit log are for people: a failed write must not undo what was queued. */
async function audit(action: string, write: () => Promise<unknown>): Promise<void> {
  try {
    await inTime(write(), AUDIT_TIMEOUT_MS, () => new Error('the database took too long'));
  } catch (error) {
    console.error('[minecraft] audit log not written', {
      action,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

/**
 * At most 10 per person per 10 minutes, or one person could fill the table.
 * Counted under a lock of their own, so many at once can't all find room.
 */
function auditRefusal(
  deps: McRunDeps,
  who: McPresser,
  request: McRequest,
  refusal: Refusal,
): Promise<void> {
  const { guildId } = deps;
  const { userId } = who;
  const { action: name, id, ...values } = request;
  const action = `minecraft.${name}.refused`;
  const key = `minecraft-refusals:${userId}`;
  return audit(action, () =>
    deps.db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
      const recent = await tx.dashboardAuditLog.count({
        where: {
          guildId,
          userId,
          action: { startsWith: 'minecraft.', endsWith: '.refused' },
          createdAt: { gt: new Date(deps.now() - REFUSALS_MS) },
        },
      });
      if (recent >= REFUSALS_LOGGED) return;
      const after = { ...values, commandId: id, reason: refusal.reason };
      await writeAuditLog({ guildId, userId, action, after }, tx);
    }),
  );
}

/** What the snapshot has to say about this action, or null when nothing is in the way. */
function objection(request: McRequest, snapshot: McSnapshot): Refusal | null {
  const { server } = snapshot;
  switch (request.action) {
    case 'restart':
    case 'stop':
      if (request.stateSince !== server.stateSince) {
        return refuse('changed', 'The server has changed since you opened this. Look again first.');
      }
      if (server.state === 'stopped') return refuse('not_now', 'The server is already off.');
      return null;
    case 'start':
      return server.state === 'stopped'
        ? null
        : refuse('not_now', 'The server isn’t off, so there is nothing to start.');
    case 'cancel':
      return cancellable(snapshot) === request.commandId
        ? null
        : refuse('not_now', 'It’s too late to cancel that.');
    case 'event_start':
      return request.event === 'random' ||
        snapshot.events?.list.some((event) => event.id === request.event)
        ? null
        : refuse('not_now', 'That event isn’t there any more.');
    case 'console':
      // The lines go on while it's off or on its way, but nobody is there to answer.
      return ['stopped', 'stopping', 'starting'].includes(server.state)
        ? refuse('not_now', 'The server is not running.')
        : null;
    default:
      return null;
  }
}

const NOT_ADMIN = 'Only the owner and the people they chose can do that.';

async function decide(
  request: McRequest,
  who: McPresser,
  deps: McRunDeps,
): Promise<{ added: AddResult; playerName?: string }> {
  const { action, id, ...rest } = request;
  const values: McArgs = rest;
  if (isAdminAction(action) && !who.admin) return { added: refuse('forbidden', NOT_ADMIN) };

  // A retry of a press that got through is answered as such, also when it has
  // done its work since (the kicked player is gone, the server restarted).
  const again = await findPress(deps.db, {
    id,
    guildId: deps.guildId,
    userId: who.userId,
    action,
    values,
  });
  if (again) return { added: again };

  let snapshot: McSnapshot | null;
  try {
    ({ snapshot } = await readMcState(deps.store));
  } catch (error) {
    if (!(error instanceof McStateError)) throw error;
    return { added: refuse('offline', 'The status can’t be read right now, so nothing was sent.') };
  }
  if (!isFresh(snapshot, deps.now())) {
    return { added: refuse('offline', 'There’s no connection to the game server right now.') };
  }
  if (!snapshot.capabilities.includes(action)) {
    return { added: refuse('unsupported', 'The game server can’t do that yet.') };
  }
  const no = objection(request, snapshot);
  if (no) return { added: no };

  let playerName: string | undefined;
  if ('uuid' in request) {
    playerName = snapshot.server.players.find((player) => player.uuid === request.uuid)?.name;
    if (!playerName) return { added: refuse('player_gone', 'That player isn’t online any more.') };
  }

  const added = await addCommand(
    deps.db,
    {
      id,
      guildId: deps.guildId,
      userId: who.userId,
      userName: cleanByName(who.name),
      admin: who.admin,
      action: action satisfies McAction,
      values,
      playerName,
      agentBusy: snapshot.job !== null,
    },
    deps.now,
  );
  return { added, playerName };
}

/** `input` is whatever the browser sent. */
export async function runMcAction(
  input: unknown,
  who: McPresser,
  deps: McRunDeps,
): Promise<McActionResult> {
  const parsed = mcRequestSchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues.find((entry) => entry.code === 'custom' || entry.path.length);
    // Our own words only: zod's defaults mean nothing to a person.
    const ours = ['text', 'reason', 'name', 'uuid', 'command'].includes(String(issue?.path[0]));
    return refuse('invalid', (ours && issue?.message) || 'Something in that isn’t right.');
  }
  const request = parsed.data;
  const { added, playerName } = await decide(request, who, deps);
  if (!added.ok) {
    await auditRefusal(deps, who, request, added);
    return added;
  }
  if (added.created) {
    const { action: name, id, ...values } = request;
    const action = `minecraft.${name}`;
    const after = { ...values, ...(playerName ? { name: playerName } : {}), commandId: id };
    await audit(action, () =>
      writeAuditLog({ guildId: deps.guildId, userId: who.userId, action, after }),
    );
  }
  return { ok: true, id: added.row.id, status: added.row.status as McStatus };
}
