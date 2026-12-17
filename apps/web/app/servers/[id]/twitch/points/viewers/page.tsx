import Link from 'next/link';
import { Prisma, prisma } from '@refx/database';
import { loadTwitchPage } from '../../../../../../lib/twitch-page';
import { VIEWERS_PAGE_SIZE, formatAgo, formatWatchTime } from '../../../../../../lib/twitch-points';
import { Badge, PageHeader } from '../../../../../../components/twitch/ui';
import {
  ResetPointsButtons,
  ViewerAdjust,
} from '../../../../../../components/twitch/points-viewers';
import { GlassCard } from '../../../../../../components/ui/glass-card';
import { inputClass } from '../../../../../../components/ui/form';
import { buttonClass } from '../../../../../../components/ui/button';
import { EmptyState } from '../../../../../../components/ui/empty-state';
import { dashboardHref } from '../../../../../../lib/dashboard-paths';

export const dynamic = 'force-dynamic';

const SORTS = { points: 'Points', watch: 'Watch time' } as const;
type Sort = keyof typeof SORTS;

const pill = (active: boolean) =>
  `rounded-full border px-3 py-1 text-xs ${active ? 'border-[var(--color-accent-line)] bg-[var(--color-accent-soft)] text-[var(--color-accent)]' : 'border-[var(--color-line)] text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]'}`;
const pagerLink = buttonClass('secondary', 'sm');
const pagerOff = buttonClass('secondary', 'sm', 'pointer-events-none opacity-50');

