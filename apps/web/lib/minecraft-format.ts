import type { MinecraftCardView, MinecraftRank, MinecraftSource } from './minecraft-feed';

/**
 * Display text for the Minecraft Mondays card and /minecraft page. Pure, and
 * worked out on the server from the view's own numbers (updatedAgoSeconds is
 * computed per request), so nothing here can differ between the server's
 * HTML and hydration.
 */

const count = (n: number) => Math.round(n).toLocaleString('en-US');
const plural = (n: number, one: string, many: string) => `${count(n)} ${n === 1 ? one : many}`;

/** "just now", "1 min ago", "5 min ago", "2 h ago", "3 days ago". */
export function formatAgo(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  if (s < 45) return 'just now';
  const minutes = Math.max(1, Math.round(s / 60));
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(s / 3600);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(s / 86_400);
  return days === 1 ? '1 day ago' : `${count(days)} days ago`;
}

/**
 * The line under the status pill that says how fresh the numbers are, or
 * null when there's nothing honest to say:
 * - fresh feed: "Updated 1 min ago";
 * - stale feed (server offline): "Last update 3 days ago";
 * - a ping answered (feed missing/stale): "Player count from a live check…";
 * - nothing at all: null.
 */
export function freshnessLine(view: {
  status: MinecraftCardView['status'];
  source: MinecraftSource;
  updatedAgoSeconds: number | null;
}): string | null {
  if (view.source === 'ping') return 'Player count from a live check of the server';
  if (view.source !== 'feed' || view.updatedAgoSeconds === null) return null;
  const ago = formatAgo(view.updatedAgoSeconds);
  if (view.status === 'online') return `Updated ${ago}`;
  return `Last update ${ago}`;
}

/** "6 players online", "1 player online", "Nobody online"; "6 of 20 players online" with a cap. */
export function playersOnlineText(onlineCount: number, maxPlayers: number | null): string {
  if (onlineCount <= 0) return 'Nobody online right now';
  const word = onlineCount === 1 ? 'player' : 'players';
  return maxPlayers && maxPlayers > 0
    ? `${count(onlineCount)} of ${count(maxPlayers)} ${word} online`
    : `${count(onlineCount)} ${word} online`;
}

/** Playtime as a screen reader should hear it: "45 minutes", "5.2 hours", "1,234 hours". */
export function playtimeSpoken(hours: number | null | undefined): string {
  if (hours === null || hours === undefined || !Number.isFinite(hours) || hours < 0) {
    return 'playtime unknown';
  }
  if (hours < 1) return plural(Math.round(hours * 60), 'minute', 'minutes');
  if (hours < 100) {
    const h = Math.round(hours * 10) / 10;
    return `${h.toLocaleString('en-US')} ${h === 1 ? 'hour' : 'hours'}`;
  }
  return plural(Math.round(hours), 'hour', 'hours');
}

/** A whole number for display ("1,234"); one decimal kept when it has one. */
export function formatAmount(n: number): string {
  return (Math.round(n * 10) / 10).toLocaleString('en-US');
}

/** "Tadpole: under 3 h", "Froglet: 3 h+", … for the rank ladder (lowest first). */
export function rankLadderText(ranks: readonly MinecraftRank[]): { name: string; range: string }[] {
  return ranks.map((rank, i) => {
    const next = ranks[i + 1];
    if (i === 0 && rank.minHours === 0 && next)
      return { name: rank.name, range: `under ${formatAmount(next.minHours)} h` };
    return { name: rank.name, range: `${formatAmount(rank.minHours)} h+` };
  });
}

/** The rank ids the stylesheet has a colour for; anything else gets the neutral badge. */
const KNOWN_RANKS = new Set(['tadpole', 'froglet', 'frog', 'bullfrog']);

/** The CSS modifier for a rank badge ("tadpole" … "bullfrog", else "other"). */
export function rankTone(rank: string | null): string {
  return rank && KNOWN_RANKS.has(rank) ? rank : 'other';
}
