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
  /** When the bot last posted a chat alert here (0 = not since starting). */
  lastAlert?: number;
  /**
   * How long a timer waits after the bot's last timer or alert (the channel's
   * "space out bot messages" setting); never less than TIMER_GAP_MS.
   */
  gapMs?: number;
}

/**
 * The one timer to post now, or null. Clocks restart whenever the channel
 * goes live or offline (and for timers seen for the first time), so going
 * live doesn't fire every timer at once; then the most overdue timer goes
 * first, once the gap since the bot's last timer (and, for up to one more
 * gap, its last alert) has passed.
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
  if (!best) return null;
  const gap = Math.max(TIMER_GAP_MS, schedule.gapMs ?? 0);
  if (now - schedule.lastAny < gap) return null;
  // Alerts hold a timer back by up to one more gap: after that it posts anyway,
  // so a steady trickle of follows can't silence timers for a whole stream.
  if (best.overdue < gap && now - (schedule.lastAlert ?? 0) < gap) return null;
  return best.timer;
}

/** Record that `timer` posted. */
export function markTimerSent(schedule: TimerSchedule, timerId: string, now: number): void {
  schedule.lastSent.set(timerId, now);
  schedule.lines.set(timerId, 0);
  schedule.lastAny = now;
}
