'use client';

import { useEffect, useState, type KeyboardEvent } from 'react';
import type { TwitchChatConfig } from '@refx/shared';
import { Table, Waves } from 'lucide-react';
import { formatLength } from '../../lib/analytics-format';
import type { ChannelOption } from '../../lib/discord-guild';
import { ChannelSelect } from '../ui/entity-select';
import { GlassCard } from '../ui/glass-card';
import { EmptyState } from '../ui/empty-state';
import { Badge } from '../ui/badge';
import { Field } from '../ui/form';
import { Art } from '../pond/art';
import { BarChart, LineChart } from './analytics-charts';
import { useSection } from './ui';

export interface StreamSummary {
  id: string;
  startedAt: number;
  endedAt: number | null;
  title: string;
  categories: string[];
  avgViewers: number;
  peakViewers: number;
  messages: number;
  chatters: number;
  follows: number;
  subs: number;
  giftedSubs: number;
  bits: number;
  raids: number;
  modActions: number;
  samples: [number, number][];
}

const fmt = (value: number) => value.toLocaleString('en-US');

/** True after hydration, so times can switch from UTC (what the server rendered) to local. */
function useMounted(): boolean {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return mounted;
}

function formatters(local: boolean) {
  const zone = local ? {} : { timeZone: 'UTC' };
  const locale = local ? undefined : 'en-US';
  return {
    when: (at: number) =>
      `${new Date(at).toLocaleString(locale, {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        ...zone,
      })}${local ? '' : ' UTC'}`,
    day: (at: number) =>
      new Date(at).toLocaleDateString(locale, { month: 'short', day: 'numeric', ...zone }),
  };
}

/** Up to `peak` on a 1000 × 300 sea: one swell per stream, dipping between them. */
function swell(values: number[], peak: number) {
  const step = 1000 / values.length;
  const y = (v: number) => 290 - (v / peak) * 250;
  let d = `M0 ${y((values[0] ?? 0) * 0.3)}`;
  let x = 0;
  let last = y((values[0] ?? 0) * 0.3);
  const to = (nx: number, ny: number) => {
    const mid = (x + nx) / 2;
    d += ` C${mid} ${last} ${mid} ${ny} ${nx} ${ny}`;
    x = nx;
    last = ny;
  };
  values.forEach((v, i) => {
    to((i + 0.5) * step, y(v));
    to((i + 1) * step, y(Math.min(v, values[i + 1] ?? v) * 0.3));
  });
  return d;
}

/**
 * Every stream as a swell on one waterline (or as a table), and the picked
 * stream's viewer graph underneath.
 */
