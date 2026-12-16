import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Crown, ExternalLink, Trophy } from 'lucide-react';
import { BRAND, twitchChatConfigSchema, viewerSiteOpen, viewerTtsOpen } from '@refx/shared';
import { prisma } from '@refx/database';
import { guildIconUrl } from '../../../../lib/discord';
import { formatWatchTime } from '../../../../lib/twitch-points';
import { getTwitchAvatars, twitchAvatarAtSize } from '../../../../lib/twitch-avatars';
import { BrandMark } from '../../../../components/ui/brand-mark';
import { publicPageAllowed } from '../../../../lib/public-rate-limit';
import { SlowDown } from '../../slow-down';
import { FrogField, PerchedFrog } from '../../../../components/twitch/leaderboard/frog-field';
import { TwitchAvatar } from '../../../../components/twitch/leaderboard/twitch-avatar';
import { nunito, publicTheme } from '../../../../components/twitch/public-theme';
import './leaderboard.css';

export const dynamic = 'force-dynamic';

/** Twitch logins are 1–25 letters, digits or underscores. */
const TWITCH_LOGIN = /^[a-z0-9_]{1,25}$/i;

interface ViewerRow {
  userId: string;
  login: string;
  displayName: string;
  points: number;
  watchSeconds: number;
}

type Sort = 'points' | 'watch';

/**
 * The server and its Twitch settings, only when the board is public (a
 * channel is linked, points are on and the board is public). Anything else
 * is a plain 404 that names nothing, so this page can't be used to find out
 * which servers use the bot or what a private server is called.
 */
async function loadPublicBoard(guildId: string) {
  if (!/^\d{5,25}$/.test(guildId)) return null;
  const [guild, configRow] = await Promise.all([
    prisma.guild.findUnique({
      where: { id: guildId },
      select: { id: true, name: true, icon: true },
    }),
    prisma.guildModuleConfig.findUnique({
      where: { guildId_module: { guildId, module: 'TWITCH_CHAT' } },
      select: { config: true },
    }),
  ]);
  if (!guild) return null;
  const parsed = twitchChatConfigSchema.safeParse(configRow?.config ?? {});
  const config = parsed.success ? parsed.data : null;
  if (!config?.channel || !config.points.enabled || !config.points.publicLeaderboard) return null;
  return { guild, config, channel: config.channel };
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ guildId: string }>;
}): Promise<Metadata> {
  const { guildId } = await params;
  if (!(await publicPageAllowed('leaderboard'))) {
    return { title: 'Twitch Leaderboard', robots: { index: false } };
  }
  const board = await loadPublicBoard(guildId);
  if (!board) return { title: 'Twitch Leaderboard', robots: { index: false } };
  const name = board.guild.name ?? 'Server';
  return {
    title: `${name} Twitch Leaderboard`,
    description: `The Twitch points leaderboard for ${name}, powered by ${BRAND.name}.`,
  };
}

/** Name, stats and profile link for one viewer, ready to render. */
interface ViewerView {
  key: string;
  rank: number;
  name: string;
  login: string;
  showLogin: boolean;
  href: string | null;
  avatar: string | null;
  /** The stat the board is sorted by ("110" + "Ribbits" / "55m" + ""). */
  primaryValue: string;
  primaryUnit: string;
  /** Table cells: bare values, the column header carries the unit. */
  pointsCell: string;
  watchCell: string;
  /** The other stat as a caption ("55m watched" / "110 Ribbits"). */
  caption: string;
}

function toView(
  row: ViewerRow,
  index: number,
  sort: Sort,
  currency: string,
  avatar: string | undefined,
): ViewerView {
  const name = row.displayName.trim() || row.login;
  const pointsCell = row.points.toLocaleString('en-US');
  const points = `${pointsCell} ${currency}`;
  const watch = formatWatchTime(row.watchSeconds);
  return {
    key: row.userId,
    rank: index + 1,
    name,
    login: row.login,
    showLogin: name.toLowerCase() !== row.login.toLowerCase(),
    href: TWITCH_LOGIN.test(row.login)
      ? `https://twitch.tv/${encodeURIComponent(row.login.toLowerCase())}`
      : null,
    avatar: avatar ?? null,
    primaryValue: sort === 'watch' ? watch : pointsCell,
    primaryUnit: sort === 'watch' ? '' : currency,
    pointsCell,
    watchCell: watch,
    caption: sort === 'watch' ? points : `${watch} watched`,
  };
}

