import {
  FROG_COPIES_PER_SHINY,
  frogById,
  frogCopiesKey,
  frogRedisCall,
  frogTag,
  readFrogProgress,
  type FrogChangeRow,
  type FrogChanged,
  type FrogHolding,
  type FrogRarity,
  type FrogRedis,
} from '@refx/shared';
import { formatAgo } from './twitch-points';

/**
 * Helpers for the dashboard's Frogs page, shared by the page, its components
 * and the server actions (so nothing here may need a server).
 */

/** How often the open page looks for new openings and whether the overlay is open. */
export const FROGS_REFRESH_MS = 10_000;
/** How many changes the page lists. */
export const FROGS_RECENT_SHOWN = 50;

/** "Puddle #1". */
export const frogLabel = (frog: { id: number; name: string }): string =>
  `${frog.name} ${frogTag(frog.id)}`;

/** "3 copies", "1 copy and 2 Shiny", "no copies": the same words chat uses. */
export function frogHeldText({ copies, shinies }: Pick<FrogHolding, 'copies' | 'shinies'>): string {
  const parts = [
    ...(copies > 0 ? [`${copies} ${copies === 1 ? 'copy' : 'copies'}`] : []),
    ...(shinies > 0 ? [`${shinies} Shiny`] : []),
  ];
  return parts.join(' and ') || 'no copies';
}

// ── Recent openings ─────────────────────────────────────────────────────────

/** One line of the recent list. */
export interface FrogChangeItem {
  id: string;
  kind: FrogChangeRow['kind'];
  login: string;
  displayName: string;
  frog: { id: number; name: string; rarity: FrogRarity };
  /** The first one they have of it. */
  isNew: boolean;
  /** Five copies became a Shiny. */
  madeShiny: boolean;
  /** Only Shinies were left, so one went back to four copies. */
  brokeShiny: boolean;
  cost: number;
  /** Who gave or removed it; null for a box. */
  by: string | null;
  /** "5m ago", worked out on the server. */
  ago: string;
  /** The exact time, to hover over. */
  at: string;
}

/** Who a give or remove was by: a mod's Twitch name, or a Discord user on this dashboard. */
export function frogChangeBy(by: string | null): string | null {
  if (!by) return null;
  if (by.startsWith('dashboard:')) {
    return `Discord user ${by.slice('dashboard:'.length)}, on the dashboard`;
  }
  // "twitch:<user id>:<login>"
  const [, , login] = by.split(':');
  return login || by.slice(0, 40);
}

export function frogChangeItem(row: FrogChangeRow, now = Date.now()): FrogChangeItem {
  const frog = frogById(row.frogId);
  return {
    id: row.id,
    kind: row.kind,
    login: row.login,
    displayName: row.displayName,
    // An id this build doesn't know (rolled back to an older one) still gets a name.
    frog: {
      id: row.frogId,
      name: frog?.name ?? 'Frog',
      rarity: frog?.rarity ?? 'common',
    },
    isNew: row.kind !== 'remove' && row.copiesAfter === 1 && row.shiniesAfter === 0,
    madeShiny: row.shiniesDelta > 0,
    brokeShiny: row.shiniesDelta < 0,
    cost: row.cost,
    by: row.kind === 'open' ? null : frogChangeBy(row.by),
    ago: formatAgo(row.at.getTime(), now),
    at: `${row.at.toISOString().slice(0, 16).replace('T', ' ')} UTC`,
  };
}

// ── The overlay ─────────────────────────────────────────────────────────────

export interface FrogOverlayStatus {
  /** Some copy of the overlay polled in the last 20 seconds. */
  open: boolean;
  /** How many copies polled in the last 10 seconds. */
  copies: number;
}

/** A copy that hasn't polled for this long isn't counted. */
const COPY_FRESH_MS = 10_000;

/** Whether the overlay is open, and in how many places; null when Redis doesn't answer. */
export async function readFrogOverlayStatus(
  redis: Pick<FrogRedis, 'mget'> & {
    zcount(key: string, min: number | string, max: number | string): Promise<number>;
  },
  guildId: string,
  now = Date.now(),
): Promise<FrogOverlayStatus | null> {
  try {
    const [{ open }, copies] = await Promise.all([
      readFrogProgress(redis, guildId),
      frogRedisCall(redis.zcount(frogCopiesKey(guildId), now - COPY_FRESH_MS, '+inf')),
    ]);
    return { open, copies };
  } catch {
    return null;
  }
}

// ── Give and remove ─────────────────────────────────────────────────────────

/** A viewer the lookup found. `note` says why it may not be who you think. */
export interface FrogViewerMatch {
  userId: string;
  login: string;
  displayName: string;
  note: 'old-name' | 'gone' | null;
  /** What they hold, one entry per frog. */
  held: FrogHolding[];
}

export const FROG_VIEWER_NOTES: Record<NonNullable<FrogViewerMatch['note']>, string> = {
  'old-name': 'Used this name before',
  gone: 'This name isn’t on Twitch any more',
};

/** The question before a frog is taken away. */
export function frogRemoveConfirmText(
  viewer: string,
  frog: { id: number; name: string },
  held: Pick<FrogHolding, 'copies' | 'shinies'>,
): string {
  const after =
    held.copies > 0
      ? `They have ${frogHeldText(held)}.`
      : `They only have ${frogHeldText(held)}, so one Shiny goes back to ${FROG_COPIES_PER_SHINY - 1} copies.`;
  return `Take one ${frogLabel(frog)} from ${viewer}? ${after}`;
}

/** What a saved give or remove did, exactly. */
export function frogEditText(change: FrogChanged, repeat: boolean): string {
  const who = change.viewer.displayName;
  const did =
    change.kind === 'remove'
      ? `Took one ${frogLabel(change.frog)} from ${who}.`
      : `Gave ${who} one ${frogLabel(change.frog)}.`;
  // Four copies after a remove can only be a Shiny that was broken back up.
  const shiny = change.merged
    ? ' Five copies became a Shiny!'
    : change.kind === 'remove' && change.copies === FROG_COPIES_PER_SHINY - 1
      ? ' A Shiny went back to 4 copies.'
      : '';
  return repeat
    ? `That was already saved: ${did}${shiny} They had ${frogHeldText(change)} after it. Nothing changed twice.`
    : `${did}${shiny} They have ${frogHeldText(change)} now.`;
}
