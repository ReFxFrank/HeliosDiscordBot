import Link from 'next/link';
import type { ReactNode } from 'react';
import { prisma } from '@refx/database';
import { TWITCH_FILTERS } from '@refx/shared';
import { getGuildEntities } from '../../../../../lib/discord-guild';
import { getRedis } from '../../../../../lib/redis';
import { loadTwitchPage } from '../../../../../lib/twitch-page';
import { PageHeader } from '../../../../../components/twitch/ui';
import { GlassCard } from '../../../../../components/ui/glass-card';
import { EmptyState } from '../../../../../components/ui/empty-state';
import {
  BarChart,
  HourHeatmap,
  LineChart,
  StackedBarChart,
} from '../../../../../components/twitch/analytics-charts';
import { formatLength } from '../../../../../lib/analytics-format';
import {
  RecapSettings,
  StreamsPanel,
  type StreamSummary,
} from '../../../../../components/twitch/analytics-panels';
import { dashboardHref } from '../../../../../lib/dashboard-paths';

export const dynamic = 'force-dynamic';

const RANGES = [7, 30, 90, 365] as const;
const RANGE_LABELS: Record<number, string> = {
  7: '7 days',
  30: '30 days',
  90: '90 days',
  365: '1 year',
};
const DAY_MS = 86_400_000;
const MOD_SERIES = ['Spam filters', 'Blocked terms', 'Nukes'];
const FILTER_TITLES = new Map<string, string>(TWITCH_FILTERS.map((f) => [f.key, f.title]));

const fmt = (value: number) => value.toLocaleString('en-US');
const dayKey = (at: number) => new Date(at).toISOString().slice(0, 10);
const dayLabel = (key: string) =>
  new Date(`${key}T00:00:00Z`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });

function sourceLabel(source: string): string {
  if (source.startsWith('filter:'))
    return `Spam filter: ${FILTER_TITLES.get(source.slice(7)) ?? source.slice(7)}`;
  if (source === 'blocked_term') return 'Blocked terms';
  if (source === 'nuke') return 'Nukes';
  return source;
}

function seriesIndex(source: string): number {
  if (source.startsWith('filter:')) return 0;
  if (source === 'blocked_term') return 1;
  return 2;
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <GlassCard className="flex flex-col gap-0.5 p-4">
      <span className="text-xs text-[var(--color-fg-muted)]">{label}</span>
      <span className="text-2xl font-semibold tabular-nums text-[var(--color-fg)]">{value}</span>
      {sub && <span className="text-xs text-[var(--color-fg-muted)]">{sub}</span>}
    </GlassCard>
  );
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <div>
        <h3 className="text-base font-semibold text-[var(--color-fg)]">{title}</h3>
        {hint && <p className="text-xs text-[var(--color-fg-muted)]">{hint}</p>}
      </div>
      {children}
    </section>
  );
}