/**
 * Avatar + name (+ login when it differs), linked to the viewer's Twitch
 * profile in a new tab. Plain text for a login Twitch wouldn't accept.
 */
function ViewerIdentity({
  viewer,
  size,
  eager = false,
  extra,
}: {
  viewer: ViewerView;
  size: number;
  eager?: boolean;
  extra?: ReactNode;
}) {
  const avatarSrc = viewer.avatar ? twitchAvatarAtSize(viewer.avatar, size > 50 ? 150 : 70) : null;
  const body = (
    <>
      <TwitchAvatar src={avatarSrc} name={viewer.name} size={size} eager={eager} />
      <span className="tlb-user-text min-w-0">
        <span className="tlb-name-line flex min-w-0 items-center gap-1.5">
          <span className="tlb-name">{viewer.name}</span>
          {viewer.href && <ExternalLink aria-hidden className="tlb-ext" />}
        </span>
        {viewer.showLogin && <span className="tlb-login">{viewer.login}</span>}
        {extra}
      </span>
    </>
  );
  if (!viewer.href) return <span className="tlb-user">{body}</span>;
  return (
    <a href={viewer.href} target="_blank" rel="noopener noreferrer" className="tlb-user">
      {body}
      <span className="sr-only"> (Twitch profile, opens in a new tab)</span>
    </a>
  );
}

