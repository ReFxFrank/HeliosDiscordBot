import type { TwitchTimer } from '@refx/shared';

/** At most one timer message per channel this often, so timers never burst. */
export const TIMER_GAP_MS = 60_000;

export interface TimerSchedule {
  /** timer id → when it last posted (or when its clock started). */
  lastSent: Map<string, number>;
  /** chat lines since each timer last posted. */
  lines: Map<string, number>;
  /** The mode the clocks were started in; a change restarts every clock. */
  mode: 'live' | 'offline' | null;
  /** When any timer last posted in this channel. */
  lastAny: number;
}

/**
 * The one timer to post now, or null. Clocks restart whenever the channel
 * goes live or offline (and for timers seen for the first time), so going
 * live doesn't fire every timer at once; then the most overdue timer goes
 * first and the rest wait at least TIMER_GAP_MS each.
 */
export function pickDueTimer(
  timers: TwitchTimer[],
  live: boolean,
  now: number,
  schedule: TimerSchedule,
): TwitchTimer | null {
  const mode = live ? 'live' : 'offline';
  if (schedule.mode !== mode) {
    schedule.mode = mode;
    for (const timer of timers) schedule.lastSent.set(timer.id, now);
  }
  let best: { timer: TwitchTimer; overdue: number } | null = null;
  for (const timer of timers) {
    if (!timer.enabled) continue;
    const interval = (live ? timer.liveInterval : timer.offlineInterval) * 60_000;
    if (interval <= 0) continue;
    const last = schedule.lastSent.get(timer.id);
    if (last === undefined) {
      // Added since the clocks started: count from now.
      schedule.lastSent.set(timer.id, now);
      continue;
    }
    const overdue = now - last - interval;
    if (overdue < 0) continue;
    if ((schedule.lines.get(timer.id) ?? 0) < timer.minLines) continue;
    if (!best || overdue > best.overdue) best = { timer, overdue };
  }
  if (!best || now - schedule.lastAny < TIMER_GAP_MS) return null;
  return best.timer;
}

/** Record that `timer` posted. */
export function markTimerSent(schedule: TimerSchedule, timerId: string, now: number): void {
  schedule.lastSent.set(timerId, now);
  schedule.lines.set(timerId, 0);
  schedule.lastAny = now;
}
