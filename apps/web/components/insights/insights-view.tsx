'use client';

import { useState, type KeyboardEvent, type PointerEvent } from 'react';
import { Table2 } from 'lucide-react';
import { buttonClass } from '../ui/button';
import '../discord/insights.css';

export interface InsightsDay {
  /** yyyy-mm-dd, UTC. */
  date: string;
  messages: number;
  activeMembers: number;
  joins: number;
  leaves: number;
  memberCount: number;
}

const W = 1000;

const shortDate = (iso: string): string =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });

const num = (n: number): string => n.toLocaleString('en-US');
const signed = (n: number): string => `${n >= 0 ? '+' : ''}${num(n)}`;

/**
 * The range in one card: a sentence, then joins above the waterline and leaves
 * under it, messages, active members and member count, all on one day axis.
 * Pointing at it (or the arrow keys) reads every line for one day, and the
 * table holds every value without hovering.
 */
export function InsightsView({
  days,
  range,
  totals,
  previousMessages,
}: {
  days: InsightsDay[];
  range: number;
  totals: { messages: number; peakActive: number; joins: number; leaves: number };
  previousMessages: number;
}) {
  const [active, setActive] = useState<number | null>(null);
  const [table, setTable] = useState(false);

  const n = days.length;
  const delta =
    previousMessages > 0
      ? Math.round(((totals.messages - previousMessages) / previousMessages) * 100)
      : null;
  const net = totals.joins - totals.leaves;
  const members = days.filter((d) => d.memberCount > 0).map((d) => d.memberCount);
  const x = (i: number): number => (n <= 1 ? W / 2 : (i * W) / (n - 1));

  function point(event: PointerEvent<HTMLDivElement>): void {
    const rect = event.currentTarget.getBoundingClientRect();
    const at = Math.round(((event.clientX - rect.left) / rect.width) * (n - 1));
    setActive(Math.min(n - 1, Math.max(0, at)));
  }

  function key(event: KeyboardEvent<HTMLDivElement>): void {
    const from = active ?? n - 1;
    if (event.key === 'ArrowRight') setActive(Math.min(n - 1, from + 1));
    else if (event.key === 'ArrowLeft') setActive(Math.max(0, from - 1));
    else if (event.key === 'Home') setActive(0);
    else if (event.key === 'End') setActive(n - 1);
    else if (event.key === 'Escape') setActive(null);
    else return;
    event.preventDefault();
  }

  const day = active === null ? null : days[active];
  const ticks = [...new Set(Array.from({ length: 5 }, (_, i) => Math.round((i * (n - 1)) / 4)))];

  const most = Math.max(1, ...days.map((d) => Math.max(d.joins, d.leaves)));

  return (
    <section className="story" aria-label="Activity">
      <p className="say">
        In the last {range} days{' '}
        <b className="in">
          {num(totals.joins)} {totals.joins === 1 ? 'person' : 'people'} joined
        </b>
        {delta === null ? ' and ' : ', '}
        <b className="out">{num(totals.leaves)} left</b>
        {delta === null
          ? '.'
          : delta === 0
            ? `, and chat was about as busy as the ${range} days before.`
            : `, and chat was ${Math.abs(delta)}% ${delta > 0 ? 'busier' : 'quieter'} than the ${range} days before.`}
      </p>

      <div className="strips">
        <div className="labels">
          <div className="tall">
            <p>
              <b>{num(totals.joins)}</b>joined
            </p>
            <p className="out">
              <b>{num(totals.leaves)}</b>left, so {signed(net)}
            </p>
          </div>
          <p>
            <b>{num(totals.messages)}</b>
            messages
            {delta !== null && delta !== 0 && `, ${delta > 0 ? 'up' : 'down'} ${Math.abs(delta)}%`}
          </p>
          <p>
            <b>{num(totals.peakActive)}</b>peak active a day
          </p>
          {members.length > 0 && (
            <p>
              <b>{num(members[members.length - 1]!)}</b>members
            </p>
          )}
        </div>

        <div
          className="plot"
          tabIndex={0}
          role="group"
          aria-label="Daily chart. Use the arrow keys to read one day at a time."
          onPointerMove={point}
          onPointerLeave={() => setActive(null)}
          onKeyDown={key}
          onBlur={() => setActive(null)}
        >
          <svg className="tall" viewBox={`0 0 ${W} 200`} preserveAspectRatio="none" aria-hidden>
            <Area values={days.map((d) => d.joins)} x={x} base={130} height={118} max={most} />
            <Area
              values={days.map((d) => d.leaves)}
              x={x}
              base={130}
              height={-64}
              max={most}
              tone="out"
            />
            <line x1="0" x2={W} y1="130" y2="130" className="line" />
          </svg>
          <Strip values={days.map((d) => d.messages)} x={x} />
          <Strip values={days.map((d) => d.activeMembers)} x={x} />
          {members.length > 0 && (
            <Strip
              values={days.map((d) => (d.memberCount > 0 ? d.memberCount : members[0]!))}
              x={x}
              floor={Math.min(...members)}
            />
          )}
          {active !== null && (
            <span className="cross" style={{ left: `${(x(active) / W) * 100}%` }} />
          )}
        </div>
      </div>

      <div className="axis" aria-hidden>
        {ticks.map((i) => (
          <span key={i}>{shortDate(days[i]!.date)}</span>
        ))}
      </div>

      <p className="readout" aria-live="polite">
        {day
          ? `${shortDate(day.date)}: ${num(day.joins)} joined, ${num(day.leaves)} left, ${num(day.messages)} messages, ${num(day.activeMembers)} active${day.memberCount > 0 ? `, ${num(day.memberCount)} members` : ''}.`
          : members.length === 0
            ? 'Member growth appears after the first daily snapshot.'
            : ''}
      </p>

      <div className="foot">
        <span className="n-hint">Days are in UTC. Collection runs while the bot is online.</span>
        <button
          type="button"
          className={buttonClass('secondary', 'sm')}
          aria-expanded={table}
          onClick={() => setTable((open) => !open)}
        >
          <Table2 aria-hidden className="h-4 w-4" />
          {table ? 'Hide the numbers' : 'See the numbers'}
        </button>
      </div>

      {table && (
        <div className="numbers" tabIndex={0} role="region" aria-label="Daily numbers">
          <table className="n-table">
            <thead>
              <tr>
                <th>Day</th>
                <th className="r">Joined</th>
                <th className="r">Left</th>
                <th className="r">Messages</th>
                <th className="r">Active</th>
                <th className="r">Members</th>
              </tr>
            </thead>
            <tbody>
              {days.map((d) => (
                <tr key={d.date}>
                  <td>{shortDate(d.date)}</td>
                  <td className="r">{num(d.joins)}</td>
                  <td className="r">{num(d.leaves)}</td>
                  <td className="r">{num(d.messages)}</td>
                  <td className="r">{num(d.activeMembers)}</td>
                  <td className="r">{d.memberCount > 0 ? num(d.memberCount) : '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function Area({
  values,
  x,
  base,
  height,
  max,
  tone,
}: {
  values: number[];
  x: (i: number) => number;
  base: number;
  /** Negative draws downwards, under the waterline. */
  height: number;
  max: number;
  tone?: 'out';
}) {
  const line = values
    .map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${(base - (v / max) * height).toFixed(1)}`)
    .join('');
  return (
    <g className={tone}>
      <path
        className="fill"
        d={`${line}L${x(values.length - 1).toFixed(1)},${base}L${x(0).toFixed(1)},${base}Z`}
      />
      <path className="stroke" d={line} />
    </g>
  );
}

function Strip({
  values,
  x,
  floor = 0,
}: {
  values: number[];
  x: (i: number) => number;
  floor?: number;
}) {
  const top = Math.max(floor + 1, ...values);
  return (
    <svg viewBox={`0 0 ${W} 80`} preserveAspectRatio="none" aria-hidden>
      <Area values={values.map((v) => v - floor)} x={x} base={74} height={62} max={top - floor} />
    </svg>
  );
}
