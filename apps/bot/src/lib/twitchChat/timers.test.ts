import type { TwitchTimer } from '@refx/shared';
import { describe, expect, it } from 'vitest';
import { TIMER_GAP_MS, markTimerSent, pickDueTimer, type TimerSchedule } from './timers';

const MIN = 60_000;

const timer = (
  id: string,
  liveInterval: number,
  offlineInterval = 0,
  minLines = 0,
): TwitchTimer => ({
  id,
  name: id,
  messages: [`${id} message`],
  liveInterval,
  offlineInterval,
  minLines,
  enabled: true,
});

const schedule = (): TimerSchedule => ({
  lastSent: new Map(),
  lines: new Map(),
  mode: null,
  lastAny: 0,
});

/** Run the 30s timer tick from `start` for `minutes`, returning [minute, id] posts. */
function simulate(
  timers: TwitchTimer[],
  s: TimerSchedule,
  start: number,
  minutes: number,
  live: (at: number) => boolean,
): [number, string][] {
  const posts: [number, string][] = [];
  for (let at = start; at <= start + minutes * MIN; at += 30_000) {
    const due = pickDueTimer(timers, live(at), at, s);
    if (due) {
      markTimerSent(s, due.id, at);
      posts.push([(at - start) / MIN, due.id]);
    }
  }
  return posts;
}

describe('pickDueTimer', () => {
  it('does not fire every live-only timer the moment the stream goes live', () => {
    // The reported case: live-only timers, the bot was up for hours while offline.
    const timers = [timer('discord', 15), timer('beacons', 20), timer('follow', 30)];
    const s = schedule();
    const t0 = Date.UTC(2026, 10, 16, 0, 0);
    const goLive = t0 + 3 * 60 * MIN;
    const posts = simulate(timers, s, t0, 3 * 60 + 31, (at) => at >= goLive);
    const afterLive = posts.map(([m, id]) => [m - 180, id] as [number, string]);
    // Nothing right at go-live; each timer waits its own interval.
    expect(afterLive[0]).toEqual([15, 'discord']);
    expect(afterLive).toContainEqual([20, 'beacons']);
    expect(afterLive.some(([m]) => m < 15)).toBe(false);
  });

  it('spaces timers that come due together at least a minute apart', () => {
    const timers = [timer('a', 10), timer('b', 10), timer('c', 10)];
    const posts = simulate(timers, schedule(), 0, 13, () => true);
    expect(posts.map(([m]) => m)).toEqual([10, 11, 12]);
    for (let i = 1; i < posts.length; i++) {
      expect((posts[i]![0] - posts[i - 1]![0]) * MIN).toBeGreaterThanOrEqual(TIMER_GAP_MS);
    }
  });

  it('restarts the clocks when the stream goes offline too', () => {
    const timers = [timer('both', 10, 10)];
    const s = schedule();
    // Live for 8 minutes, then offline: the offline clock starts at minute 8.
    const posts = simulate(timers, s, 0, 20, (at) => at < 8 * MIN);
    expect(posts).toEqual([[18, 'both']]);
  });

  it('waits for enough chat lines', () => {
    const timers = [timer('chatty', 5, 0, 3)];
    const s = schedule();
    expect(pickDueTimer(timers, true, 0, s)).toBeNull();
    expect(pickDueTimer(timers, true, 6 * MIN, s)).toBeNull();
    s.lines.set('chatty', 3);
    expect(pickDueTimer(timers, true, 6 * MIN, s)?.id).toBe('chatty');
  });

  it('starts a newly added timer from when it appears', () => {
    const s = schedule();
    pickDueTimer([timer('old', 5)], true, 0, s);
    // 'new' shows up at minute 30: not due until minute 35.
    expect(pickDueTimer([timer('old', 5), timer('new', 5)], true, 30 * MIN, s)?.id).toBe('old');
    markTimerSent(s, 'old', 30 * MIN);
    expect(pickDueTimer([timer('old', 5), timer('new', 5)], true, 33 * MIN, s)).toBeNull();
    // Both are due at 35: one posts, the other a minute later.
    const first = pickDueTimer([timer('old', 5), timer('new', 5)], true, 35 * MIN, s);
    expect(first).not.toBeNull();
    markTimerSent(s, first!.id, 35 * MIN);
    const second = pickDueTimer([timer('old', 5), timer('new', 5)], true, 36 * MIN, s);
    expect(new Set([first!.id, second?.id])).toEqual(new Set(['old', 'new']));
  });

  it('skips disabled timers and zero intervals', () => {
    const off = { ...timer('off', 1), enabled: false };
    const s = schedule();
    pickDueTimer([off, timer('liveOnly', 1)], false, 0, s);
    expect(pickDueTimer([off, timer('liveOnly', 1)], false, 10 * MIN, s)).toBeNull();
  });
});
