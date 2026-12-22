'use client';

import { useEffect, useState } from 'react';
import { formatLength } from '../../lib/analytics-format';
import { Art } from '../pond/art';
import { Badge } from '../ui/badge';

export interface TonightStream {
  startedAt: number;
  ended: boolean;
  title: string;
  category: string | null;
  samples: [number, number][];
  avgViewers: number;
  peakViewers: number;
  messages: number;
  follows: number;
}

const fmt = (value: number) => value.toLocaleString('en-US');

function ViewerLine({ samples }: { samples: [number, number][] }) {
  const top = Math.max(1, ...samples.map(([, v]) => v));
  const first = samples[0]![0];
  const span = Math.max(1, samples[samples.length - 1]![0] - first);
  const d = samples
    .map(([t, v], i) => `${i ? 'L' : 'M'}${((t - first) / span) * 250} ${60 - (v / top) * 56}`)
    .join(' ');
  return (
    <svg
      viewBox="0 0 250 62"
      preserveAspectRatio="none"
      role="img"
      aria-label={`Viewers during the stream, up to ${fmt(top)}`}
    >
      <path d="M0 61.5H250" stroke="var(--line)" vectorEffect="non-scaling-stroke" />
      <g data-in="wipe">
        <path d={`${d} L250 62 L0 62Z`} fill="var(--accent)" opacity="0.1" />
        <path
          d={d}
          fill="none"
          stroke="var(--accent)"
          strokeWidth="2.5"
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      </g>
    </svg>
  );
}

/** What viewers see, and how it is going: the stream that is on, or else the last one. */
export function StreamStrip({
  stream,
  live,
  channel,
}: {
  stream: TonightStream | null;
  /** What the bot last said; null until it has. */
  live: boolean | null;
  channel: string | null;
}) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const onAir = live ?? (stream !== null && !stream.ended);
  // A finished stream's figures are never shown as tonight's.
  const current = onAir ? stream !== null && !stream.ended : stream !== null;
  const shown = current ? stream : null;
  const watching = shown?.samples[shown.samples.length - 1]?.[1];
  const nums: [string, number][] = shown
    ? [
        ['new followers', shown.follows],
        ['messages', shown.messages],
        ...(onAir
          ? watching === undefined
            ? []
            : ([['watching', watching]] as [string, number][])
          : ([
              ['on average', shown.avgViewers],
              ['at most', shown.peakViewers],
            ] as [string, number][])),
      ]
    : [];
  // Server and browser disagree about the time zone, so times wait for the browser.
  const when = (at: number) =>
    mounted
      ? new Date(at).toLocaleString([], {
          ...(onAir ? {} : { weekday: 'short', month: 'short', day: 'numeric' }),
          hour: 'numeric',
          minute: '2-digit',
        })
      : '';

  return (
    <section className="n-card air" data-in="rise" aria-label="Your stream">
      <div className="n-screen air-tv" data-off={!onAir}>
        <Art n="forest" />
        {onAir ? (
          <span className="n-badge is-live">
            <span aria-hidden="true" className="n-dot" />
            Live
          </span>
        ) : (
          <span className="n-badge">Offline</span>
        )}
      </div>
      <div className="air-say">
        <h2>
          {shown
            ? shown.title || 'Untitled stream'
            : onAir
              ? 'You’re live'
              : channel
                ? 'No stream tracked yet'
                : 'Set your Twitch channel below to start'}
        </h2>
        {shown && !onAir && (
          <p className="n-hint">
            Last stream, {when(shown.startedAt)}
            {/* The end time isn't needed: the last viewer sample is close enough. */}
            {shown.samples.length > 1
              ? `, about ${formatLength(shown.samples[shown.samples.length - 1]![0] - shown.startedAt)}`
              : ''}
          </p>
        )}
        {shown?.category && <Badge tone="info">{shown.category}</Badge>}
      </div>
      {nums.length > 0 && (
        <dl className="air-nums">
          {nums.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{fmt(value)}</dd>
            </div>
          ))}
        </dl>
      )}
      {shown && shown.samples.length > 1 && (
        <div className="air-line">
          <ViewerLine samples={shown.samples} />
          <div className="air-ends n-hint">
            <span>{when(shown.startedAt)}</span>
            <span>{onAir ? 'now' : 'end'}</span>
          </div>
        </div>
      )}
    </section>
  );
}
