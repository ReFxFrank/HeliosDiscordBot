/**
 * Pure helpers for the Rewards page's redemption queue (shared by the page,
 * the queue component and the server actions).
 */

/** How often the open Rewards page refreshes the queue. */
export const REWARDS_QUEUE_REFRESH_MS = 10_000;

/** How many waiting redemptions the page lists (newest first). */
export const REWARDS_QUEUE_SHOWN = 100;

/** How long an error from Done or Refund stays up (the row it was about may be gone). */
export const REWARDS_QUEUE_ERROR_MS = 8_000;

/** The note under "Waiting" when there are more than the page lists, or null. */
export function hiddenPendingNote(shown: number, total: number): string | null {
  if (total <= shown) return null;
  const older = total - shown;
  return `Showing the newest ${shown.toLocaleString('en-US')}. ${older.toLocaleString('en-US')} older ${older === 1 ? 'one is' : 'ones are'} still waiting: resolve these to see them.`;
}

/** The question before a refund (null for a free one: nothing to confirm). */
export function refundConfirmText(
  item: Pick<RewardQueueItem, 'displayName' | 'cost'>,
  currency: string,
): string | null {
  if (item.cost <= 0) return null;
  return `Refund ${item.displayName}? They get ${item.cost.toLocaleString('en-US')} ${currency} back.`;
}

/** What the queue shows for one redemption. */
export interface RewardQueueItem {
  id: string;
  rewardTitle: string;
  command: string;
  cost: number;
  login: string;
  displayName: string;
  input: string | null;
  status: 'PENDING' | 'DONE' | 'REFUNDED';
  /** "5m ago", worked out on the server. */
  ago: string;
  /** Who resolved it, for the recent list ("Auto", "Dashboard"…); null while pending. */
  resolvedBy: string | null;
  /** Typed in chat, or redeemed on the viewer site. */
  source: 'CHAT' | 'WEB';
  /**
   * A web redemption the bot hasn't checked yet (blocked terms, bans): it
   * may still be refunded automatically, so Done waits until it's checked.
   */
  checking: boolean;
  /** Why it was refunded, for the recent list (null unless refunded with a reason). */
  refundReason: string | null;
}

/** Whether a redemption row is a web one the bot hasn't checked yet. */
export function redemptionChecking(row: {
  source: 'CHAT' | 'WEB';
  screenedAt: Date | null;
  status: 'PENDING' | 'DONE' | 'REFUNDED';
}): boolean {
  return row.source === 'WEB' && !row.screenedAt && row.status !== 'REFUNDED';
}

/**
 * Why a redemption was refunded, as the streamer reads it in the recent list.
 * Null for a mod's refund (the "Dashboard" note already says who) and for
 * none. Unlike the viewer's page, this can say "banned".
 */
export function refundReasonLabel(reason: string | null): string | null {
  switch (reason) {
    case 'blocked':
      return 'Blocked text';
    case 'banned':
      return 'Banned or timed out';
    case 'stream_ended':
      return 'Stream ended first';
    case 'not_processed':
      return 'Not checked in time';
    case 'unchecked':
      return 'Ban check unavailable (reconnect the broadcaster)';
    default:
      return null;
  }
}

/** Redemption ids are Prisma cuids. */
export function isRedemptionId(id: unknown): id is string {
  return typeof id === 'string' && /^[a-z0-9]{20,40}$/.test(id);
}

/** "Name" or "Name (login)" when the display name isn't just the login. */
export function viewerLabel(displayName: string, login: string): string {
  return displayName.toLowerCase() === login.toLowerCase()
    ? displayName
    : `${displayName} (${login})`;
}

/** The recent list's note on who resolved a redemption. */
export function resolvedByLabel(resolvedBy: string | null): string | null {
  if (!resolvedBy) return null;
  if (resolvedBy === 'auto') return 'Skipped the queue';
  if (resolvedBy === 'bot') return 'Refunded by the bot';
  if (resolvedBy.startsWith('dashboard:')) return 'Dashboard';
  return resolvedBy.slice(0, 40);
}
