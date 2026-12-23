import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { cache } from 'react';
import { notFound, permanentRedirect } from 'next/navigation';
import { UserRound } from 'lucide-react';
import { prisma, viewerRedemptions, viewerStanding } from '@refx/database';
import { rewardRefundLabel, viewerTtsOpen } from '@refx/shared';
import { PublicShell } from '../../../../components/pond/public-shell';
import { MinecraftCard } from '../../../../components/pond/rewards/minecraft-card';
import { MyRewards } from '../../../../components/pond/rewards/mine';
import { pondSite } from '../../../../components/pond/site';
import { PublicChannelShell } from '../../../../components/twitch/public-channel-shell';
import { publicTheme, publicThemeViewport } from '../../../../components/twitch/public-theme';
import { TwitchAvatar } from '../../../../components/twitch/leaderboard/twitch-avatar';
import { homepageChannel } from '../../../../lib/homepage-env';
import { loadLinkCard, minecraftLinkOpen } from '../../../../lib/minecraft-link-card';
import { publicPageAllowed } from '../../../../lib/public-rate-limit';
import {
  resolveChannelRoute,
  routeChannel,
  shortPathWithQuery,
  type ChannelRoute,
  type SearchParams,
} from '../../../../lib/public-pages';
import { getRedis } from '../../../../lib/redis';
import { getTwitchAvatars, twitchAvatarAtSize } from '../../../../lib/twitch-avatars';
import { formatAgo, formatWatchTime } from '../../../../lib/twitch-points';
import {
  HISTORY_EMPTY_TEXT,
  VIEWER_STATE_RECENT,
  historyStatus,
  loginIgnored,
  recentStatus,
  signInNotice,
  standingNote,
  viewerLoginHref,
  viewerStateKey,
} from '../../../../lib/viewer-rewards';
import { linkMinecraftAction, unlinkMinecraftAction } from '../../../../lib/viewer-minecraft-actions';
import { readViewer } from '../../../../lib/viewer-session';
import { viewerSiteByChannel, viewerSitePath } from '../../../../lib/viewer-site';
import { SlowDown } from '../../../leaderboard/slow-down';
import { LiveRefresh } from '../live-refresh';
import { ViewerBar } from '../viewer-bar';

/**
 * The viewer's own page, for both its addresses: the long /c/<channel>/me
 * (page.tsx) and the homepage channel's short /rewards/me
 * (app/rewards/me/page.tsx). See lib/public-pages.ts.
 */

/** One site lookup per request. */
const loadSite = cache((channel: string) => viewerSiteByChannel(channel));

/** The mobile browser bar in the page's colour (cream on the froggo theme). */
export function meViewport(route: ChannelRoute): Viewport {
  return publicThemeViewport(routeChannel(route));
}

export const meMetadata: Metadata = { title: 'My rewards', robots: { index: false } };

/** How many of the viewer's own redemptions are listed (the polling watches the same ones). */
const HISTORY_SIZE = VIEWER_STATE_RECENT;

/**
 * A signed-in viewer's own page: balance, rank and watch time, and their own
 * redemptions (chat and web) with what happened to each. Only their own:
 * nobody sees another viewer's history. The same 404 as the catalogue.
 */
