import Link from 'next/link';
import { prisma } from '@refx/database';
import { TWITCH_FILTERS } from '@refx/shared';
import { getGuildEntities } from '../../../../../lib/discord-guild';
import { getRedis } from '../../../../../lib/redis';
import { loadTwitchPage } from '../../../../../lib/twitch-page';
import { PageHeader } from '../../../../../components/ui/page-header';
import { GlassCard } from '../../../../../components/ui/glass-card';
import { EmptyState } from '../../../../../components/ui/empty-state';
import { HourHeatmap, StackedBarChart } from '../../../../../components/twitch/analytics-charts';
import {
  DayByDay,
  RecapSettings,
  StreamsPanel,
  type StreamSummary,
} from '../../../../../components/twitch/analytics-panels';
import { dashboardHref } from '../../../../../lib/dashboard-paths';
import '../../../../../components/twitch/analytics.css';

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

  const dayRows = days.map((d) => {
    const row = byDay.get(d);
    return {
      key: d,
      label: dayLabel(d),
      messages: row?.messages ?? 0,
      chatters: row?.chatters ?? 0,
      follows: row?.follows ?? 0,
      subs: (row?.subs ?? 0) + (row?.giftedSubs ?? 0),
      bits: row?.bits ?? 0,
    };
  });
  const lastSubs = subPoints[subPoints.length - 1]?.v;
  const mostMessages = topChatters[0]?.messages ?? 1;

  return (
    <div className="pg-analytics flex flex-col gap-6">
      <PageHeader
        title="Analytics"
        description={
          config.channel ? (
            <>
              How {config.channel}’s streams, chat and community are doing. Counting started when
              the bot joined; Twitch doesn’t share older history.
            </>
          ) : (
            'Set the Twitch channel on the Overview page to start collecting analytics.'
          )
        }
        actions={
          <nav className="n-seg ranges" aria-label="How far back">
            {RANGES.map((r) => (
              <Link
                key={r}
                href={dashboardHref(id, `/twitch/analytics${r === 30 ? '' : `?range=${r}`}`)}
                aria-current={range === r ? 'page' : undefined}
              >
                {RANGE_LABELS[r]}
              </Link>
            ))}
          </nav>
        }
      />

      {!hasAnyData && (
        <GlassCard>
          <EmptyState
            title="Nothing collected for this period yet"
            description="Chat activity shows up within a minute of the first message, and stream stats from the next time the channel goes live."
          />
        </GlassCard>
      )}

      <section aria-label="Streams">
        <StreamsPanel streams={streams} summary={{ average: weightedAvg, peak, liveMs }} />
      </section>

      <div className="duo">
        <section className="n-card" data-in="rise" aria-label="When chat is busiest">
          <div className="n-card-h">
            <h3 className="n-h2">When chat is busiest</h3>
          </div>
          <div className="busy-in">
            <HourHeatmap hours={hourRows.map((h) => [h.hour.getTime(), h.messages])} />
          </div>
        </section>
        <section className="n-card" data-in="rise" aria-label="Top chatters">
          <div className="n-card-h">
            <h3 className="n-h2">Top chatters</h3>
            <span className="n-hint">Last {RANGE_LABELS[range]}</span>
          </div>
          {topChatters.length === 0 ? (
            <EmptyState compact art="pad" title="No chat yet." />
          ) : (
            <table className="n-table chat-t text-sm">
              <thead>
                <tr>
                  <th>Chatter</th>
                  <th className="r">Messages</th>
                  <th className="r">Days</th>
                </tr>
              </thead>
              <tbody>
                {topChatters.map((c) => (
                  <tr key={c.userId}>
                    <td className="who">
                      <span className="cut">{c.login}</span>
                      <span
                        className="bar"
                        data-in="grow"
                        style={{ width: `${(c.messages / mostMessages) * 100}%` }}
                      />
                    </td>
                    <td className="r">{fmt(c.messages)}</td>
                    <td className="r">{fmt(c.days)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>

      <DayByDay
        days={dayRows}
        followers={followerPoints}
        facts={{
          messages: [
            { label: 'Messages', value: fmt(total('messages')) },
            { label: 'Unique chatters', value: fmt(unique) },
            { label: 'New chatters', value: fmt(newChatters), sub: 'First message ever' },
            { label: 'Returning chatters', value: fmt(Math.max(unique - newChatters, 0)) },
          ],
          follows: [
            { label: 'New followers', value: fmt(total('follows')) },
            {
              label: 'Subs and resubs',
              value: fmt(total('subs')),
              sub: `plus ${fmt(total('giftedSubs'))} gifted`,
            },
            { label: 'Bits', value: fmt(total('bits')) },
            {
              label: 'Raids received',
              value: fmt(total('raids')),
              sub: `${fmt(total('raidViewers'))} viewers brought`,
            },
          ],
          followers: [
            {
              label: 'Followers',
              value: lastFollowers === undefined ? '—' : fmt(lastFollowers),
              sub:
                followerChange === null
                  ? undefined
                  : `${followerChange >= 0 ? '+' : ''}${fmt(followerChange)} this period`,
            },
            {
              label: 'Subscribers',
              value: lastSubs === undefined ? '—' : fmt(lastSubs),
              sub: lastSubs === undefined ? 'Needs the streamer’s account connected' : undefined,
            },
          ],
        }}
      />

      <section className="n-card" data-in="rise" aria-label="Moderation">
        <div className="n-card-h">
          <h3 className="n-h2">What the bot stepped in on</h3>
          <span className="n-hint">On its own: spam filters, blocked terms and nukes</span>
        </div>
        <div className="guard">
          <div className="flex flex-col gap-4">
            <p className="guard-say">
              {fmt(modTotal)} {modTotal === 1 ? 'action' : 'actions'}
              {total('messages') > 0
                ? `, about ${Math.round((modTotal / total('messages')) * 10_000) / 10} in every 1,000 messages`
                : ''}
              . {fmt(timeouts)} {timeouts === 1 ? 'timeout' : 'timeouts'} and {fmt(bans)}{' '}
              {bans === 1 ? 'ban' : 'bans'}.
            </p>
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
            <h4 className="n-h3">Most moderated, last 30 days at most</h4>
            {offenders.length === 0 ? (
              <p className="n-hint">Nobody yet.</p>
            ) : (
              <p className="naughty">
                {offenders.map((o) => (
                  <span key={o.userLogin}>
                    {o.userLogin}, {fmt(o._count._all)} action{o._count._all === 1 ? '' : 's'}
                  </span>
                ))}
              </p>
            )}
          </div>
          <div>
            <h4 className="n-h3 mb-2">By rule</h4>
            {modBySource.size === 0 && <p className="n-hint">Nothing yet.</p>}
            {[...modBySource.entries()]
              .sort((a, b) => b[1].total - a[1].total)
              .map(([source, entry]) => (
                <p key={source} className="rule">
                  <b>{sourceLabel(source)}</b>
                  <span className="tabular-nums">{fmt(entry.total)}</span>
                  <small>
                    {[...entry.actions.entries()].map(([a, c]) => `${fmt(c)} ${a}`).join(' · ')}
                  </small>
                </p>
              ))}
          </div>
        </div>
      </section>

      <RecapSettings guildId={id} initial={config.analytics} channels={entities.channels} />
    </div>
  );
}
