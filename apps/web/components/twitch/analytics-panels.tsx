'use client';

import { useEffect, useState } from 'react';
import type { TwitchChatConfig } from '@refx/shared';
import { formatLength } from '../../lib/analytics-format';
import type { ChannelOption } from '../../lib/discord-guild';
import { ChannelSelect } from '../ui/entity-select';
import { GlassCard } from '../ui/glass-card';
import { EmptyState } from '../ui/empty-state';
import { Badge } from '../ui/badge';
import { Field } from '../ui/form';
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

/** Average viewers per stream, the stream list, and the selected stream's viewer graph. */
export function StreamsPanel({ streams }: { streams: StreamSummary[] }) {
  const [selected, setSelected] = useState<string | null>(null);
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

  return (
    <div className="flex flex-col gap-4">
      <GlassCard className="p-5">
        <h4 className="mb-3 text-sm font-semibold text-[var(--color-fg)]">Average viewers per stream</h4>
        <BarChart
          data={chronological.map((s) => ({
            key: s.id,
            label: day(s.startedAt),
            value: s.avgViewers,
            tip: (
              <>
                <div className="text-[var(--color-fg-muted)]">{when(s.startedAt)}</div>
                <b>{fmt(s.avgViewers)}</b> avg · <b>{fmt(s.peakViewers)}</b> peak
              </>
            ),
          }))}
        />
      </GlassCard>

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

      <GlassCard className="overflow-x-auto p-0">
        <table className="w-full text-left text-sm">
          <thead className="text-xs text-[var(--color-fg-muted)]">
            <tr>
              <th className="px-4 py-2 font-medium">Stream</th>
              <th className="px-4 py-2 font-medium">Length</th>
              <th className="px-4 py-2 text-right font-medium">Avg</th>
              <th className="px-4 py-2 text-right font-medium">Peak</th>
              <th className="px-4 py-2 text-right font-medium">Chatters</th>
              <th className="px-4 py-2 text-right font-medium">Follows</th>
              <th className="px-4 py-2 text-right font-medium">Subs</th>
            </tr>
          </thead>
          <tbody>
            {streams.map((s) => (
              <tr
                key={s.id}
                onClick={() => setSelected(s.id)}
                className={`cursor-pointer border-t border-[var(--color-line-soft)] hover:bg-[var(--color-surface-sunken)] ${s.id === stream?.id ? 'bg-[var(--color-accent-soft)]' : ''}`}
              >
                <td className="max-w-[260px] px-4 py-2">
                  <div className="truncate text-[var(--color-fg-secondary)]">{s.title || 'Untitled stream'}</div>
                  <div className="text-xs text-[var(--color-fg-muted)]">{when(s.startedAt)}</div>
                </td>
                <td className="whitespace-nowrap px-4 py-2 text-[var(--color-fg-secondary)]">
                  {s.endedAt ? formatLength(s.endedAt - s.startedAt) : 'live'}
                </td>
                <td className="px-4 py-2 text-right text-[var(--color-fg-secondary)]">{fmt(s.avgViewers)}</td>
                <td className="px-4 py-2 text-right text-[var(--color-fg-secondary)]">{fmt(s.peakViewers)}</td>
                <td className="px-4 py-2 text-right text-[var(--color-fg-secondary)]">{fmt(s.chatters)}</td>
                <td className="px-4 py-2 text-right text-[var(--color-fg-secondary)]">{fmt(s.follows)}</td>
                <td className="px-4 py-2 text-right text-[var(--color-fg-secondary)]">{fmt(s.subs + s.giftedSubs)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </GlassCard>
    </div>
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