export default async function TwitchAnalyticsPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ range?: string }>;
}) {
  const { id } = await params;
  const { range: rawRange } = await searchParams;
  const range = RANGES.find((r) => String(r) === rawRange) ?? 30;
  const { config } = await loadTwitchPage(id);

  const now = Date.now();
  const fromKey = dayKey(now - (range - 1) * DAY_MS);
  const from = new Date(`${fromKey}T00:00:00Z`);
  // The moderation log predates analytics; start "most moderated" when counting
  // began (first chatter seen) so it agrees with the moderation totals.
  const firstSeen = await prisma.twitchChatter.findFirst({
    where: { guildId: id },
    orderBy: { firstSeen: 'asc' },
    select: { firstSeen: true },
  });
  const modLogFrom = new Date(
    Math.max(from.getTime(), now - 30 * DAY_MS, firstSeen?.firstSeen.getTime() ?? now),
  );

  const [
    streamRows,
    dailyRows,
    hourRows,
    modRows,
    uniqueRow,
    newChatters,
    topChatters,
    offenders,
    entities,
    priorFollowers,
  ] = await Promise.all([
    prisma.twitchStream.findMany({
      where: { guildId: id, startedAt: { gte: from } },
      orderBy: { startedAt: 'desc' },
    }),
    prisma.twitchDailyStat.findMany({
      where: { guildId: id, day: { gte: from } },
      orderBy: { day: 'asc' },
    }),
    prisma.twitchChatHour.findMany({
      where: { guildId: id, hour: { gte: from } },
      select: { hour: true, messages: true },
    }),
    prisma.twitchModDaily.findMany({ where: { guildId: id, day: { gte: from } } }),
    prisma.$queryRaw<{ n: number }[]>`
        SELECT COUNT(DISTINCT "userId")::int AS n FROM "TwitchChatterDay"
        WHERE "guildId" = ${id} AND "day" >= ${fromKey}::date`,
    prisma.twitchChatter.count({ where: { guildId: id, firstSeen: { gte: from } } }),
    prisma.$queryRaw<{ userId: string; login: string; messages: number; days: number }[]>`
        SELECT "userId", MAX("login") AS login, SUM("messages")::int AS messages, COUNT(*)::int AS days
        FROM "TwitchChatterDay"
        WHERE "guildId" = ${id} AND "day" >= ${fromKey}::date
        GROUP BY "userId" ORDER BY messages DESC LIMIT 10`,
    prisma.twitchModLog.groupBy({
      by: ['userLogin'],
      where: {
        guildId: id,
        kind: { in: ['filter', 'blocked_term'] },
        action: { in: ['delete', 'timeout', 'ban', 'warning'] },
        userLogin: { not: null },
        createdAt: { gte: modLogFrom },
        // Skip actions Twitch refused (logged with done: false).
        NOT: { data: { path: ['done'], equals: false } },
      },
      _count: { _all: true },
      orderBy: { _count: { userLogin: 'desc' } },
      take: 10,
    }),
    getGuildEntities(id),
    // Follower total before the range starts, so "+N this period" includes day one.
    prisma.twitchDailyStat.findFirst({
      where: { guildId: id, day: { lt: from }, followers: { not: null } },
      orderBy: { day: 'desc' },
      select: { followers: true },
    }),
  ]);

  // ── Streams ──
  // Chatters are totalled when a stream ends; while live, read the running set.
  const liveChatters = new Map<string, number>();
  for (const s of streamRows.filter((row) => !row.endedAt)) {
    const n = await getRedis()
      .scard(`twitchanalytics:chatters:${s.id}`)
      .catch(() => null);
    if (n !== null) liveChatters.set(s.id, n);
  }
  const streams: StreamSummary[] = streamRows.map((s) => ({
    id: s.id,
    startedAt: s.startedAt.getTime(),
    endedAt: s.endedAt?.getTime() ?? null,
    title: s.title,
    categories: ((s.categories as { name: string }[] | null) ?? [])
      .map((c) => c.name)
      .filter((name, i, all) => all.indexOf(name) === i),
    avgViewers: s.avgViewers,
    peakViewers: s.peakViewers,
    messages: s.messages,
    chatters: liveChatters.get(s.id) ?? s.chatters,
    follows: s.follows,
    subs: s.subs,
    giftedSubs: s.giftedSubs,
    bits: s.bits,
    raids: s.raids,
    modActions: s.modActions,
    samples: (s.samples as [number, number][] | null) ?? [],
  }));
  const durations = streams.map((s) => (s.endedAt ?? now) - s.startedAt);
  const liveMs = durations.reduce((a, b) => a + b, 0);
  const weightedAvg =
    liveMs > 0
      ? Math.round(
          streams.reduce((sum, s, i) => sum + s.avgViewers * (durations[i] ?? 0), 0) / liveMs,
        )
      : 0;
  const peak = Math.max(0, ...streams.map((s) => s.peakViewers));

  // ── Days (filled so empty days show as zero) ──
  const days: string[] = [];
  for (let t = from.getTime(); t <= now; t += DAY_MS) days.push(dayKey(t));
  const byDay = new Map(dailyRows.map((d) => [d.day.toISOString().slice(0, 10), d]));
  const total = (
    key: 'messages' | 'follows' | 'subs' | 'giftedSubs' | 'bits' | 'raids' | 'raidViewers',
  ) => dailyRows.reduce((sum, d) => sum + d[key], 0);
  const unique = uniqueRow[0]?.n ?? 0;
  const followerPoints = dailyRows
    .filter((d) => d.followers !== null)
    .map((d) => ({ t: d.day.getTime(), v: d.followers! }));
  const subPoints = dailyRows
    .filter((d) => d.subscribers !== null)
    .map((d) => ({ t: d.day.getTime(), v: d.subscribers! }));
  const lastFollowers = followerPoints[followerPoints.length - 1]?.v;
  // Baseline: the last total before the range, else the first day in it.
  const baseline =
    priorFollowers?.followers ?? (followerPoints.length >= 2 ? followerPoints[0]!.v : undefined);
  const followerChange =
    lastFollowers !== undefined && baseline !== undefined ? lastFollowers - baseline : null;

  // ── Moderation ──
  const modByDay = new Map<string, number[]>();
  const modBySource = new Map<string, { total: number; actions: Map<string, number> }>();
  for (const row of modRows) {
    const key = row.day.toISOString().slice(0, 10);
    const values = modByDay.get(key) ?? [0, 0, 0];
    values[seriesIndex(row.source)]! += row.count;
    modByDay.set(key, values);
    const entry = modBySource.get(row.source) ?? { total: 0, actions: new Map<string, number>() };
    entry.total += row.count;
    entry.actions.set(row.action, (entry.actions.get(row.action) ?? 0) + row.count);
    modBySource.set(row.source, entry);
  }
  const modTotal = modRows.reduce((sum, r) => sum + r.count, 0);
  const timeouts = modRows.filter((r) => r.action === 'timeout').reduce((s, r) => s + r.count, 0);
  const bans = modRows.filter((r) => r.action === 'ban').reduce((s, r) => s + r.count, 0);

  const hasAnyData = streamRows.length > 0 || dailyRows.length > 0 || modRows.length > 0;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Analytics">
        {config.channel ? (
          <>
            How <span className="font-mono text-[var(--color-fg-secondary)]">{config.channel}</span>’s streams, chat
            and community are doing. Counting started when the bot joined; Twitch doesn’t share
            older history.
          </>
        ) : (
          'Set the Twitch channel on the Overview page to start collecting analytics.'
        )}
      </PageHeader>

      <div className="flex flex-wrap gap-1.5">
        {RANGES.map((r) => (
          <Link
            key={r}
            href={dashboardHref(id, `/twitch/analytics${r === 30 ? '' : `?range=${r}`}`)}
            className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${range === r ? 'border-[var(--color-accent-line)] bg-[var(--color-accent-soft)] text-[var(--color-accent)]' : 'border-[var(--color-line)] text-[var(--color-fg-muted)] hover:border-[var(--color-line-strong)] hover:text-[var(--color-fg)]'}`}
          >
            {RANGE_LABELS[r]}
          </Link>
        ))}
      </div>

      {!hasAnyData && (
        <GlassCard>
          <EmptyState
            title="Nothing collected for this period yet"
            description="Chat activity shows up within a minute of the first message, and stream stats from the next time the channel goes live."
          />
        </GlassCard>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Streams" value={fmt(streams.length)} sub={`${formatLength(liveMs)} live`} />
        <Stat label="Average viewers" value={fmt(weightedAvg)} sub={`peak ${fmt(peak)}`} />
        <Stat
          label="Chat messages"
          value={fmt(total('messages'))}
          sub={`${fmt(unique)} chatters`}
        />
        <Stat
          label="New followers"
          value={fmt(total('follows'))}
          sub={`${fmt(total('subs') + total('giftedSubs'))} subs · ${fmt(total('bits'))} bits`}
        />
      </div>

      <Section
        title="Streams"
        hint="Viewers are sampled every 5 minutes while live. Pick a stream for its viewer graph."
      >
        <StreamsPanel streams={streams} />
      </Section>

      <Section title="Chat activity">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label="Messages" value={fmt(total('messages'))} />
          <Stat label="Unique chatters" value={fmt(unique)} />
          <Stat label="New chatters" value={fmt(newChatters)} sub="first message ever" />
          <Stat label="Returning chatters" value={fmt(Math.max(unique - newChatters, 0))} />
        </div>
        <GlassCard className="p-5">
          <h4 className="mb-3 text-sm font-semibold text-[var(--color-fg)]">Messages per day</h4>
          <BarChart
            data={days.map((d) => {
              const row = byDay.get(d);
              return {
                key: d,
                label: dayLabel(d),
                value: row?.messages ?? 0,
                tip: (
                  <>
                    <div className="text-[var(--color-fg-muted)]">{dayLabel(d)}</div>
                    <b>{fmt(row?.messages ?? 0)}</b> messages · <b>{fmt(row?.chatters ?? 0)}</b>{' '}
                    chatters
                  </>
                ),
              };
            })}
            empty="No chat yet."
          />
        </GlassCard>
        <div className="grid gap-4 lg:grid-cols-2">
          <GlassCard className="p-5">
            <h4 className="mb-3 text-sm font-semibold text-[var(--color-fg)]">Busiest hours</h4>
            <HourHeatmap hours={hourRows.map((h) => [h.hour.getTime(), h.messages])} />
          </GlassCard>
          <GlassCard className="overflow-x-auto p-0">
            <h4 className="px-5 pt-4 text-sm font-semibold text-[var(--color-fg)]">Top chatters</h4>
            <table className="mt-2 w-full text-left text-sm">
              <thead className="text-xs text-[var(--color-fg-muted)]">
                <tr>
                  <th className="px-5 py-2 font-medium">Chatter</th>
                  <th className="px-5 py-2 text-right font-medium">Messages</th>
                  <th className="px-5 py-2 text-right font-medium">Days active</th>
                </tr>
              </thead>
              <tbody>
                {topChatters.length === 0 && (
                  <tr>
                    <td colSpan={3} className="px-5 py-6 text-center text-[var(--color-fg-muted)]">
                      No chat yet.
                    </td>
                  </tr>
                )}
                {topChatters.map((c, i) => (
                  <tr key={c.userId} className="border-t border-[var(--color-line-soft)]">
                    <td className="px-5 py-2 font-mono text-xs text-[var(--color-fg-secondary)]">
                      <span className="mr-2 text-[var(--color-fg-subtle)]">{i + 1}</span>
                      {c.login}
                    </td>
                    <td className="px-5 py-2 text-right tabular-nums text-[var(--color-fg-secondary)]">
                      {fmt(c.messages)}
                    </td>
                    <td className="px-5 py-2 text-right tabular-nums text-[var(--color-fg-muted)]">
                      {fmt(c.days)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </GlassCard>
        </div>
      </Section>

      <Section title="Growth & support">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat
            label="Followers"
            value={followerPoints.length ? fmt(followerPoints[followerPoints.length - 1]!.v) : '—'}
            sub={
              followerChange !== null
                ? `${followerChange >= 0 ? '+' : ''}${fmt(followerChange)} this period`
                : undefined
            }
          />
          <Stat
            label="Subscribers"
            value={subPoints.length ? fmt(subPoints[subPoints.length - 1]!.v) : '—'}
            sub={subPoints.length ? undefined : 'needs the streamer’s account connected'}
          />
          <Stat
            label="Subs & resubs"
            value={fmt(total('subs'))}
            sub={`plus ${fmt(total('giftedSubs'))} gifted`}
          />
          <Stat
            label="Raids received"
            value={fmt(total('raids'))}
            sub={`${fmt(total('raidViewers'))} viewers brought · ${fmt(total('bits'))} bits`}
          />
        </div>
        <div className="grid gap-4 lg:grid-cols-2">
          <GlassCard className="p-5">
            <h4 className="mb-3 text-sm font-semibold text-[var(--color-fg)]">Follower count</h4>
            <LineChart
              points={followerPoints}
              unit="followers"
              timeFormat="date"
              zeroBased={false}
              empty="Follower totals are recorded hourly; the line appears after the second day."
            />
          </GlassCard>
          <GlassCard className="p-5">
            <h4 className="mb-3 text-sm font-semibold text-[var(--color-fg)]">New followers per day</h4>
            <BarChart
              data={days.map((d) => {
                const row = byDay.get(d);
                return {
                  key: d,
                  label: dayLabel(d),
                  value: row?.follows ?? 0,
                  tip: (
                    <>
                      <div className="text-[var(--color-fg-muted)]">{dayLabel(d)}</div>
                      <b>{fmt(row?.follows ?? 0)}</b> follows ·{' '}
                      <b>{fmt((row?.subs ?? 0) + (row?.giftedSubs ?? 0))}</b> subs
                      {row?.bits ? (
                        <>
                          {' '}
                          · <b>{fmt(row.bits)}</b> bits
                        </>
                      ) : null}
                    </>
                  ),
                };
              })}
              empty="No new followers yet."
            />
          </GlassCard>
        </div>
      </Section>

      <Section
        title="Moderation"
        hint="What the bot did on its own: spam filters, blocked terms and nukes."
      >
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat label="Actions" value={fmt(modTotal)} />
          <Stat label="Timeouts" value={fmt(timeouts)} />
          <Stat label="Bans" value={fmt(bans)} />
          <Stat
            label="Per 1,000 messages"
            value={
              total('messages') > 0
                ? (Math.round((modTotal / total('messages')) * 10_000) / 10).toString()
                : '—'
            }
          />
        </div>
        <GlassCard className="p-5">
          <h4 className="mb-3 text-sm font-semibold text-[var(--color-fg)]">Actions per day</h4>
          <StackedBarChart
            series={MOD_SERIES}
            data={days.map((d) => ({
              key: d,
              label: dayLabel(d),
              title: dayLabel(d),
              values: modByDay.get(d) ?? [0, 0, 0],
            }))}
            empty="The bot hasn’t had to step in yet."
          />
        </GlassCard>
        <div className="grid gap-4 lg:grid-cols-2">
          <GlassCard className="overflow-x-auto p-0">
            <h4 className="px-5 pt-4 text-sm font-semibold text-[var(--color-fg)]">By rule</h4>
            <table className="mt-2 w-full text-left text-sm">
              <tbody>
                {modBySource.size === 0 && (
                  <tr>
                    <td className="px-5 py-6 text-center text-[var(--color-fg-muted)]">Nothing yet.</td>
                  </tr>
                )}
                {[...modBySource.entries()]
                  .sort((a, b) => b[1].total - a[1].total)
                  .map(([source, entry]) => (
                    <tr key={source} className="border-t border-[var(--color-line-soft)]">
                      <td className="px-5 py-2 text-[var(--color-fg-secondary)]">{sourceLabel(source)}</td>
                      <td className="px-5 py-2 text-xs text-[var(--color-fg-muted)]">
                        {[...entry.actions.entries()].map(([a, c]) => `${fmt(c)} ${a}`).join(' · ')}
                      </td>
                      <td className="px-5 py-2 text-right tabular-nums text-[var(--color-fg-secondary)]">
                        {fmt(entry.total)}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </GlassCard>
          <GlassCard className="overflow-x-auto p-0">
            <h4 className="px-5 pt-4 text-sm font-semibold text-[var(--color-fg)]">
              Most moderated chatters{' '}
              <span className="font-normal text-[var(--color-fg-muted)]">(last 30 days max)</span>
            </h4>
            <table className="mt-2 w-full text-left text-sm">
              <tbody>
                {offenders.length === 0 && (
                  <tr>
                    <td className="px-5 py-6 text-center text-[var(--color-fg-muted)]">Nobody yet.</td>
                  </tr>
                )}
                {offenders.map((o) => (
                  <tr key={o.userLogin} className="border-t border-[var(--color-line-soft)]">
                    <td className="px-5 py-2 font-mono text-xs text-[var(--color-fg-secondary)]">{o.userLogin}</td>
                    <td className="px-5 py-2 text-right tabular-nums text-[var(--color-fg-secondary)]">
                      {fmt(o._count._all)} action{o._count._all === 1 ? '' : 's'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </GlassCard>
        </div>
      </Section>

      <RecapSettings guildId={id} initial={config.analytics} channels={entities.channels} />
    </div>
  );
}
