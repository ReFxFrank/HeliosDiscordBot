'use client';

import { useLayoutEffect, useRef, useState } from 'react';
import { clsx } from 'clsx';
import {
  SCHEDULE_DAYS,
  formatClock,
  formatStreamLength,
  nextStream,
  rowInstant,
  weekdayIn,
  zoneLabel,
  type ScheduleRowInput,
} from '../../../lib/stream-schedule';
import { Art } from '../art';
import { pond, useScene } from '../pond';
import { sameClock, useVisitorClock } from './clock';

/**
 * Her week on seven lily pads, Sunday first. The frog stands on the next
 * stream's pad and hops to whichever day is pressed; the line underneath says
 * that day in full. Times are the visitor's own, with a switch to hers when
 * the two differ.
 */

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

interface Stream {
  key: string;
  iso: string;
  time: string;
  /** Where the visitor is, it's already (or still) another day. */
  otherDay: string | null;
}

/** One leap over the pads, higher the farther it goes. The pad it lands on dips, and the water rings. */
function leap(frog: Element, x: number, y: number) {
  const far = Math.hypot(x, y);
  pond.hop(frog, {
    x,
    y,
    h: 48 + Math.min(40, far * 0.06),
    dur: Math.min(0.42 + far * 0.0004, 0.74),
    land: () => {
      const pad = frog.closest('.wk-pad');
      pond.gsap?.fromTo(
        pad,
        { y: 0 },
        { y: 9, duration: 0.11, yoyo: true, repeat: 1, ease: 'power2.out' },
      );
      pond.dropAt(frog.closest('.week-water')?.querySelector('canvas') ?? null, pad);
    },
  });
}

