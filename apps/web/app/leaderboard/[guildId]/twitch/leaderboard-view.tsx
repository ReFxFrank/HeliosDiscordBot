import type { ReactNode } from 'react';
import Link from 'next/link';
import { Crown, ExternalLink, Trophy } from 'lucide-react';
import { BRAND, publicPagePath, viewerSiteOpen, viewerTtsOpen, type TwitchChatConfig } from '@refx/shared';
import { guildIconUrl } from '../../../../lib/discord';
import { formatWatchTime } from '../../../../lib/twitch-points';
import { twitchAvatarAtSize } from '../../../../lib/twitch-avatars';
import { BrandMark } from '../../../../components/ui/brand-mark';
import { TwitchAvatar } from '../../../../components/twitch/leaderboard/twitch-avatar';
import { PondShell } from '../../../../components/twitch/pond-shell';
import { channelTabs, pondHomeHref, pondModsHref } from '../../../../components/twitch/channel-tabs';
import { nunito, publicTheme } from '../../../../components/twitch/public-theme';

/**
 * The public Twitch leaderboard as rendered (page.tsx only loads the rows):
 * the board (sort tabs, podium, ranked list) in the channel's frame, the
 * dark .tlb one on the brand theme or the homepage's cream PondShell (the
 * shell's nav, hero and footer) on the froggo theme. Kept out of page.tsx so
 * the dev preview can render it with mock rows. Needs leaderboard.css.
 */

/** Twitch logins are 1–25 letters, digits or underscores. */
const TWITCH_LOGIN = /^[a-z0-9_]{1,25}$/i;

export interface ViewerRow {
  userId: string;
  login: string;
  displayName: string;
  points: number;
  watchSeconds: number;
}

export type Sort = 'points' | 'watch';

/** Name, stats and profile link for one viewer, ready to render. */
export interface ViewerView {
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

export function toView(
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

/** Sort tabs, then the top three and everyone after them (or the empty note). */
export function LeaderboardBody({
  viewers,
  sort,
  currency,
  sortHrefs,
}: {
  viewers: ViewerView[];
  sort: Sort;
  currency: string;
  /** The board's own address in each order, for the sort links. */
  sortHrefs: Record<Sort, string>;
}) {
  const podium = viewers.slice(0, 3);
  const rest = viewers.slice(3);
  return (
    <>
      <div className="tlb-toolbar">
        <nav className="tlb-tabs" aria-label="Sort leaderboard by">
          {(['points', 'watch'] as const).map((key) => (
            <Link
              key={key}
              href={sortHrefs[key]}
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
  );
}

/** The whole page: the board in the brand (.tlb) or froggo (PondShell) frame. */
export function TwitchLeaderboard({
  guild,
  channel,
  config,
  sort,
  viewers,
  chatOn,
  home,
}: {
  guild: { id: string; name: string | null; icon: string | null };
  channel: string;
  config: TwitchChatConfig;
  sort: Sort;
  viewers: ViewerView[];
  /** Whether the Twitch chat module is on (its other public pages 404 while it is off). */
  chatOn: boolean;
  /** The homepage channel when this server owns it (linkHome): links use the short addresses. */
  home: string | null;
}) {
  const currency = config.points.name;
  const theme = publicTheme(channel);
  const iconUrl = guildIconUrl(guild.id, guild.icon, 128);
  const sortHrefs: Record<Sort, string> = {
    points: publicPagePath('leaderboard', guild.id, channel, home),
    watch: publicPagePath('leaderboard', guild.id, channel, home, { sort: 'watch' }),
  };
  const guildName = guild.name ?? 'Server';
  const body = <LeaderboardBody viewers={viewers} sort={sort} currency={currency} sortHrefs={sortHrefs} />;

  if (theme === 'froggo') {
    // The hub 404s while Twitch chat is off, like every page but this one.
    const modsHref = chatOn ? pondModsHref(channel, config) : null;
    return (
      <PondShell
        channel={channel}
        community={guildName}
        homeHref={pondHomeHref(channel)}
        tabs={channelTabs('leaderboard', guild.id, channel, config, chatOn, home)}
        mods={modsHref ? { href: modsHref } : null}
        hero={{
          eyebrow: (
            <>
              <Trophy aria-hidden className="h-3.5 w-3.5" />
              Twitch leaderboard
            </>
          ),
          title: (
            <>
              {guildName}
              <span className="sr-only"> Twitch leaderboard</span>
            </>
          ),
          iconUrl,
          sub: (
            <>
              Ranked by {sort === 'watch' ? 'watch time' : currency} · top 100 viewers of{' '}
              <a
                href={`https://twitch.tv/${encodeURIComponent(channel)}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                twitch.tv/{channel}
                <span className="sr-only"> (opens in a new tab)</span>
              </a>
            </>
          ),
        }}
      >
        {body}
      </PondShell>
    );
  }

  return (
    <div className={`tlb ${nunito.variable}`} data-theme={theme}>
      <div className="tlb-backdrop" aria-hidden />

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
                    <Link href={publicPagePath('rewards', guild.id, channel, home)} prefetch={false}>
                      Rewards
                    </Link>
                  </>
                )}
                {viewerTtsOpen(config) && (
                  <>
                    {' · '}
                    <Link href={publicPagePath('tts', guild.id, channel, home)} prefetch={false}>
                      TTS
                    </Link>
                  </>
                )}
              </p>
            </div>
          </div>

          {body}
        </main>

        <footer className="tlb-footer">
          Powered by <strong>{BRAND.name}</strong>
        </footer>
      </div>
    </div>
  );
}