export async function MePage({ route, searchParams }: { route: ChannelRoute; searchParams: SearchParams }) {
  if (!(await publicPageAllowed('rewards'))) return <SlowDown />;
  const resolved = await resolveChannelRoute(route, loadSite);
  if (!resolved) notFound();
  if (resolved.action === 'redirect') permanentRedirect(shortPathWithQuery('me', searchParams));
  const { guild, config, channel } = resolved.data;
  const guildId = guild.id;
  const currency = config.points.name;
  const signin = searchParams.signin;
  const notice = signInNotice(Array.isArray(signin) ? signin[0] : signin);
  const viewer = await readViewer(guildId);

  const froggo = publicTheme(channel) === 'froggo';
  const minecraft = froggo && minecraftLinkOpen(guildId, config);
  const pondShell = async (children: ReactNode) => (
    <PublicShell
      site={await pondSite({ page: 'me', guild, channel, config, home: homepageChannel() })}
      className="pg-rewards"
    >
      {children}
    </PublicShell>
  );
  const links = {
    shop: viewerSitePath(channel),
    tts: viewerTtsOpen(config) ? viewerSitePath(channel, 'tts') : null,
    signIn: viewerLoginHref(guildId, 'me'),
  };

  const shell = (children: ReactNode) => (
    <PublicChannelShell
      page="me"
      guild={guild}
      channel={channel}
      config={config}
      home={homepageChannel()}
      eyebrow={
        <>
          <UserRound aria-hidden className="h-3.5 w-3.5" />
          My rewards
        </>
      }
    >
      {children}
    </PublicChannelShell>
  );

  if (!viewer) {
    if (froggo) {
      return pondShell(
        <MyRewards
          currency={currency}
          viewer={null}
          links={links}
          notice={notice}
          now={Date.now()}
          minecraft={minecraft}
        />,
      );
    }
    return shell(
      <ViewerBar
        guildId={guildId}
        channel={channel}
        page="me"
        viewer={null}
        balance={0}
        currency={currency}
        ttsOpen={viewerTtsOpen(config)}
        notice={notice}
      />,
    );
  }

  const [standing, history, avatars, link] = await Promise.all([
    viewerStanding(guildId, viewer.sub, config.points.ignored),
    viewerRedemptions(guildId, viewer.sub, HISTORY_SIZE),
    getTwitchAvatars([viewer.sub]),
    minecraft ? loadLinkCard({ db: prisma, store: getRedis(), guildId }, viewer.sub) : null,
  ]);
  const avatar = avatars.get(viewer.sub);
  const note = standingNote(standing.points, currency);
  const now = Date.now();
  // What the polling island compares with (the state endpoint builds the same).
  const stateKey = viewerStateKey(
    {
      now,
      live: false,
      signedIn: true,
      balance: standing.points,
      recent: history.map((row) => ({ id: row.id, status: recentStatus(row) })),
    },
    'me',
  );

  if (froggo) {
    return pondShell(
      <>
        <LiveRefresh guildId={guildId} view="me" stateKey={stateKey} />
        <MyRewards
          currency={currency}
          viewer={{
            name: viewer.name,
            avatar: avatar ? twitchAvatarAtSize(avatar, 150) : null,
            ignored: loginIgnored(config.points.ignored, viewer.login),
            standing,
            history,
          }}
          links={links}
          notice={notice}
          now={now}
          minecraft={
            link && (
              <MinecraftCard
                card={link}
                watchSeconds={standing.watchSeconds}
                link={linkMinecraftAction}
                unlink={unlinkMinecraftAction}
              />
            )
          }
        />
      </>,
    );
  }

  return shell(
    <>
      <LiveRefresh guildId={guildId} view="me" stateKey={stateKey} />
      <ViewerBar
        guildId={guildId}
        channel={channel}
        page="me"
        viewer={{ name: viewer.name, login: viewer.login }}
        balance={standing.points}
        currency={currency}
        ttsOpen={viewerTtsOpen(config)}
        notice={notice}
        ignored={loginIgnored(config.points.ignored, viewer.login)}
      />

      <section className="tlb-panel trw-standing" aria-label="Your stats">
        <TwitchAvatar
          src={avatar ? twitchAvatarAtSize(avatar, 150) : null}
          name={viewer.name}
          size={56}
          eager
        />
        <dl className="trw-stats">
          <div>
            <dt>{currency}</dt>
            <dd>{standing.points.toLocaleString('en-US')}</dd>
          </div>
          <div>
            <dt>Rank</dt>
            <dd>{standing.rank ? `#${standing.rank.toLocaleString('en-US')}` : '—'}</dd>
          </div>
          <div>
            <dt>Watch time</dt>
            <dd>{formatWatchTime(standing.watchSeconds)}</dd>
          </div>
        </dl>
        {note && <p className="trw-standing-note">{note}</p>}
      </section>

      <section className="tlb-panel trw-history" aria-labelledby="trw-history-title">
        <h2 id="trw-history-title" className="trw-section-title">
          My redemptions
        </h2>
        {history.length === 0 ? (
          <p className="trw-empty">{HISTORY_EMPTY_TEXT}</p>
        ) : (
          <ol className="trw-history-list">
            {history.map((row) => {
              const status = historyStatus(row, rewardRefundLabel);
              return (
                <li key={row.id} className="trw-history-row">
                  <div className="trw-history-head">
                    <span className="trw-history-title">{row.rewardTitle}</span>
                    <span className="trw-pill" data-tone={status.tone}>
                      {status.label}
                    </span>
                  </div>
                  {row.input && <p className="trw-history-input">“{row.input}”</p>}
                  <p className="trw-history-meta">
                    <span>{row.cost > 0 ? `${row.cost.toLocaleString('en-US')} ${currency}` : 'Free'}</span>
                    <span>{row.source === 'WEB' ? 'Web' : 'Chat'}</span>
                    <time dateTime={row.createdAt.toISOString()}>{formatAgo(row.createdAt.getTime(), now)}</time>
                    {status.note && <span>{status.note}</span>}
                  </p>
                </li>
              );
            })}
          </ol>
        )}
      </section>
    </>,
  );
}
