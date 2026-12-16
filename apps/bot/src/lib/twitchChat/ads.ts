/**
 * Pure helpers for the ad break warning: reading Twitch's ad schedule and
 * deciding when to post "ads in 60 seconds". The service does the I/O.
 */

/** Twitch's next scheduled ad, in milliseconds since the epoch. */
export interface AdSchedule {
  nextAdAt: number;
  /** Length of that break in seconds (0 when Twitch didn't say). */
  duration: number;
}

/** How often the warning is checked (in memory; Twitch is asked far less often). */
export const AD_WARNING_TICK_MS = 5_000;

/**
 * Closer than this, the ad is as good as started: the "ads are running" alert
 * covers it. Kept small so even the shortest lead leaves a window several
 * ticks wide (one slow or skipped tick mustn't lose the warning).
 */
export const AD_WARNING_MIN_LEFT_MS = 5_000;

/**
 * Warn up to half a tick early, so the first tick in the window lands around
 * the lead time instead of up to a whole tick after it.
 */
const AD_WARNING_EARLY_MS = AD_WARNING_TICK_MS / 2;

const toNumber = (value: unknown): number => {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  return typeof n === 'number' && Number.isFinite(n) ? n : 0;
};

/**
 * The next scheduled ad from a Get Ad Schedule reply (`data[0]`), or null when
 * none is scheduled or the channel isn't live (Twitch sends 0 then). Twitch
 * documents Unix seconds; numeric strings are accepted too.
 */
export function parseAdSchedule(data: unknown): AdSchedule | null {
  const row = Array.isArray(data) ? data[0] : data;
  if (!row || typeof row !== 'object') return null;
  const fields = row as Record<string, unknown>;
  const seconds = toNumber(fields.next_ad_at);
  if (seconds <= 0) return null;
  return { nextAdAt: seconds * 1000, duration: Math.max(0, Math.round(toNumber(fields.duration))) };
}

export type AdWarningPlan =
  | { action: 'none' }
  /** Post now; the break is `secondsLeft` away. */
  | { action: 'warn'; secondsLeft: number }
  /** Nothing yet: warn at `at` (ms). */
  | { action: 'wait'; at: number };

/**
 * What to do about the next ad. Warns once per scheduled ad (`warnedFor` is the
 * `nextAdAt` already warned about), `leadMs` before it, or straight away with
 * the real time left when the schedule was seen late, unless the break is
 * about to start anyway. A warning posted a moment early reports the lead
 * time itself, so chat reads "1 minute" for a one-minute lead.
 */
export function adWarningPlan(
  schedule: AdSchedule | null,
  leadMs: number,
  now: number,
  warnedFor: number | null,
): AdWarningPlan {
  if (!schedule || schedule.nextAdAt === warnedFor) return { action: 'none' };
  const left = schedule.nextAdAt - now;
  if (left < AD_WARNING_MIN_LEFT_MS) return { action: 'none' };
  if (left <= leadMs + AD_WARNING_EARLY_MS) {
    return { action: 'warn', secondsLeft: Math.round(Math.min(left, leadMs) / 1000) };
  }
  return { action: 'wait', at: schedule.nextAdAt - leadMs - AD_WARNING_EARLY_MS };
}

// ── Ad break over ───────────────────────────────────────────────────────────
// Twitch only says when a break begins, so its end is worked out from the
// start and length, kept in Redis so a restart mid-break doesn't lose it.

/** Redis key holding the running break's end ({@link AdBreakEnd} as JSON). */
export const adBreakEndKey = (broadcasterId: string) => `twitchads:breakend:${broadcasterId}`;

/**
 * A break that ended longer ago than this is old news (the bot was down or
 * the event came late): it's dropped instead of posted.
 */
export const AD_BREAK_END_STALE_MS = 60_000;

/** How far a reported start may differ from our clock before it's ignored. */
const AD_BREAK_START_SKEW_MS = 30_000;
/** A reported start older than this can't be the break that just began. */
const AD_BREAK_START_MAX_AGE_MS = 60 * 60_000;

export interface AdBreakEnd {
  /** When the break is over, in ms since the epoch. */
  endsAt: number;
  /** Length of the break in seconds. */
  duration: number;
}

/**
 * When a break that began at `startedAt` (Twitch's RFC 3339 time) and runs
 * `durationSeconds` is over; null when the length is unknown. Falls back to
 * `now` as the start when Twitch's time is missing or implausible.
 */
export function adBreakEnd(
  startedAt: unknown,
  durationSeconds: unknown,
  now: number,
): AdBreakEnd | null {
  const duration = Math.round(toNumber(durationSeconds));
  if (duration <= 0) return null;
  const start = typeof startedAt === 'string' ? Date.parse(startedAt) : Number.NaN;
  const plausible =
    Number.isFinite(start) &&
    start <= now + AD_BREAK_START_SKEW_MS &&
    now - start <= AD_BREAK_START_MAX_AGE_MS;
  return { endsAt: (plausible ? start : now) + duration * 1000, duration };
}

/** Read a stored {@link AdBreakEnd}; null when missing or unreadable. */
export function parseAdBreakEnd(raw: string | null): AdBreakEnd | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<AdBreakEnd>;
    const endsAt = toNumber(value.endsAt);
    if (endsAt <= 0) return null;
    return { endsAt, duration: Math.max(0, Math.round(toNumber(value.duration))) };
  } catch {
    return null;
  }
}

/** Whether to post "ads are over" now, keep waiting, or drop a stale end. */
export function adBreakEndPlan(endsAt: number, now: number): 'wait' | 'post' | 'stale' {
  if (now < endsAt) return 'wait';
  return now - endsAt > AD_BREAK_END_STALE_MS ? 'stale' : 'post';
}

/**
 * Time left in words for chat: "45 seconds", "1 minute", "1 minute 30 seconds",
 * "5 minutes". Rounded to 5 seconds, since the check runs every few seconds.
 */
export function formatAdTimeLeft(seconds: number): string {
  const total = Math.max(5, Math.round(seconds / 5) * 5);
  const minutes = Math.floor(total / 60);
  const rest = total % 60;
  const part = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`;
  if (minutes === 0) return part(rest, 'second');
  return rest === 0
    ? part(minutes, 'minute')
    : `${part(minutes, 'minute')} ${part(rest, 'second')}`;
}