export default async function TwitchPointsViewersPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ q?: string; page?: string; sort?: string }>;
}) {
  const { id } = await params;
  const raw = await searchParams;
  const { config } = await loadTwitchPage(id);

  const q = (raw.q ?? '').trim().replace(/^@/, '').toLowerCase().slice(0, 25);
  const sort: Sort = raw.sort === 'watch' ? 'watch' : 'points';
  const page = Math.max(1, Number.parseInt(raw.page ?? '1', 10) || 1);
  const where = {
    guildId: id,
    ...(q ? { login: { contains: q, mode: 'insensitive' as const } } : {}),
  };

  const [rows, total] = await Promise.all([
    prisma.twitchViewer.findMany({
      where,
      orderBy:
        sort === 'watch'
          ? [{ watchSeconds: 'desc' }, { login: 'asc' }]
          : [{ points: 'desc' }, { login: 'asc' }],
      skip: (page - 1) * VIEWERS_PAGE_SIZE,
      take: VIEWERS_PAGE_SIZE,
      select: {
        userId: true,
        login: true,
        displayName: true,
        points: true,
        watchSeconds: true,
        lastSeen: true,
      },
    }),
    prisma.twitchViewer.count({ where }),
  ]);

  // While searching, the row number isn't the leaderboard place, so look it up.
  const ranks = new Map<string, number>();
  if (q && rows.length > 0) {
    const col = sort === 'watch' ? Prisma.sql`"watchSeconds"` : Prisma.sql`"points"`;
    const found = await prisma.$queryRaw<{ userId: string; rank: number }[]>`
      SELECT v."userId",
             (SELECT COUNT(*) FROM "TwitchViewer" o
              WHERE o."guildId" = v."guildId" AND o.${col} > v.${col})::int + 1 AS rank
      FROM "TwitchViewer" v
      WHERE v."guildId" = ${id} AND v."userId" IN (${Prisma.join(rows.map((r) => r.userId))})`;
    for (const row of found) ranks.set(row.userId, row.rank);
  }

  const pages = Math.max(1, Math.ceil(total / VIEWERS_PAGE_SIZE));
  const basePath = dashboardHref(id, '/twitch/points/viewers');
  const href = (next: { sort?: Sort; page?: number }) => {
    const sp = new URLSearchParams();
    if (q) sp.set('q', q);
    const s = next.sort ?? sort;
    if (s !== 'points') sp.set('sort', s);
    if ((next.page ?? 1) > 1) sp.set('page', String(next.page));
    const query = sp.toString();
    return query ? `${basePath}?${query}` : basePath;
  };
  const currency = config.points.name;
  const ignored = new Set(config.points.ignored);
  const fmt = (n: number) => n.toLocaleString('en-US');
  const now = Date.now();

  return (
    <div className="flex flex-col gap-5">
      <PageHeader title="Viewers">
        Everyone the bot has seen in chat, with their {currency} and watch time. Adjust anyone by
        hand; changes are logged under Logs → Points.
      </PageHeader>

      {!config.points.enabled && (
        <GlassCard className="p-4 text-sm text-[var(--color-fg-muted)]">
          Loyalty points are off, so nobody is earning right now. Turn them on on the{' '}
          <Link href={dashboardHref(id, '/twitch/points')} className="text-[var(--color-fg)] hover:underline">
            Points page
          </Link>
          .
        </GlassCard>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <form method="get" action={basePath} className="flex flex-wrap items-center gap-2">
          <input
            name="q"
            defaultValue={q}
            placeholder="Search by username"
            className={`${inputClass} max-w-xs`}
          />
          {sort !== 'points' && <input type="hidden" name="sort" value={sort} />}
          <button
            type="submit"
            className={buttonClass('secondary', 'md')}
          >
            Search
          </button>
          {q && (
            <Link
              href={sort === 'points' ? basePath : `${basePath}?sort=${sort}`}
              className="text-xs text-[var(--color-fg-muted)] hover:text-[var(--color-fg)]"
            >
              Clear
            </Link>
          )}
        </form>
        <div className="flex flex-wrap gap-1.5">
          {(Object.keys(SORTS) as Sort[]).map((key) => (
            <Link key={key} href={href({ sort: key })} className={pill(sort === key)}>
              {key === 'points' ? `By ${currency}` : `By ${SORTS[key].toLowerCase()}`}
            </Link>
          ))}
        </div>
      </div>

      <GlassCard className="overflow-x-auto p-0">
        <table className="w-full text-left text-sm">
          <thead className="text-xs text-[var(--color-fg-muted)]">
            <tr>
              <th className="px-4 py-2 font-medium">#</th>
              <th className="px-4 py-2 font-medium">Viewer</th>
              <th className="px-4 py-2 text-right font-medium capitalize">{currency}</th>
              <th className="px-4 py-2 text-right font-medium">Watch time</th>
              <th className="px-4 py-2 font-medium">Last seen</th>
              <th className="px-4 py-2 font-medium">Adjust</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={6}>
                  {q ? (
                    <EmptyState compact art="pad" title={`Nobody matching “${q}”.`} />
                  ) : page > 1 ? (
                    <EmptyState compact art="pad" title="Nothing on this page." />
                  ) : (
                    <EmptyState
                      title="No viewers yet."
                      description="They show up once points are on and the stream is live."
                    />
                  )}
                </td>
              </tr>
            )}
            {rows.map((row, index) => {
              const rank = ranks.get(row.userId) ?? (page - 1) * VIEWERS_PAGE_SIZE + index + 1;
              const showLogin = row.displayName.toLowerCase() !== row.login;
              return (
                <tr key={row.userId} className="border-t border-[var(--color-line-soft)] align-middle">
                  <td className="whitespace-nowrap px-4 py-2 font-mono text-xs text-[var(--color-fg-muted)]">
                    {rank}
                  </td>
                  <td className="px-4 py-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[var(--color-fg)]">{row.displayName || row.login}</span>
                      {showLogin && (
                        <span className="font-mono text-xs text-[var(--color-fg-muted)]">{row.login}</span>
                      )}
                      {ignored.has(row.login) && <Badge>ignored</Badge>}
                    </div>
                  </td>
                  <td className="whitespace-nowrap px-4 py-2 text-right tabular-nums text-[var(--color-fg-secondary)]">
                    {fmt(row.points)}
                  </td>
                  <td className="whitespace-nowrap px-4 py-2 text-right tabular-nums text-[var(--color-fg-muted)]">
                    {formatWatchTime(row.watchSeconds)}
                  </td>
                  <td className="whitespace-nowrap px-4 py-2 text-xs text-[var(--color-fg-muted)]">
                    {formatAgo(row.lastSeen.getTime(), now)}
                  </td>
                  <td className="px-4 py-2">
                    <ViewerAdjust guildId={id} userId={row.userId} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </GlassCard>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-xs text-[var(--color-fg-muted)]">
          Page {fmt(Math.min(page, pages))} of {fmt(pages)} · {fmt(total)}{' '}
          {total === 1 ? 'viewer' : 'viewers'}
        </span>
        <div className="flex gap-2">
          {page > 1 ? (
            <Link
              href={href({ page: Math.min(page - 1, pages) })}
              className={pagerLink}
            >
              ← Previous
            </Link>
          ) : (
            <span className={pagerOff}>← Previous</span>
          )}
          {page < pages ? (
            <Link
              href={href({ page: page + 1 })}
              className={pagerLink}
            >
              Next →
            </Link>
          ) : (
            <span className={pagerOff}>Next →</span>
          )}
        </div>
      </div>

      <GlassCard className="flex flex-col gap-3 p-5">
        <div>
          <h3 className="text-sm font-semibold text-[var(--color-fg)]">Danger zone</h3>
          <p className="text-xs text-[var(--color-fg-muted)]">
            Start a new season. Viewers stay listed; only their totals go back to 0.
          </p>
        </div>
        <ResetPointsButtons guildId={id} currency={currency} />
      </GlassCard>
    </div>
  );
}
