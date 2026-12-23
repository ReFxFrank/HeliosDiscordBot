import Link from 'next/link';
import { Prisma, prisma } from '@refx/database';
import { loadTwitchPage } from '../../../../../../lib/twitch-page';
import { VIEWERS_PAGE_SIZE, formatAgo, formatWatchTime } from '../../../../../../lib/twitch-points';
import { Badge, PageHeader } from '../../../../../../components/twitch/ui';
import {
  MinecraftLinkRow,
  ResetPointsButtons,
  ViewerAdjust,
} from '../../../../../../components/twitch/points-viewers';
import { GlassCard } from '../../../../../../components/ui/glass-card';
import { inputClass } from '../../../../../../components/ui/form';
import { buttonClass } from '../../../../../../components/ui/button';
import { EmptyState } from '../../../../../../components/ui/empty-state';
import { dashboardHref, homeGuildId } from '../../../../../../lib/dashboard-paths';
import '../../../../../../components/twitch/points.css';

export const dynamic = 'force-dynamic';

const SORTS = { points: 'Points', watch: 'Watch time' } as const;
type Sort = keyof typeof SORTS;

interface UnseenLink {
  twitchUserId: string;
  twitchLogin: string;
  minecraftUuid: string;
  minecraftName: string;
}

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
  // Watch rewards belong to the homepage's server. A search finds a viewer by
  // their Minecraft name too: that's the one a player who needs help knows.
  const minecraft = id === homeGuildId();
  const matching = { contains: q, mode: 'insensitive' as const };
  const found =
    minecraft && q
      ? await prisma.minecraftLink.findMany({
          where: { guildId: id, minecraftName: matching },
          select: { twitchUserId: true },
        })
      : [];
  const where = {
    guildId: id,
    ...(q
      ? { OR: [{ login: matching }, { userId: { in: found.map((link) => link.twitchUserId) } }] }
      : {}),
  };

  const [rows, total, unseen] = await Promise.all([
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
    // Linked but never counted in chat: they have no row in the list below.
    minecraft
      ? prisma.$queryRaw<UnseenLink[]>`
          SELECT l."twitchUserId", l."twitchLogin", l."minecraftUuid", l."minecraftName"
          FROM "MinecraftLink" l
          WHERE l."guildId" = ${id}
            AND NOT EXISTS (SELECT 1 FROM "TwitchViewer" v
                            WHERE v."guildId" = l."guildId" AND v."userId" = l."twitchUserId")
          ORDER BY l."createdAt" DESC`
      : [],
  ]);
  const links = new Map(
    minecraft && rows.length > 0
      ? (
          await prisma.minecraftLink.findMany({
            where: { guildId: id, twitchUserId: { in: rows.map((row) => row.userId) } },
            select: { twitchUserId: true, minecraftUuid: true, minecraftName: true },
          })
        ).map((link) => [link.twitchUserId, link])
      : [],
  );
  const alsoLinked = unseen.filter((link) =>
    [link.twitchLogin, link.minecraftName].some((name) => name.toLowerCase().includes(q)),
  );

  // While searching, the row number isn't the leaderboard place, so look it up.
  const ranks = new Map<string, number>();
  if (q && rows.length > 0) {
    const col = sort === 'watch' ? Prisma.sql`"watchSeconds"` : Prisma.sql`"points"`;
    const places = await prisma.$queryRaw<{ userId: string; rank: number }[]>`
      SELECT v."userId",
             (SELECT COUNT(*) FROM "TwitchViewer" o
              WHERE o."guildId" = v."guildId" AND o.${col} > v.${col})::int + 1 AS rank
      FROM "TwitchViewer" v
      WHERE v."guildId" = ${id} AND v."userId" IN (${Prisma.join(rows.map((r) => r.userId))})`;
    for (const row of places) ranks.set(row.userId, row.rank);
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
    <div className="pg-viewers">
      <PageHeader title="Viewers">
        Everyone the bot has seen in chat, with their {currency} and watch time. Adjust anyone by
        hand; changes are logged under Logs → Points.
      </PageHeader>

      {!config.points.enabled && (
        <GlassCard className="p-4 text-sm text-[var(--color-fg-muted)]">
          Loyalty points are off, so nobody is earning right now. Turn them on on the{' '}
          <Link
            href={dashboardHref(id, '/twitch/points')}
            className="text-[var(--color-fg)] hover:underline"
          >
            Points page
          </Link>
          .
        </GlassCard>
      )}

      <div className="vw-bar">
        <form method="get" action={basePath} className="vw-find">
          <input
            name="q"
            defaultValue={q}
            placeholder={minecraft ? 'Twitch or Minecraft name' : 'Search by username'}
            aria-label={minecraft ? 'Search by Twitch or Minecraft name' : 'Search by username'}
            className={`${inputClass} max-w-xs`}
          />
          {sort !== 'points' && <input type="hidden" name="sort" value={sort} />}
          <button type="submit" className={buttonClass('secondary', 'md')}>
            Search
          </button>
          {q && (
            <Link
              href={sort === 'points' ? basePath : `${basePath}?sort=${sort}`}
              className={buttonClass('ghost', 'md')}
            >
              Clear
            </Link>
          )}
        </form>
        <nav className="n-seg vw-sort" aria-label="Sort by">
          {(Object.keys(SORTS) as Sort[]).map((key) => (
            <Link key={key} href={href({ sort: key })} aria-current={sort === key}>
              {key === 'points' ? `By ${currency}` : `By ${SORTS[key].toLowerCase()}`}
            </Link>
          ))}
        </nav>
      </div>

      <GlassCard className="overflow-hidden p-0">
        <div className="overflow-x-auto">
          <table className="n-table text-sm">
            <thead>
              <tr>
                <th>#</th>
                <th>Viewer</th>
                <th className="r capitalize">{currency}</th>
                <th className="r">Watch time</th>
                <th>Last seen</th>
                {minecraft && <th>Minecraft</th>}
                <th>Adjust</th>
              </tr>
            </thead>
            <tbody>
              {rows.length === 0 && (
                <tr>
                  <td colSpan={minecraft ? 7 : 6}>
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
                const link = links.get(row.userId);
                const showLogin = row.displayName.toLowerCase() !== row.login;
                return (
                  <tr key={row.userId}>
                    <td className="num whitespace-nowrap text-[var(--color-fg-muted)]">{rank}</td>
                    <td>
                      <div className="vw-who">
                        <span className="vw-face" aria-hidden>
                          {(row.displayName || row.login).slice(0, 1).toUpperCase()}
                        </span>
                        <span className="text-[var(--color-fg)]">
                          {row.displayName || row.login}
                        </span>
                        {showLogin && (
                          <span className="font-mono text-xs text-[var(--color-fg-muted)]">
                            {row.login}
                          </span>
                        )}
                        {ignored.has(row.login) && <Badge>ignored</Badge>}
                      </div>
                    </td>
                    <td className="r whitespace-nowrap tabular-nums">{fmt(row.points)}</td>
                    <td className="r whitespace-nowrap tabular-nums text-[var(--color-fg-muted)]">
                      {formatWatchTime(row.watchSeconds)}
                    </td>
                    <td className="whitespace-nowrap text-xs text-[var(--color-fg-muted)]">
                      {formatAgo(row.lastSeen.getTime(), now)}
                    </td>
                    {minecraft && (
                      <td>
                        {link && (
                          <MinecraftLinkRow
                            guildId={id}
                            userId={row.userId}
                            viewer={row.displayName || row.login}
                            player={{ uuid: link.minecraftUuid, name: link.minecraftName }}
                          />
                        )}
                      </td>
                    )}
                    <td>
                      <ViewerAdjust guildId={id} userId={row.userId} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="vw-pager">
          <span className="text-xs text-[var(--color-fg-muted)]">
            Page {fmt(Math.min(page, pages))} of {fmt(pages)} · {fmt(total)}{' '}
            {total === 1 ? 'viewer' : 'viewers'}
          </span>
          <div className="flex gap-2">
            {page > 1 ? (
              <Link href={href({ page: Math.min(page - 1, pages) })} className={pagerLink}>
                ← Previous
              </Link>
            ) : (
              <span className={pagerOff}>← Previous</span>
            )}
            {page < pages ? (
              <Link href={href({ page: page + 1 })} className={pagerLink}>
                Next →
              </Link>
            ) : (
              <span className={pagerOff}>Next →</span>
            )}
          </div>
        </div>
      </GlassCard>

      {alsoLinked.length > 0 && (
        <GlassCard className="flex flex-col gap-3 p-5">
          <div>
            <h3 className="text-sm font-semibold text-[var(--color-fg)]">
              Linked to Minecraft, not seen in chat yet
            </h3>
            <p className="text-xs text-[var(--color-fg-muted)]">
              They linked their player on the website before the bot counted any watch time for
              them.
            </p>
          </div>
          <ul className="flex flex-col gap-2">
            {alsoLinked.map((link) => (
              <li key={link.twitchUserId} className="vw-who">
                <span className="text-[var(--color-fg)]">{link.twitchLogin}</span>
                <MinecraftLinkRow
                  guildId={id}
                  userId={link.twitchUserId}
                  viewer={link.twitchLogin}
                  player={{ uuid: link.minecraftUuid, name: link.minecraftName }}
                />
              </li>
            ))}
          </ul>
        </GlassCard>
      )}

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
