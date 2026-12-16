/**
 * Weekly stream schedule maths for the public homepage: when each "Sunday
 * 20:00 in America/Toronto" row next happens as a real instant, which stream
 * is next, and how to say it in the visitor's own time zone. No imports, so
 * the homepage's small client islands can use it without pulling the config
 * schemas into the browser bundle.
 *
 * Time zones go through Intl only (no tz database of our own), so daylight
 * saving is whatever the runtime's ICU says, the same on server and browser.
 */

export const SCHEDULE_DAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
export type ScheduleDay = (typeof SCHEDULE_DAYS)[number];

export interface ScheduleRowInput {
  day: ScheduleDay;
  /** "HH:MM", 24-hour, in the schedule's zone. */
  time: string;
  off: boolean;
  note: string;
}

export interface StreamSlot {
  day: ScheduleDay;
  time: string;
  note: string;
  /** Epoch ms. */
  start: number;
  /** start + the usual stream length (equal to start when no length is set). */
  end: number;
}

interface ZonedParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  /** 0 = Sunday. */
  weekday: number;
}

const WEEKDAYS: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;

const formatters = new Map<string, Intl.DateTimeFormat>();

function partsFormatter(zone: string): Intl.DateTimeFormat {
  let fmt = formatters.get(zone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      weekday: 'short',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    formatters.set(zone, fmt);
  }
  return fmt;
}

/** The wall clock in `zone` at `instant`. */
export function zonedParts(instant: number, zone: string): ZonedParts {
  const out: Record<string, string> = {};
  for (const part of partsFormatter(zone).formatToParts(new Date(instant))) out[part.type] = part.value;
  return {
    year: Number(out.year),
    month: Number(out.month),
    day: Number(out.day),
    // Some engines still say "24" for midnight even with h23.
    hour: Number(out.hour) % 24,
    minute: Number(out.minute),
    second: Number(out.second),
    weekday: WEEKDAYS[out.weekday ?? ''] ?? 0,
  };
}

/** How far `zone`'s wall clock is ahead of UTC at `instant`, in ms. */
export function timeZoneOffsetMs(instant: number, zone: string): number {
  const p = zonedParts(instant, zone);
  const wall = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return wall - Math.floor(instant / 1000) * 1000;
}

/**
 * The instant the wall clock in `zone` reads year-month-day hour:minute.
 * Checked twice so a date across a daylight saving change from "now" still
 * lands right. (A time skipped by the spring change resolves to an hour off,
 * which no schedule row should be using anyway.)
 */
export function zonedTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  zone: string,
): number {
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  const first = timeZoneOffsetMs(wall, zone);
  const guess = wall - first;
  const second = timeZoneOffsetMs(guess, zone);
  return second === first ? guess : wall - second;
}

function parseTime(time: string): [number, number] | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(time.trim());
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  return hour < 24 && minute < 60 ? [hour, minute] : null;
}

/**
 * Every scheduled (not rest day) stream that hasn't ended yet, from
 * yesterday's late streams through `days` days ahead, soonest first.
 */
export function upcomingSlots(
  rows: readonly ScheduleRowInput[],
  zone: string,
  now: number,
  durationHours: number,
  days = 8,
): StreamSlot[] {
  const length = Math.max(0, Number.isFinite(durationHours) ? durationHours : 0) * HOUR_MS;
  const today = zonedParts(now, zone);
  const slots: StreamSlot[] = [];
  const seen = new Set<number>();
  for (let offset = -1; offset <= days; offset++) {
    const date = new Date(Date.UTC(today.year, today.month - 1, today.day + offset));
    const weekday = date.getUTCDay();
    for (const row of rows) {
      if (row.off || SCHEDULE_DAYS.indexOf(row.day) !== weekday) continue;
      const time = parseTime(row.time);
      if (!time) continue;
      const start = zonedTimeToUtc(
        date.getUTCFullYear(),
        date.getUTCMonth() + 1,
        date.getUTCDate(),
        time[0],
        time[1],
        zone,
      );
      const end = start + length;
      if (Math.max(start, end) <= now || seen.has(start)) continue;
      seen.add(start);
      slots.push({ day: row.day, time: row.time, note: row.note, start, end });
    }
  }
  return slots.sort((a, b) => a.start - b.start);
}

