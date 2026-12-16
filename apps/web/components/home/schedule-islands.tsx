'use client';

import { useEffect, useState } from 'react';
import {
  SCHEDULE_DAYS,
  formatClock,
  formatCountdown,
  nextStream,
  rowInstant,
  weekdayIn,
  zoneLabel,
  type ScheduleRowInput,
} from '../../lib/stream-schedule';

/**
 * The two bits of the homepage that depend on the visitor's clock: the
 * "next stream" line in the hero and the weekly schedule. Both first render
 * exactly what the server rendered (the streamer's own time zone, at the
 * server's time) so nothing shifts on hydration, then switch to the
 * visitor's time zone and keep the countdown fresh.
 */

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const TICK_MS = 30_000;

interface Clock {
  now: number;
  /** The visitor's IANA zone; undefined before hydration. */
  zone: string | undefined;
}

function useVisitorClock(serverNow: number): Clock {
  const [clock, setClock] = useState<Clock>({ now: serverNow, zone: undefined });
  useEffect(() => {
    let zone: string | undefined;
    try {
      zone = Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
    } catch {
      zone = undefined;
    }
    const tick = () => setClock({ now: Date.now(), zone });
    tick();
    const timer = setInterval(tick, TICK_MS);
    return () => clearInterval(timer);
  }, []);
  return clock;
}

/** Whether the visitor's clock reads the same as the schedule's at `instant`. */
function sameClock(instant: number, zone: string, visitor: string | undefined): boolean {
  return !visitor || formatClock(instant, zone, 'long') === formatClock(instant, visitor, 'long');
}

interface ScheduleProps {
  rows: ScheduleRowInput[];
  zone: string;
  durationHours: number;
  serverNow: number;
}

/** Hero line while not live: when the next stream is, in the visitor's time, with a countdown. */
export function NextStreamLine({
  rows,
  zone,
  durationHours,
  serverNow,
  liveKnown,
}: ScheduleProps & {
  /** Twitch said "offline" (false: couldn't ask, so a stream due now may be on). */
  liveKnown: boolean;
}) {
  const clock = useVisitorClock(serverNow);
  const slot = nextStream(rows, zone, clock.now, durationHours, !liveKnown);
  if (!slot) {
    return (
      <div className="hp-status">
        <span className="hp-pill hp-pill-off">
          <span className="hp-dot" aria-hidden />
          Offline
        </span>
      </div>
    );
  }
  const mine = sameClock(slot.start, zone, clock.zone);
  const when = formatClock(slot.start, mine ? zone : clock.zone, 'long');
  const theirs = `${formatClock(slot.start, zone, 'short')} ${zoneLabel(zone, slot.start)}`;
  const iso = new Date(slot.start).toISOString();

  if (slot.start <= clock.now) {
    return (
      <div className="hp-status">
        <span className="hp-pill hp-pill-soon">
          <span className="hp-dot" aria-hidden />
          Stream time
        </span>
        <p className="hp-status-line">
          On the schedule for{' '}
          <time dateTime={iso}>
            <strong>{mine ? theirs : when}</strong>
          </time>
          . Check Twitch to see if it’s up.
        </p>
      </div>
    );
  }

  return (
    <div className="hp-status">
      <span className="hp-pill hp-pill-off">
        <span className="hp-dot" aria-hidden />
        Offline
      </span>
      <p className="hp-status-line">
        Next stream{' '}
        <time dateTime={iso}>
          <strong>{mine ? theirs : when}</strong>
        </time>
        {!mine && <span className="hp-status-zone"> your time ({theirs})</span>}
        <span className="hp-countdown"> · in {formatCountdown(slot.start - clock.now)}</span>
      </p>
    </div>
  );
}

/** The week, Sunday first like the channel's panel, in the visitor's time zone. */
export function ScheduleWeek({
  rows,
  zone,
  durationHours,
  serverNow,
  liveNow,
}: ScheduleProps & { liveNow: boolean }) {
  const clock = useVisitorClock(serverNow);
  const next = nextStream(rows, zone, clock.now, durationHours, liveNow);
  const nextActive = next !== null && next.start <= clock.now;
  const today = weekdayIn(clock.now, zone);
  const anyDifferent = rows.some((row) => {
    const at = rowInstant(row, zone, clock.now);
    return at !== null && !sameClock(at, zone, clock.zone);
  });

  return (
    <div className="hp-week-wrap">
      <ol className="hp-week">
        {SCHEDULE_DAYS.map((day, index) => {
          const dayRows = rows
            .filter((row) => row.day === day)
            .sort((a, b) => a.time.localeCompare(b.time));
          const streams = dayRows.filter((row) => !row.off);
          const isNext = Boolean(next && next.day === day);
          const note = dayRows.map((row) => row.note).find(Boolean) ?? '';
          return (
            <li
              key={day}
              className={`hp-day${isNext ? ' is-next' : ''}${streams.length === 0 ? ' is-off' : ''}`}
            >
              <span className="hp-day-name">
                {DAY_NAMES[index]}
                {today === index && <span className="hp-day-today">Today</span>}
              </span>
              <span className="hp-day-when">
                {streams.length === 0 ? (
                  <span className="hp-day-rest">{note || 'Rest day'}</span>
                ) : (
                  streams.map((row) => {
                    const at = rowInstant(row, zone, clock.now);
                    if (at === null) return null;
                    const mine = sameClock(at, zone, clock.zone);
                    const localDay = weekdayIn(at, clock.zone);
                    const local = mine
                      ? formatClock(at, zone)
                      : formatClock(at, clock.zone, localDay !== index ? 'short' : undefined);
                    return (
                      <span key={row.time} className="hp-day-slot">
                        <time dateTime={new Date(at).toISOString()} className="hp-day-time">
                          {local}
                        </time>
                        <span className="hp-day-zone">
                          {mine ? zoneLabel(zone, at) : `${formatClock(at, zone)} ${zoneLabel(zone, at)}`}
                        </span>
                        {row.note && <span className="hp-day-note">{row.note}</span>}
                      </span>
                    );
                  })
                )}
              </span>
              {isNext && (
                <span className={`hp-day-badge${nextActive && liveNow ? ' is-live' : ''}`}>
                  {nextActive ? (liveNow ? 'Live now' : 'Now') : 'Next up'}
                </span>
              )}
            </li>
          );
        })}
      </ol>
      <p className="hp-week-caption">
        {anyDifferent && clock.zone
          ? `Times are in your time zone (${clock.zone.replace(/_/g, ' ')}); the streamer’s own times are beside them.`
          : `Times are in ${zoneLabel(zone, clock.now)} (${zone.replace(/_/g, ' ')}).`}
      </p>
    </div>
  );
}