export function Week({
  rows,
  zone,
  durationHours,
  serverNow,
  liveNow,
}: {
  rows: ScheduleRowInput[];
  zone: string;
  durationHours: number;
  serverNow: number;
  liveNow: boolean;
}) {
  const clock = useVisitorClock(serverNow);
  const [hers, setHers] = useState(false);
  const [chosen, setChosen] = useState<number | null>(null);

  const next = nextStream(rows, zone, clock.now, durationHours, liveNow);
  const onNow = next !== null && next.start <= clock.now;
  const today = weekdayIn(clock.now, zone);
  const pick = chosen ?? (next ? SCHEDULE_DAYS.indexOf(next.day) : today);
  const differs = rows.some((row) => {
    const at = row.off ? null : rowInstant(row, zone, clock.now);
    return at !== null && !sameClock(at, zone, clock.zone);
  });
  const shown = differs && !hers ? clock.zone : zone;

  const days = DAY_NAMES.map((name, index) => {
    const mine = rows
      .filter((row) => row.day === SCHEDULE_DAYS[index])
      .sort((a, b) => a.time.localeCompare(b.time));
    const streams = mine.flatMap((row): Stream[] => {
      const at = row.off ? null : rowInstant(row, zone, clock.now);
      if (at === null) return [];
      const day = weekdayIn(at, shown);
      return [
        {
          key: row.time,
          iso: new Date(at).toISOString(),
          time: formatClock(at, shown),
          otherDay: day === index ? null : (DAY_NAMES[day] ?? null),
        },
      ];
    });
    const isNext = next?.day === SCHEDULE_DAYS[index];
    return {
      name,
      streams,
      note: [...new Set(mine.map((row) => row.note).filter(Boolean))].join(', '),
      live: isNext && onNow && liveNow,
      tag: isNext && onNow ? 'Now' : index === today ? 'Today' : isNext ? 'Next up' : null,
    };
  });

  const water = useScene<HTMLDivElement>((s, { gsap }) => {
    // Its first way to that pad starts on Sunday's, once somebody scrolls down to see it.
    const frog = s.q('.week-frog');
    const first = s.q('.wk')?.getBoundingClientRect();
    const here = frog?.closest('.wk')?.getBoundingClientRect();
    if (!s.moving || !frog || !first || !here) return;
    if (first.left === here.left && first.top === here.top) return;
    if (s.root.getBoundingClientRect().top < window.innerHeight) return;
    const x = first.left - here.left;
    const y = first.top - here.top;
    gsap.set(frog, { x, y });
    let went = false;
    s.visible(s.q('.week') ?? s.root, (on) => {
      if (!on || went) return;
      went = true;
      gsap.delayedCall(0.5, () => leap(frog, -x, -y));
    });
  }, []);

  /** Where the frog was, just before the page changed. */
  const stood = useRef<DOMRect | null>(null);
  const choose = (index: number) => {
    stood.current = water.current?.querySelector('.week-frog')?.getBoundingClientRect() ?? null;
    setChosen(index);
  };
  useLayoutEffect(() => {
    const from = stood.current;
    const frog = water.current?.querySelector('.week-frog');
    stood.current = null;
    if (!from || !frog || pond.still()) return;
    const to = frog.getBoundingClientRect();
    pond.gsap?.set(frog, { x: from.left - to.left, y: from.top - to.top });
    leap(frog, to.left - from.left, to.top - from.top);
  }, [pick, water]);

  const day = days[pick];
  const label = shown === zone ? zoneLabel(zone, clock.now) : 'your time';
  const length = formatStreamLength(durationHours);

  return (
    <>
      <div className="week-water" data-water-zone="" ref={water}>
        <canvas data-water="day" />
        <div className="d-wrap">
          <ul className="week">
            {days.map((d, index) => (
              <li key={d.name}>
                <button
                  type="button"
                  className={clsx('wk', d.streams.length === 0 && 'wk-rest')}
                  aria-pressed={index === pick}
                  onClick={() => choose(index)}
                >
                  <span className="wk-pad">
                    <Art n="pad" tone={d.streams.length === 0 ? 'dark' : undefined} />
                    {d.streams.length === 0 && index !== pick && (
                      <span className="wk-lotus">
                        <Art n="lotus" />
                      </span>
                    )}
                    {index === pick && (
                      <span className="week-frog">
                        <Art n="frog" mood={d.streams.length === 0 ? 'sleep' : undefined} />
                      </span>
                    )}
                  </span>
                  <span className="wk-words">
                    <span className="wk-day">{d.name}</span>
                    {d.streams.map((stream) => (
                      <time key={stream.key} dateTime={stream.iso} className="wk-time">
                        {stream.otherDay && <small>{stream.otherDay.slice(0, 3)} </small>}
                        {stream.time}
                      </time>
                    ))}
                    {d.streams.length === 0 && <span className="wk-time">Rest day</span>}
                    {d.note && <span className="wk-note">{d.note}</span>}
                  </span>
                  <span className="wk-tag">
                    {d.live ? (
                      <span className="d-chip d-chip-live">
                        <span className="d-dot" />
                        Live now
                      </span>
                    ) : (
                      d.tag && <span className="d-chip">{d.tag}</span>
                    )}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      </div>
      <div className="d-wrap week-say">
        {differs && (
          <div className="d-tabs" role="group" aria-label="Show times in">
            <span className="marker d-marker" data-marker="on" aria-hidden />
            <button
              type="button"
              className="d-tab"
              aria-pressed={!hers}
              onClick={() => setHers(false)}
            >
              My time
            </button>
            <button
              type="button"
              className="d-tab"
              aria-pressed={hers}
              onClick={() => setHers(true)}
            >
              Her time ({zoneLabel(zone, clock.now)})
            </button>
          </div>
        )}
        <p aria-live="polite">
          {!day || day.streams.length === 0 ? (
            <>
              <b>{day?.name}</b>: {day?.note || 'rest day. Even frogs need a nap.'}
            </>
          ) : (
            <>
              <b>{day.name}</b>:{' '}
              {day.streams
                .map(({ time, otherDay }) => (otherDay ? `${otherDay} at ${time}` : time))
                .join(' and ')}{' '}
              {label}
              {length && `, for ${length}`}.{day.note && ` ${day.note}.`}
            </>
          )}
        </p>
      </div>
    </>
  );
}
