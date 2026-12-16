import { describe, expect, it } from 'vitest';
import {
  formatClock,
  formatCountdown,
  formatStreamLength,
  nextStream,
  rowInstant,
  upcomingSlots,
  weekdayIn,
  zoneLabel,
  zonedTimeToUtc,
  type ScheduleRowInput,
} from './stream-schedule';

const ET = 'America/Toronto';
const row = (day: ScheduleRowInput['day'], time: string, off = false): ScheduleRowInput => ({
  day,
  time,
  off,
  note: '',
});

/** thesleepyfroggo's panel: Sun–Tue 8pm, Wed off, Thu–Sat 6pm ET. */
const FROGGO = [
  row('sun', '20:00'),
  row('mon', '20:00'),
  row('tue', '20:00'),
  row('wed', '20:00', true),
  row('thu', '18:00'),
  row('fri', '18:00'),
  row('sat', '18:00'),
];

const iso = (ms: number | undefined) => (ms === undefined ? undefined : new Date(ms).toISOString());

describe('zonedTimeToUtc', () => {
  it('turns a wall-clock time in a zone into the right instant, winter and summer', () => {
    expect(iso(zonedTimeToUtc(2026, 12, 20, 20, 0, ET))).toBe('2026-12-21T01:00:00.000Z');
    expect(iso(zonedTimeToUtc(2026, 7, 5, 20, 0, ET))).toBe('2026-07-06T00:00:00.000Z');
    expect(iso(zonedTimeToUtc(2026, 12, 20, 20, 0, 'UTC'))).toBe('2026-12-20T20:00:00.000Z');
    expect(iso(zonedTimeToUtc(2026, 12, 20, 9, 30, 'Australia/Sydney'))).toBe(
      '2026-12-19T22:30:00.000Z',
    );
  });
});

describe('nextStream', () => {
  // Wednesday 16 December 2026, noon in Toronto: a rest day.
  const WED_NOON = Date.parse('2026-12-16T17:00:00Z');

  it('skips the rest day and finds Thursday 6pm ET', () => {
    expect(iso(nextStream(FROGGO, ET, WED_NOON, 4)?.start)).toBe('2026-12-17T23:00:00.000Z');
  });

  it('treats a stream that started as over unless asked to include it', () => {
    // Sunday 20 December, 9pm ET: an hour into the 8pm stream.
    const now = Date.parse('2026-12-21T02:00:00Z');
    expect(iso(nextStream(FROGGO, ET, now, 4)?.start)).toBe('2026-12-22T01:00:00.000Z');
    const current = nextStream(FROGGO, ET, now, 4, true);
    expect(iso(current?.start)).toBe('2026-12-21T01:00:00.000Z');
    expect(iso(current?.end)).toBe('2026-12-21T05:00:00.000Z');
  });

  it('finds a late stream from yesterday that is still running past midnight', () => {
    // Monday 00:30 ET; Sunday's 8pm stream with a 5 hour length runs to 1am.
    const now = Date.parse('2026-12-21T05:30:00Z');
    expect(iso(nextStream(FROGGO, ET, now, 5, true)?.start)).toBe('2026-12-21T01:00:00.000Z');
    expect(iso(nextStream(FROGGO, ET, now, 4, true)?.start)).toBe('2026-12-22T01:00:00.000Z');
  });

  it('follows daylight saving changes', () => {
    // Saturday 13 March 2027; clocks spring forward on Sunday 14 March.
    const slots = upcomingSlots(FROGGO, ET, Date.parse('2027-03-13T12:00:00Z'), 4);
    expect(iso(slots[0]?.start)).toBe('2027-03-13T23:00:00.000Z'); // Sat 6pm EST
    expect(iso(slots[1]?.start)).toBe('2027-03-15T00:00:00.000Z'); // Sun 8pm EDT
  });

  it('returns null with nothing scheduled and ignores broken rows', () => {
    expect(nextStream([row('wed', '20:00', true)], ET, WED_NOON, 4)).toBeNull();
    expect(nextStream([], ET, WED_NOON, 4)).toBeNull();
    expect(nextStream([row('thu', 'soon')], ET, WED_NOON, 4)).toBeNull();
  });

  it('works without a stream length', () => {
    expect(iso(nextStream(FROGGO, ET, WED_NOON, 0)?.start)).toBe('2026-12-17T23:00:00.000Z');
  });

  it('lists a week of slots without duplicates', () => {
    const slots = upcomingSlots([...FROGGO, row('thu', '18:00')], ET, WED_NOON, 4);
    const starts = slots.map((s) => s.start);
    expect(new Set(starts).size).toBe(starts.length);
    expect(slots.every((s) => s.day !== 'wed')).toBe(true);
    expect(starts).toEqual([...starts].sort((a, b) => a - b));
  });
});

describe('formatting for visitors', () => {
  const sunday8pm = Date.parse('2026-12-21T01:00:00Z');

  it('shows a time in the schedule’s zone or the visitor’s', () => {
    expect(formatClock(sunday8pm, ET)).toBe('8:00 PM');
    expect(formatClock(sunday8pm, ET, 'long')).toBe('Sunday 8:00 PM');
    expect(formatClock(sunday8pm, 'America/Los_Angeles', 'short')).toBe('Sun 5:00 PM');
    expect(formatClock(sunday8pm, 'Europe/London', 'short')).toBe('Mon 1:00 AM');
    expect(weekdayIn(sunday8pm, 'Europe/London')).toBe(1);
    expect(weekdayIn(sunday8pm, ET)).toBe(0);
  });

  it('labels the zone', () => {
    expect(zoneLabel(ET, sunday8pm)).toBe('ET');
    expect(zoneLabel('America/Los_Angeles', sunday8pm)).toBe('PT');
    expect(zoneLabel('Europe/London', sunday8pm)).toMatch(/\S/);
  });

  it('finds a row’s time this week', () => {
    const wedNoon = Date.parse('2026-12-16T17:00:00Z');
    expect(iso(rowInstant(row('sun', '20:00'), ET, wedNoon) ?? undefined)).toBe(
      '2026-12-21T01:00:00.000Z',
    );
    expect(rowInstant(row('sun', 'nope'), ET, wedNoon)).toBeNull();
  });

  it('counts down in friendly units', () => {
    expect(formatCountdown(0)).toBe('now');
    expect(formatCountdown(-5)).toBe('now');
    expect(formatCountdown(59_000)).toBe('1m');
    expect(formatCountdown((2 * 60 + 14) * 60_000)).toBe('2h 14m');
    expect(formatCountdown(3 * 3_600_000)).toBe('3h');
    expect(formatCountdown((27 * 60 + 5) * 60_000)).toBe('1d 3h');
    expect(formatStreamLength(4)).toBe('about 4 hours');
    expect(formatStreamLength(1)).toBe('about 1 hour');
    expect(formatStreamLength(0)).toBe('');
  });
});