export function StreamsPanel({
  streams,
  summary,
}: {
  streams: StreamSummary[];
  summary?: { average: number; peak: number; liveMs: number };
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [asTable, setAsTable] = useState(false);
  const { when, day } = formatters(useMounted());
  // Keep the pick while it's in range; otherwise show the newest stream.
  const stream = streams.find((s) => s.id === selected) ?? streams[0] ?? null;
  const chronological = [...streams].reverse();

  if (streams.length === 0) {
    return (
      <GlassCard>
        <EmptyState
          title="No streams in this period yet"
          description="The next stream is tracked from the moment it goes live."
        />
      </GlassCard>
    );
  }

  const top = Math.max(1, ...streams.map((s) => s.peakViewers));
  const average = swell(
    chronological.map((s) => s.avgViewers),
    top,
  );
  // A hovered stream that the range no longer holds falls back to the picked one.
  const pointed = streams.some((s) => s.id === hover) ? hover : stream?.id;
  const at = chronological.findIndex((s) => s.id === pointed);
  const shown = chronological[at] ?? null;
  const left = ((at + 0.5) / chronological.length) * 100;
  // Up to six dates spread along the water, the first and last streams included.
  const marks = Math.min(6, chronological.length);
  const dated = Array.from(
    { length: marks },
    (_, i) => chronological[Math.round((i * (chronological.length - 1)) / Math.max(marks - 1, 1))]!,
  );

  // One tab stop; the arrows walk along the water.
  const walk = (event: KeyboardEvent<HTMLDivElement>) => {
    const now = chronological.findIndex((s) => s.id === stream?.id);
    const next = {
      ArrowLeft: now - 1,
      ArrowRight: now + 1,
      Home: 0,
      End: chronological.length - 1,
    }[event.key];
    const pick = next === undefined ? undefined : chronological[next];
    if (!pick) return;
    event.preventDefault();
    setSelected(pick.id);
    setHover(null);
    event.currentTarget.querySelectorAll('button')[next!]?.focus();
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="n-card tide" data-in="rise">
        <div className="tide-top">
          {summary && (
            <p className="tide-say">
              <b>{fmt(summary.average)}</b> watching on average, <b>{fmt(summary.peak)}</b> at the
              most. <b>{fmt(streams.length)}</b> {streams.length === 1 ? 'stream' : 'streams'},{' '}
              <b>{formatLength(summary.liveMs)}</b> on air.
            </p>
          )}
          <div className="tide-ctl">
            <div className="n-seg" role="group" aria-label="Show streams as">
              <button type="button" aria-pressed={!asTable} onClick={() => setAsTable(false)}>
                <Waves aria-hidden size={16} /> Water
              </button>
              <button type="button" aria-pressed={asTable} onClick={() => setAsTable(true)}>
                <Table aria-hidden size={16} /> Table
              </button>
            </div>
            {!asTable && (
              <p className="sea-key">
                <span>
                  <i /> Average
                </span>
                <span>
                  <i className="peak" /> Peak
                </span>
              </p>
            )}
          </div>
        </div>
        {asTable ? (
          <div className="list-in">
            <table className="n-table text-left text-sm">
              <thead>
                <tr>
                  <th>Stream</th>
                  <th>Length</th>
                  <th className="r">Avg</th>
                  <th className="r">Peak</th>
                  <th className="r">Chatters</th>
                  <th className="r">Follows</th>
                  <th className="r">Subs</th>
                </tr>
              </thead>
              <tbody>
                {streams.map((s) => (
                  <tr
                    key={s.id}
                    onClick={() => setSelected(s.id)}
                    className={`cursor-pointer ${s.id === stream?.id ? 'bg-[var(--color-accent-soft)]' : ''}`}
                  >
                    <td className="max-w-[260px]">
                      <button
                        type="button"
                        className="row-go truncate"
                        aria-pressed={s.id === stream?.id}
                      >
                        {s.title || 'Untitled stream'}
                      </button>
                      <div className="text-xs text-[var(--color-fg-muted)]">
                        {when(s.startedAt)}
                      </div>
                    </td>
                    <td className="whitespace-nowrap">
                      {s.endedAt ? formatLength(s.endedAt - s.startedAt) : 'live'}
                    </td>
                    <td className="r">{fmt(s.avgViewers)}</td>
                    <td className="r">{fmt(s.peakViewers)}</td>
                    <td className="r">{fmt(s.chatters)}</td>
                    <td className="r">{fmt(s.follows)}</td>
                    <td className="r">{fmt(s.subs + s.giftedSubs)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="sea">
            <svg viewBox="0 0 1000 300" preserveAspectRatio="none" aria-hidden="true">
              <path d={`${average} L1000 300 L0 300Z`} fill="#1e4a30" />
              <path
                d={swell(
                  chronological.map((s) => s.peakViewers),
                  top,
                )}
                fill="none"
                stroke="#5fcf86"
                strokeOpacity="0.45"
                strokeWidth="1.5"
                vectorEffect="non-scaling-stroke"
              />
              <path
                d={average}
                fill="none"
                stroke="#5fcf86"
                strokeWidth="2.5"
                vectorEffect="non-scaling-stroke"
              />
            </svg>
            {shown && (
              <span
                className="surf"
                aria-hidden="true"
                style={{
                  left: `${left}%`,
                  top: `${((290 - (shown.avgViewers / top) * 250) / 300) * 100}%`,
                }}
              >
                <Art n="pad" w={52} />
                <Art n="frog" w={40} />
              </span>
            )}
            <div
              className="sea-picks"
              role="group"
              aria-label="Streams, oldest first"
              onKeyDown={walk}
              onMouseLeave={() => setHover(null)}
            >
              {chronological.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  tabIndex={s.id === stream?.id ? 0 : -1}
                  aria-pressed={s.id === stream?.id}
                  aria-label={`${when(s.startedAt)}: ${fmt(s.avgViewers)} on average, ${fmt(s.peakViewers)} at the most`}
                  onMouseEnter={() => setHover(s.id)}
                  onFocus={() => setHover(s.id)}
                  onClick={() => setSelected(s.id)}
                />
              ))}
            </div>
          </div>
        )}
        {!asTable && (
          <>
            <p className="sea-read" aria-hidden="true">
              {shown &&
                `${when(shown.startedAt)}: ${fmt(shown.avgViewers)} on average, ${fmt(shown.peakViewers)} at the most`}
            </p>
            <div className="sea-x" aria-hidden="true">
              {dated.map((s) => (
                <span key={s.id}>{day(s.startedAt)}</span>
              ))}
            </div>
          </>
        )}
      </div>

      {stream && (
        <GlassCard className="p-5">
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
            <div className="min-w-0">
              <h4 className="truncate text-sm font-semibold text-[var(--color-fg)]">
                {stream.title || 'Untitled stream'}
              </h4>
              <p className="text-xs text-[var(--color-fg-muted)]">
                {when(stream.startedAt)} ·{' '}
                {stream.endedAt ? formatLength(stream.endedAt - stream.startedAt) : 'live now'}
                {stream.categories.length > 0 ? ` · ${stream.categories.join(', ')}` : ''}
              </p>
            </div>
            {!stream.endedAt && (
              <Badge tone="danger" dot>
                Live
              </Badge>
            )}
          </div>
          <LineChart
            points={stream.samples.map(([t, v]) => ({ t, v }))}
            unit="viewers"
            timeFormat="time"
            empty="Viewer counts are sampled every 5 minutes; check back shortly."
          />
          <div className="mt-3 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
            {[
              ['Avg / peak viewers', `${fmt(stream.avgViewers)} / ${fmt(stream.peakViewers)}`],
              ['Chat', `${fmt(stream.messages)} msgs · ${fmt(stream.chatters)} chatters`],
              [
                'Support',
                `${fmt(stream.follows)} follows · ${fmt(stream.subs + stream.giftedSubs)} subs${stream.bits ? ` · ${fmt(stream.bits)} bits` : ''}`,
              ],
              ['Bot moderation', `${fmt(stream.modActions)} actions`],
            ].map(([label, value]) => (
              <div
                key={label}
                className="rounded-lg border border-[var(--color-line-soft)] bg-[var(--color-surface-sunken)] px-3 py-2"
              >
                <div className="text-[var(--color-fg-muted)]">{label}</div>
                <div className="text-[var(--color-fg)]">{value}</div>
              </div>
            ))}
          </div>
        </GlassCard>
      )}
    </div>
  );
}

export interface DayRow {
  key: string;
  label: string;
  messages: number;
  chatters: number;
  follows: number;
  subs: number;
  bits: number;
}

export interface DayFact {
  label: string;
  value: string;
  sub?: string;
}

const VIEWS = [
  ['messages', 'Messages'],
  ['follows', 'New followers'],
  ['followers', 'Follower count'],
] as const;

/** One chart for the range, switched between chat, new followers and the follower total. */
export function DayByDay({
  days,
  followers,
  facts,
}: {
  days: DayRow[];
  followers: { t: number; v: number }[];
  facts: Record<(typeof VIEWS)[number][0], DayFact[]>;
}) {
  const [view, setView] = useState<(typeof VIEWS)[number][0]>('messages');
  const [asTable, setAsTable] = useState(false);
  // `t` is the start of a UTC day, the same day the row's key names.
  const counts = new Map(followers.map((p) => [new Date(p.t).toISOString().slice(0, 10), p.v]));
  const countOn = (key: string) => {
    const count = counts.get(key);
    return count === undefined ? '—' : fmt(count);
  };
  return (
    <section className="n-card" data-in="rise" aria-label="Day by day">
      <div className="n-card-h">
        <h3 className="n-h2">Day by day</h3>
        <div className="n-seg" role="group" aria-label="Show">
          {VIEWS.map(([key, label]) => (
            <button
              key={key}
              type="button"
              aria-pressed={view === key}
              onClick={() => setView(key)}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="n-btn n-btn-sm"
          aria-pressed={asTable}
          onClick={() => setAsTable(!asTable)}
        >
          <Table aria-hidden size={15} /> {asTable ? 'Show the chart' : 'Show as a table'}
        </button>
      </div>
      <div className="dayb">
        <dl className="facts">
          {facts[view].map((fact) => (
            <div key={fact.label}>
              <dt>{fact.label}</dt>
              <dd>{fact.value}</dd>
              {fact.sub && <dd className="sub">{fact.sub}</dd>}
            </div>
          ))}
        </dl>
        <div className="min-w-0">
          {asTable ? (
            <div className="lil" tabIndex={0} role="region" aria-label="Each day">
              <table className="n-table text-sm">
                <thead>
                  <tr>
                    <th>Day</th>
                    <th className="r">Messages</th>
                    <th className="r">Chatters</th>
                    <th className="r">Follows</th>
                    <th className="r">Subs</th>
                    <th className="r">Bits</th>
                    {view === 'followers' && <th className="r">Follower count</th>}
                  </tr>
                </thead>
                <tbody>
                  {[...days].reverse().map((d) => (
                    <tr key={d.key}>
                      <td className="whitespace-nowrap">{d.label}</td>
                      <td className="r">{fmt(d.messages)}</td>
                      <td className="r">{fmt(d.chatters)}</td>
                      <td className="r">{fmt(d.follows)}</td>
                      <td className="r">{fmt(d.subs)}</td>
                      <td className="r">{fmt(d.bits)}</td>
                      {view === 'followers' && <td className="r">{countOn(d.key)}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : view === 'followers' ? (
            <LineChart
              points={followers}
              unit="followers"
              timeFormat="date"
              zeroBased={false}
              height={230}
              empty="Follower totals are recorded hourly; the line appears after the second day."
            />
          ) : (
            <BarChart
              key={view}
              height={230}
              data={days.map((d) => ({
                key: d.key,
                label: d.label,
                value: d[view],
                tip:
                  view === 'messages' ? (
                    <>
                      <div className="text-[var(--color-fg-muted)]">{d.label}</div>
                      <b>{fmt(d.messages)}</b> messages · <b>{fmt(d.chatters)}</b> chatters
                    </>
                  ) : (
                    <>
                      <div className="text-[var(--color-fg-muted)]">{d.label}</div>
                      <b>{fmt(d.follows)}</b> follows · <b>{fmt(d.subs)}</b> subs
                      {d.bits ? (
                        <>
                          {' '}
                          · <b>{fmt(d.bits)}</b> bits
                        </>
                      ) : null}
                    </>
                  ),
              }))}
              empty={view === 'messages' ? 'No chat yet.' : 'No new followers yet.'}
            />
          )}
        </div>
      </div>
    </section>
  );
}

/** Where the end-of-stream recap goes. */
export function RecapSettings({
  guildId,
  initial,
  channels,
}: {
  guildId: string;
  initial: TwitchChatConfig['analytics'];
  channels: ChannelOption[];
}) {
  const { value, update, bar } = useSection(guildId, 'analytics', initial);
  return (
    <GlassCard className="flex flex-col gap-3 p-5">
      <div>
        <h3 className="text-sm font-semibold text-[var(--color-fg)]">Stream recap</h3>
        <p className="text-xs text-[var(--color-fg-muted)]">
          When a stream ends, post its length, viewers, chat and support totals to a Discord
          channel. Leave empty to turn it off.
        </p>
      </div>
      <Field label="Post recaps in">
        <ChannelSelect
          channels={channels}
          only="text"
          placeholder="Off"
          selected={value.recapChannelId ? [value.recapChannelId] : []}
          onChange={(ids) => update((v) => ({ ...v, recapChannelId: ids[0] ?? null }))}
        />
      </Field>
      {bar}
    </GlassCard>
  );
}