function Podium({ viewers }: { viewers: ViewerView[] }) {
  return (
    <ol className="tlb-podium" aria-label="Top three">
      {viewers.map((viewer) => (
        <li key={viewer.key} className="tlb-panel tlb-podium-card" data-rank={viewer.rank}>
          {viewer.rank === 1 && <Crown aria-hidden className="tlb-crown" />}
          <span className="tlb-medal">
            <span className="sr-only">Rank </span>
            {viewer.rank}
          </span>
          <ViewerIdentity viewer={viewer} size={viewer.rank === 1 ? 72 : 56} eager />
          <span className="tlb-podium-stats">
            <span className="tlb-podium-primary">
              {viewer.primaryValue} <span className="tlb-podium-unit">{viewer.primaryUnit}</span>
            </span>
            <span className="tlb-podium-secondary">{viewer.caption}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}

function Board({
  viewers,
  sort,
  currency,
}: {
  viewers: ViewerView[];
  sort: Sort;
  currency: string;
}) {
  const primaryLabel = sort === 'watch' ? 'Watch time' : currency;
  const secondaryLabel = sort === 'watch' ? currency : 'Watch time';
  return (
    <section className="tlb-panel tlb-board" aria-label={`Ranks ${viewers[0]?.rank} and below`}>
      <div className="tlb-head" aria-hidden>
        <span className="text-center">#</span>
        <span>Viewer</span>
        <span className="text-right">{primaryLabel}</span>
        <span className="tlb-wide text-right">{secondaryLabel}</span>
      </div>
      <ol className="tlb-list" start={viewers[0]?.rank}>
        {viewers.map((viewer) => (
          <li key={viewer.key} className="tlb-row">
            <span className="tlb-rank">
              <span className="sr-only">Rank </span>
              {viewer.rank}
            </span>
            <ViewerIdentity
              viewer={viewer}
              size={36}
              extra={<span className="tlb-sub-stat tlb-narrow">{viewer.caption}</span>}
            />
            <span className="tlb-num tlb-num-primary">
              {sort === 'watch' ? viewer.watchCell : viewer.pointsCell}
              <span className="sr-only">{sort === 'watch' ? ' watched' : ` ${currency}`}</span>
            </span>
            <span className="tlb-num tlb-num-secondary tlb-wide">
              {sort === 'watch' ? viewer.pointsCell : viewer.watchCell}
              <span className="sr-only">{sort === 'watch' ? ` ${currency}` : ' watched'}</span>
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

export default async function PublicTwitchLeaderboardPage({
  params,
  searchParams,
}: {
  params: Promise<{ guildId: string }>;
  searchParams: Promise<{ sort?: string }>;
}) {
  const { guildId } = await params;
  const sort: Sort = (await searchParams).sort === 'watch' ? 'watch' : 'points';
  if (!(await publicPageAllowed('leaderboard'))) return <SlowDown />;
  const board = await loadPublicBoard(guildId);
  if (!board) notFound();
  const { guild, config, channel } = board;
  const currency = config.points.name;
  const theme = publicTheme(channel);

  const rows: ViewerRow[] = await prisma.twitchViewer.findMany({
    where: {
      guildId,
      ...(sort === 'watch' ? { watchSeconds: { gt: 0 } } : { points: { gt: 0 } }),
      login: { notIn: config.points.ignored },
    },
    orderBy:
      sort === 'watch'
        ? [{ watchSeconds: 'desc' }, { login: 'asc' }]
        : [{ points: 'desc' }, { login: 'asc' }],
    take: 100,
    select: {
      userId: true,
      login: true,
      displayName: true,
      points: true,
      watchSeconds: true,
    },
  });

  const avatars = await getTwitchAvatars(rows.map((row) => row.userId));
  const viewers = rows.map((row, index) =>
    toView(row, index, sort, currency, avatars.get(row.userId)),
  );
  const podium = viewers.slice(0, 3);
  const rest = viewers.slice(3);

  const iconUrl = guildIconUrl(guild.id, guild.icon, 128);
  const base = `/leaderboard/${guildId}/twitch`;
  const guildName = guild.name ?? 'Server';

  return (
    <div className={`tlb ${nunito.variable}`} data-theme={theme}>
      <div className="tlb-backdrop" aria-hidden />
      {theme === 'froggo' && <FrogField />}

      <div className="tlb-shell">
        <header className="tlb-topbar">
          <span className="tlb-brand">
            <BrandMark size={26} />
            <span className="truncate">{BRAND.name}</span>
          </span>
          <span className="tlb-community">{BRAND.community}</span>
        </header>

        <main className="tlb-main">
          <div className="tlb-panel tlb-hero">
            {theme === 'froggo' && <PerchedFrog />}
            {iconUrl ? (
              <img src={iconUrl} alt="" aria-hidden className="tlb-hero-icon" />
            ) : (
              <span aria-hidden className="tlb-hero-icon tlb-hero-icon-fallback">
                {guildName.slice(0, 2).toUpperCase()}
              </span>
            )}
            <div className="min-w-0">
              <p className="tlb-eyebrow">
                <Trophy aria-hidden className="h-3.5 w-3.5" />
                Twitch leaderboard
              </p>
              <h1 className="tlb-title">
                {guildName}
                <span className="sr-only"> Twitch leaderboard</span>
              </h1>
              <p className="tlb-sub">
                Ranked by {sort === 'watch' ? 'watch time' : currency} · top 100 viewers of{' '}
                <a
                  href={`https://twitch.tv/${encodeURIComponent(channel)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  twitch.tv/{channel}
                  <span className="sr-only"> (opens in a new tab)</span>
                </a>
                {viewerSiteOpen(config) && (
                  <>
                    {' · '}
                    <Link href={`/c/${encodeURIComponent(channel)}`} prefetch={false}>
                      Rewards
                    </Link>
                  </>
                )}
                {viewerTtsOpen(config) && (
                  <>
                    {' · '}
                    <Link href={`/c/${encodeURIComponent(channel)}/tts`} prefetch={false}>
                      TTS
                    </Link>
                  </>
                )}
              </p>
            </div>
          </div>

          <>
            <div className="tlb-toolbar">
              <nav className="tlb-tabs" aria-label="Sort leaderboard by">
                {(['points', 'watch'] as const).map((key) => (
                  <Link
                    key={key}
                    href={key === 'points' ? base : `${base}?sort=watch`}
                    aria-current={sort === key ? 'page' : undefined}
                    className="tlb-tab"
                  >
                    {key === 'points' ? currency : 'Watch time'}
                  </Link>
                ))}
              </nav>
              {viewers.length > 0 && (
                <span className="tlb-count">
                  {viewers.length} {viewers.length === 1 ? 'viewer' : 'viewers'} ranked
                </span>
              )}
            </div>

            {viewers.length === 0 ? (
              <div className="tlb-panel tlb-empty">
                Nobody on the board yet — it fills up as viewers watch the stream.
              </div>
            ) : (
              <>
                <Podium viewers={podium} />
                {rest.length > 0 && <Board viewers={rest} sort={sort} currency={currency} />}
              </>
            )}
          </>
        </main>

        <footer className="tlb-footer">
          Powered by <strong>{BRAND.name}</strong>
        </footer>
      </div>
    </div>
  );
}
