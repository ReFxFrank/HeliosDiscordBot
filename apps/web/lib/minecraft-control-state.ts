import { MC_SNAPSHOT_KEY } from '@refx/shared';
import type { McLink, McSnapshot } from './minecraft-control';
import { isFresh, MC_FRESH_MS } from './minecraft-control';

/**
 * What the game server's agent last said, in Redis: the last good snapshot
 * with its arrival time, when it last called at all, how far each of its runs
 * has counted, and whether somebody has the page open.
 *
 * The web app's Redis client waits forever while Redis is down, so every call
 * here gives up after 1.5 seconds and throws McStateError.
 */

const LAST_SEEN_KEY = 'mc:lastSeen';
const WATCHING_KEY = 'mc:watching';
const seqKey = (bootId: string) => `mc:seq:${bootId}`;

const SNAPSHOT_SECONDS = 24 * 60 * 60;
const WATCHING_SECONDS = 15;
export const MC_REDIS_TIMEOUT_MS = 1_500;

export interface McStore {
  mget(...keys: string[]): Promise<(string | null)[]>;
  set(key: string, value: string): Promise<unknown>;
  set(key: string, value: string, mode: 'EX', seconds: number): Promise<unknown>;
}

export class McStateError extends Error {
  constructor(cause?: unknown) {
    super('Redis did not answer', { cause });
    this.name = 'McStateError';
  }
}

/** Settles with `work`, or rejects with `late()` once `ms` have passed. */
export function inTime<T>(work: Promise<T>, ms: number, late: () => Error): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(late()), ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

const redis = <T>(work: Promise<T>): Promise<T> =>
  inTime(work, MC_REDIS_TIMEOUT_MS, () => new McStateError()).catch((error: unknown) => {
    throw error instanceof McStateError ? error : new McStateError(error);
  });

function readSnapshot(raw: string | null | undefined): McSnapshot | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as McSnapshot;
    // Only this app writes it, after checking every field. One from before there were events has none.
    return typeof value?.at === 'number' && value.server
      ? { ...value, events: value.events ?? null }
      : null;
  } catch {
    return null;
  }
}

const readNumber = (raw: string | null | undefined): number | null => {
  const value = raw ? Number(raw) : Number.NaN;
  return Number.isFinite(value) ? value : null;
};

export interface McState {
  snapshot: McSnapshot | null;
  lastSeenAt: number | null;
}

export async function readMcState(store: McStore): Promise<McState> {
  const [snapshot, seen] = await redis(store.mget(MC_SNAPSHOT_KEY, LAST_SEEN_KEY));
  return { snapshot: readSnapshot(snapshot), lastSeenAt: readNumber(seen) };
}

/** Somebody is looking: the agent is asked to call every 2 seconds instead of 10. */
export async function markWatching(store: McStore): Promise<void> {
  await redis(store.set(WATCHING_KEY, '1', 'EX', WATCHING_SECONDS));
}

/** What a sync needs to know first. */
export async function readForSync(
  store: McStore,
  bootId: string,
): Promise<{ lastSeq: number | null; watching: boolean }> {
  const [seq, watching] = await redis(store.mget(seqKey(bootId), WATCHING_KEY));
  return { lastSeq: readNumber(seq), watching: Boolean(watching) };
}

/** Records a sync. Without a `snapshot` the old one stays, with its old arrival time. */
export async function saveSync(
  store: McStore,
  sync: { at: number; bootId: string; seq: number | null; snapshot: McSnapshot | null },
): Promise<void> {
  const writes: Promise<unknown>[] = [store.set(LAST_SEEN_KEY, String(sync.at))];
  if (sync.seq !== null) {
    writes.push(store.set(seqKey(sync.bootId), String(sync.seq), 'EX', SNAPSHOT_SECONDS));
  }
  if (sync.snapshot) {
    writes.push(store.set(MC_SNAPSHOT_KEY, JSON.stringify(sync.snapshot), 'EX', SNAPSHOT_SECONDS));
  }
  await redis(Promise.all(writes));
}

export function linkOf(state: McState, now: number): McLink {
  if (state.lastSeenAt === null) return 'never';
  if (now - state.lastSeenAt > MC_FRESH_MS) return 'offline';
  return isFresh(state.snapshot, now) ? 'live' : 'garbled';
}