/**
 * The next stream. With `includeInProgress`, one that should be on right now
 * (started, not past its usual length) counts too, for when Twitch couldn't
 * be asked whether it really is.
 */
export function nextStream(
  rows: readonly ScheduleRowInput[],
  zone: string,
  now: number,
  durationHours: number,
  includeInProgress = false,
): StreamSlot | null {
  return (
    upcomingSlots(rows, zone, now, durationHours).find((slot) =>
      includeInProgress ? slot.end > now || slot.start > now : slot.start > now,
    ) ?? null
  );
}

/** The instant of a row's occurrence in the current week (for showing its time). */
export function rowInstant(row: ScheduleRowInput, zone: string, now: number): number | null {
  const time = parseTime(row.time);
  if (!time) return null;
  const today = zonedParts(now, zone);
  const offset = (SCHEDULE_DAYS.indexOf(row.day) - today.weekday + 7) % 7;
  const date = new Date(Date.UTC(today.year, today.month - 1, today.day + offset));
  return zonedTimeToUtc(
    date.getUTCFullYear(),
    date.getUTCMonth() + 1,
    date.getUTCDate(),
    time[0],
    time[1],
    zone,
  );
}

const SHORT_ZONES: Record<string, string> = {
  'America/Toronto': 'ET',
  'America/New_York': 'ET',
  'America/Detroit': 'ET',
  'America/Montreal': 'ET',
  'America/Winnipeg': 'CT',
  'America/Chicago': 'CT',
  'America/Edmonton': 'MT',
  'America/Denver': 'MT',
  'America/Vancouver': 'PT',
  'America/Los_Angeles': 'PT',
  'America/Halifax': 'AT',
  'America/St_Johns': 'NT',
  UTC: 'UTC',
};

/** "ET" for the common North American zones, else the runtime's short name ("GMT+1"). */
export function zoneLabel(zone: string, instant: number): string {
  const known = SHORT_ZONES[zone];
  if (known) return known;
  try {
    const part = new Intl.DateTimeFormat('en-US', { timeZone: zone, timeZoneName: 'short' })
      .formatToParts(new Date(instant))
      .find((p) => p.type === 'timeZoneName');
    return part?.value ?? zone;
  } catch {
    return zone;
  }
}

/** "8:00 PM" (or "Sun 8:00 PM" with a weekday) in `zone`; undefined zone = the runtime's own. */
export function formatClock(
  instant: number,
  zone: string | undefined,
  weekday?: 'short' | 'long',
): string {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    weekday,
    hour: 'numeric',
    minute: '2-digit',
  })
    .format(new Date(instant))
    // Engines differ on the space before AM/PM (U+202F or a plain space); one
    // spelling keeps server and browser renders identical.
    .replace(/[\u00a0\u202f]/g, ' ');
}

/** The weekday (0 = Sunday) at `instant` in `zone`. */
export function weekdayIn(instant: number, zone: string | undefined): number {
  const name = new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'short' }).format(
    new Date(instant),
  );
  return WEEKDAYS[name] ?? 0;
}

/** "2d 4h", "3h 12m", "12m"; "now" once it's due. Rounds up to the minute. */
export function formatCountdown(ms: number): string {
  if (!(ms > 0)) return 'now';
  const minutes = Math.ceil(ms / MINUTE_MS);
  const d = Math.floor(minutes / 1440);
  const h = Math.floor((minutes % 1440) / 60);
  const m = minutes % 60;
  if (d > 0) return h > 0 ? `${d}d ${h}h` : `${d}d`;
  if (h > 0) return m > 0 ? `${h}h ${m}m` : `${h}h`;
  return `${m}m`;
}

/** "about 4 hours" / "about 2.5 hours" / "" when no length is set. */
export function formatStreamLength(hours: number): string {
  if (!(hours > 0)) return '';
  const rounded = Math.round(hours * 2) / 2;
  return `about ${rounded} ${rounded === 1 ? 'hour' : 'hours'}`;
}
