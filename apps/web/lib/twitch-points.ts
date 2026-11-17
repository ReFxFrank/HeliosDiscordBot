/** Helpers shared by the Twitch points pages (server and client safe). */

/** Rows per page on the Viewers page. */
export const VIEWERS_PAGE_SIZE = 50;

/** "12h 05m" / "42m" from seconds watched. */
export function formatWatchTime(seconds: number): string {
  const minutes = Math.max(0, Math.floor(seconds / 60));
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h > 0 ? `${h.toLocaleString('en-US')}h ${String(m).padStart(2, '0')}m` : `${m}m`;
}

/** "just now" / "5m ago" / "3h ago" / "12d ago" / "Mar 4, 2026". */
export function formatAgo(ms: number, now = Date.now()): string {
  const minutes = Math.floor((now - ms) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 60) return `${days}d ago`;
  return new Date(ms).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}
