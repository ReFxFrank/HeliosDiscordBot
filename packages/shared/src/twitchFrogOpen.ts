import {
  FROGS,
  FROG_COPIES_PER_SHINY,
  frogById,
  frogTotal,
  ownsFrog,
  rollFrog,
  type Frog,
  type FrogHolding,
} from './frogs';
import { twitchCanUse, type TwitchChatConfig, type TwitchPermission } from './config/twitchChat';

/**
 * The rules for changing a frog collection: opening a box, and a mod giving or
 * removing a frog. Each is ONE transaction under a lock per viewer, so when
 * any step fails nothing happened: no charge, no frog, no history row. The
 * database side is `frogStore()` in @refx/database; this file only decides.
 */

export type FrogChangeKind = 'open' | 'give' | 'remove';

export interface FrogViewer {
  /** Twitch's numeric id: collections survive a rename. */
  userId: string;
  login: string;
  displayName: string;
}

/** One line of the history, which is never edited or pruned. */
export interface FrogChangeInsert {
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
export type FrogChangeRow = Omit<FrogChangeInsert, 'at'> & { id: string; at: Date };

/** What a change needs inside its transaction. */
export interface FrogTx {
  /** Held until the transaction ends. */
  lockViewer(guildId: string, userId: string): Promise<void>;
  findChange(guildId: string, requestKey: string): Promise<FrogChangeRow | null>;
  /** Boxes only ('open' rows), so a gift never starts a wait or uses up a box. */
  usage(query: { guildId: string; userId: string; streamId: string | null }): Promise<{
    lastOpenAt: Date | null;
    /** This stream's boxes; offline, the ones since the last stream ended. */
    streamCount: number;
  }>;
  /** The new balance, or null when the viewer is short (nothing taken). */
  spendPoints(guildId: string, userId: string, amount: number): Promise<number | null>;
  balance(guildId: string, userId: string): Promise<number>;
  /** Add one copy; the fifth becomes a Shiny in the same statement. */
  addCopy(guildId: string, userId: string, frogId: number): Promise<Omit<FrogHolding, 'frogId'>>;
  /** Take one copy (breaking a Shiny when only those are left); null when they own none. */
  removeCopy(
    guildId: string,
    userId: string,
    frogId: number,
  ): Promise<Omit<FrogHolding, 'frogId'> | null>;
  ownedIds(guildId: string, userId: string): Promise<number[]>;
  createChange(row: FrogChangeInsert): Promise<{ id: string }>;
}

export interface FrogStore {
  /** Runs `fn` in one transaction: a throw rolls everything back. */
  transaction<T>(fn: (tx: FrogTx) => Promise<T>): Promise<T>;
}

/** A saved change, with everything chat and the overlay say about it. */
export interface FrogChanged {
  id: string;
  kind: FrogChangeKind;
  viewer: FrogViewer;
  frog: Frog;
  /** What they hold of it now. */
  copies: number;
  shinies: number;
  isNew: boolean;
  /** Five copies became a Shiny. */
  merged: boolean;
  /** Different frogs they own now, of how many. */
  owned: number;
  total: number;
  cost: number;
}

/** An id this build doesn't know (rolled back to an older one) still gets a name. */
const frogOrStandIn = (id: number): Frog =>
  frogById(id) ?? { id, name: `Frog ${id}`, rarity: 'common', retired: true };

function changed(row: FrogChangeRow, ownedIds: readonly number[]): FrogChanged {
  return {
    id: row.id,
    kind: row.kind,
    viewer: { userId: row.userId, login: row.login, displayName: row.displayName },
    frog: frogOrStandIn(row.frogId),
    copies: row.copiesAfter,
    shinies: row.shiniesAfter,
    isNew: row.kind !== 'remove' && row.copiesAfter === 1 && row.shiniesAfter === 0,
    merged: row.shiniesDelta > 0,
    owned: row.ownedAfter,
    total: frogTotal(ownedIds),
    cost: row.cost,
  };
}

/** Failures that aren't a refusal by a rule. */
export type FrogFailure =
  /** Nothing was saved and nothing taken, for certain. */
  | { ok: false; reason: 'failed'; error: unknown }
  /** The connection was lost while saving and the check afterwards failed too. */
  | { ok: false; reason: 'unsure'; error: unknown };

/**
 * Run a change, and if the answer to COMMIT got lost, find out what really
 * happened: take the viewer's lock again (which waits until the first try has
 * truly finished) and look the request up.
 */
async function settle<R>(
  store: FrogStore,
  who: { guildId: string; userId: string; requestKey: string },
  attempt: (tx: FrogTx) => Promise<R>,
): Promise<R | { ok: true; change: FrogChanged; balance: null } | FrogFailure> {
  let finished = false;
  try {
    return await store.transaction(async (tx) => {
      finished = false;
      await tx.lockViewer(who.guildId, who.userId);
      const result = await attempt(tx);
      finished = true;
      return result;
    });
  } catch (error) {
    // It never got as far as saving: rolled back for certain.
    if (!finished) return { ok: false, reason: 'failed', error };
    try {
      return await store.transaction(async (tx) => {
        await tx.lockViewer(who.guildId, who.userId);
        const row = await tx.findChange(who.guildId, who.requestKey);
        if (!row || row.userId !== who.userId) return { ok: false, reason: 'failed', error };
        const ids = await tx.ownedIds(who.guildId, who.userId);
        return { ok: true, change: changed(row, ids), balance: null };
      });
    } catch {
      return { ok: false, reason: 'unsure', error };
    }
  }
}

// ── Opening a box ───────────────────────────────────────────────────────────

type FrogConfig = Pick<TwitchChatConfig, 'frogBox' | 'points'>;

export interface FrogOpenRequest {
  guildId: string;
  config: FrogConfig;
  viewer: FrogViewer;
  level: TwitchPermission;
  live: boolean;
  /** Twitch's id of the live stream, for the per-stream limit; ignored offline. */
  streamId: string | null;
  /** "chat:<message id>": the same message never opens two boxes. */
  requestKey: string;
  /** crypto.randomInt. */
  random: (max: number) => number;
  /** Read after the lock; the cooldown and the row's time use the same clock. */
  now?: () => number;
}

export type FrogOpenRefusal =
  | 'disabled'
  /** On the Points page's ignored list (other bots). */
  | 'ignored'
  | 'permission'
  | 'offline'
  /** A box costs points and Points are off. */
  | 'points_off'
  /** Live with a per-stream limit, and Twitch gave no stream id yet. */
  | 'no_stream'
  /** This message was handled already: say nothing. */
  | 'repeat'
  | 'cooldown'
  | 'stream_limit'
  | 'short';

export type FrogOpenResult =
  | {
      ok: true;
      change: FrogChanged;
      /** After paying; null when free or unknown. */ balance: number | null;
    }
  | {
      ok: false;
      reason: FrogOpenRefusal;
      /** For 'cooldown'. */
      retryAfterMs?: number;
      /** For 'short': what they have. */
      balance?: number;
    }
  | FrogFailure;

/** The checks that need no database. Null when a box may be tried. */
export function checkFrogOpen(
  request: Pick<FrogOpenRequest, 'config' | 'viewer' | 'level' | 'live' | 'streamId'>,
): FrogOpenRefusal | null {
  const { frogBox, points } = request.config;
  if (!frogBox.enabled) return 'disabled';
  if (points.ignored.includes(request.viewer.login.toLowerCase())) return 'ignored';
  if (!twitchCanUse(request.level, frogBox.permission)) return 'permission';
  if (frogBox.liveOnly && !request.live) return 'offline';
  if (frogBox.cost > 0 && !points.enabled) return 'points_off';
  if (frogBox.perStream > 0 && request.live && !request.streamId) return 'no_stream';
  return null;
}

/**
 * Open one box: the checks above, then under the viewer's lock the repeat
 * check, cooldown and limit, the charge, the roll, the frog (and its merge)
 * and the history row. Never throws.
 */
export async function openFrogBox(
  store: FrogStore,
  request: FrogOpenRequest,
): Promise<FrogOpenResult> {
  const refusal = checkFrogOpen(request);
  if (refusal) return { ok: false, reason: refusal };
  const { guildId, viewer, requestKey } = request;
  const { cost, cooldown, perStream, odds } = request.config.frogBox;
  const streamId = request.live ? request.streamId : null;

  return settle<FrogOpenResult>(
    store,
    { guildId, userId: viewer.userId, requestKey },
    async (tx) => {
      if (await tx.findChange(guildId, requestKey)) return { ok: false, reason: 'repeat' };
      const now = (request.now ?? Date.now)();
      const usage = await tx.usage({ guildId, userId: viewer.userId, streamId });
      const wait = usage.lastOpenAt ? usage.lastOpenAt.getTime() + cooldown * 1_000 - now : 0;
      if (cooldown > 0 && wait > 0) return { ok: false, reason: 'cooldown', retryAfterMs: wait };
      if (perStream > 0 && usage.streamCount >= perStream) {
        return { ok: false, reason: 'stream_limit' };
      }
      // spendPoints ignores its transaction for an amount of 0, so a free box never calls it.
      let balance: number | null = null;
      if (cost > 0) {
        balance = await tx.spendPoints(guildId, viewer.userId, cost);
        if (balance === null) {
          return {
            ok: false,
            reason: 'short',
            balance: await tx.balance(guildId, viewer.userId),
          };
        }
      }
      const frog = rollFrog(odds, request.random);
      const change = await add(tx, {
        guildId,
        viewer,
        frogId: frog.id,
        kind: 'open',
        cost,
        streamId,
        by: null,
        requestKey,
        source: 'chat',
        at: new Date(now),
      });
      return { ok: true, change, balance };
    },
  );
}

interface AddInput {
  guildId: string;
  viewer: FrogViewer;
  frogId: number;
  kind: 'open' | 'give';
  cost: number;
  streamId: string | null;
  by: string | null;
  requestKey: string;
  source: string;
  at: Date;
}

/** Add one copy and write its history row (inside the viewer's lock). */
async function add(tx: FrogTx, input: AddInput): Promise<FrogChanged> {
  const { viewer, ...rest } = input;
  const held = await tx.addCopy(input.guildId, viewer.userId, input.frogId);
  // 0 copies after an add: it was the fifth.
  const merged = held.copies === 0;
  return record(tx, viewer, {
    ...rest,
    copiesDelta: merged ? 1 - FROG_COPIES_PER_SHINY : 1,
    shiniesDelta: merged ? 1 : 0,
    held,
  });
}

async function record(
  tx: FrogTx,
  viewer: FrogViewer,
  input: Omit<AddInput, 'viewer' | 'kind'> & {
    kind: FrogChangeKind;
    copiesDelta: number;
    shiniesDelta: number;
    held: Omit<FrogHolding, 'frogId'>;
  },
): Promise<FrogChanged> {
  const { held, ...rest } = input;
  const ids = await tx.ownedIds(input.guildId, viewer.userId);
  const row: FrogChangeInsert = {
    ...rest,
    userId: viewer.userId,
    login: viewer.login.toLowerCase(),
    displayName: viewer.displayName,
    copiesAfter: held.copies,
    shiniesAfter: held.shinies,
    ownedAfter: ids.length,
  };
  const { id } = await tx.createChange(row);
  return changed({ ...row, id }, ids);
}

// ── Give and remove ─────────────────────────────────────────────────────────

export interface FrogEditRequest {
  guildId: string;
  kind: 'give' | 'remove';
  viewer: FrogViewer;
  frogId: number;
  /** "twitch:<user id>:<login>" or "dashboard:<discord id>". */
  by: string;
  /** "chat:<message id>" or "dash:<random id>": a second click changes nothing. */
  requestKey: string;
  now?: () => number;
}

export type FrogEditResult =
  | {
      ok: true;
      change: FrogChanged;
      /** This request was already done: nothing changed now. */ repeat: boolean;
    }
  | {
      ok: false;
      reason:
        | 'unknown_frog'
        /** Nothing to remove. */
        | 'not_owned'
        /** The same key was used for something else. */
        | 'key_used';
    }
  | FrogFailure;

/** A mod gives or removes one copy. No price, cooldown or limit. Never throws. */
export async function editFrogs(
  store: FrogStore,
  request: FrogEditRequest,
): Promise<FrogEditResult> {
  const { guildId, viewer, frogId, kind, requestKey } = request;
  if (!FROGS.some((frog) => frog.id === frogId)) return { ok: false, reason: 'unknown_frog' };
  const result = await settle<FrogEditResult>(
    store,
    { guildId, userId: viewer.userId, requestKey },
    async (tx) => {
      const before = await tx.findChange(guildId, requestKey);
      if (before) {
        const same =
          before.userId === viewer.userId && before.frogId === frogId && before.kind === kind;
        if (!same) return { ok: false, reason: 'key_used' };
        return {
          ok: true,
          change: changed(before, await tx.ownedIds(guildId, viewer.userId)),
          repeat: true,
        };
      }
      const at = new Date((request.now ?? Date.now)());
      const base = {
        guildId,
        frogId,
        cost: 0,
        streamId: null,
        by: request.by,
        requestKey,
        source: request.by.startsWith('dashboard:') ? 'dashboard' : 'chat',
        at,
      };
      if (kind === 'give') {
        const change = await add(tx, { ...base, kind, viewer });
        return { ok: true, change, repeat: false };
      }
      const held = await tx.removeCopy(guildId, viewer.userId, frogId);
      if (!held) return { ok: false, reason: 'not_owned' };
      // 4 copies after a remove means a Shiny was broken back up (it can't be
      // a plain remove: that leaves 3 at most).
      const broke = held.copies === FROG_COPIES_PER_SHINY - 1;
      const change = await record(tx, viewer, {
        ...base,
        kind,
        copiesDelta: broke ? FROG_COPIES_PER_SHINY - 1 : -1,
        shiniesDelta: broke ? -1 : 0,
        held,
      });
      return { ok: true, change, repeat: false };
    },
  );
  return 'repeat' in result || !result.ok ? result : { ...result, repeat: false };
}

// ── A viewer's collection ───────────────────────────────────────────────────

export interface FrogCollection {
  /** Every frog this viewer's card shows, in id order: the catalogue, minus retired ones they don't own. */
  frogs: (Frog & Omit<FrogHolding, 'frogId'>)[];
  owned: number;
  total: number;
  shinies: number;
}

/** A viewer's holdings laid over the catalogue. */
export function frogCollection(holdings: readonly FrogHolding[]): FrogCollection {
  const held = new Map(holdings.map((holding) => [holding.frogId, holding]));
  const frogs = FROGS.map((frog) => ({
    ...frog,
    copies: held.get(frog.id)?.copies ?? 0,
    shinies: held.get(frog.id)?.shinies ?? 0,
  })).filter((frog) => !frog.retired || ownsFrog(frog));
  return {
    frogs,
    owned: frogs.filter(ownsFrog).length,
    total: frogs.length,
    shinies: frogs.reduce((sum, frog) => sum + frog.shinies, 0),
  };
}
