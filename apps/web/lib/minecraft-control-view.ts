import type { PrismaClient } from '@refx/database';
import type { McHistoryItem, McView } from './minecraft-control';
import { readHistory } from './minecraft-control-queue';
import {
  inTime,
  linkOf,
  markWatching,
  readMcState,
  type McState,
  type McStore,
} from './minecraft-control-state';
import { getMinecraftView } from './minecraft-stats';

/**
 * What the Minecraft server page shows right now. Never throws, and never
 * makes anything up: a part that can't be read is missing, and `link` says why.
 */

const HISTORY_TIMEOUT_MS = 5_000;
const PUBLIC_STATUS_TIMEOUT_MS = 1_500;

/** The public status page's last word, from its own cache (so it can be minutes old). */
async function publicStatus(): Promise<McView['publicStatus']> {
  try {
    const view = await inTime(
      getMinecraftView(),
      PUBLIC_STATUS_TIMEOUT_MS,
      () => new Error('public status took too long'),
    );
    return view && view.source !== 'none' ? view.status : null;
  } catch {
    return null;
  }
}

export async function loadMcView(deps: {
  db: PrismaClient;
  store: McStore;
  guildId: string;
  now?: () => number;
}): Promise<McView> {
  const now = (deps.now ?? Date.now)();
  const [state, history] = await Promise.all([
    readMcState(deps.store).catch((): McState | null => null),
    inTime(
      readHistory(deps.db, deps.guildId, now),
      HISTORY_TIMEOUT_MS,
      () => new Error('history took too long'),
    ).catch((error: unknown): McHistoryItem[] | null => {
      console.error('[minecraft] history not read', error instanceof Error ? error.message : error);
      return null;
    }),
  ]);
  if (!state) {
    return {
      now,
      link: 'unreadable',
      lastSeenAt: null,
      publicStatus: null,
      snapshot: null,
      history,
    };
  }
  await markWatching(deps.store).catch(() => undefined);
  const link = linkOf(state, now);
  return {
    now,
    link,
    lastSeenAt: state.lastSeenAt,
    publicStatus: link === 'offline' ? await publicStatus() : null,
    snapshot: link === 'never' ? null : state.snapshot,
    history,
  };
}
