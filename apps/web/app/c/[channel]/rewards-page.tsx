import type { Metadata, Viewport } from 'next';
import { cache } from 'react';
import { notFound, permanentRedirect } from 'next/navigation';
import { Gift, Radio } from 'lucide-react';
import {
  balanceOf,
  openTwitchStream,
  rewardSiteUsage,
  viewerRedemptions,
  viewerStanding,
} from '@refx/database';
import { BRAND, publicPagePath, rewardPerks, viewerTtsOpen, webRewards } from '@refx/shared';
import { PublicShell } from '../../../components/pond/public-shell';
import { RewardsShop } from '../../../components/pond/rewards/shop';
import { pondSite } from '../../../components/pond/site';
import { PublicChannelShell } from '../../../components/twitch/public-channel-shell';
import { publicTheme, publicThemeViewport } from '../../../components/twitch/public-theme';
import { homepageChannel } from '../../../lib/homepage-env';
import { publicPageAllowed } from '../../../lib/public-rate-limit';
import {
  publicCanonical,
  resolveChannelRoute,
  routeChannel,
  shortPathWithQuery,
  type ChannelRoute,
  type SearchParams,
} from '../../../lib/public-pages';
import { NO_ROLES, viewerRewardRoles } from '../../../lib/viewer-roles';
import { redeemRewardAction } from '../../../lib/viewer-reward-actions';
import {
  VIEWER_STATE_RECENT,
  loginIgnored,
  recentStatus,
  rewardCards,
  rewardStateEntries,
  signInNotice,
  viewerLoginHref,
  viewerStateKey,
} from '../../../lib/viewer-rewards';
import { readViewer } from '../../../lib/viewer-session';
import { viewerSiteByChannel, viewerSitePath } from '../../../lib/viewer-site';
import { SlowDown } from '../../leaderboard/slow-down';
import { LiveRefresh } from './live-refresh';
import { RewardCardView } from './reward-card';
import { ViewerBar } from './viewer-bar';

/**
 * The viewer rewards catalogue, for both its addresses: the long
 * /c/<channel> (page.tsx) and the homepage channel's short /rewards
 * (app/rewards/page.tsx). See lib/public-pages.ts.
 */

/** One site lookup per request for the metadata and page. */
const loadSite = cache((channel: string) => viewerSiteByChannel(channel));

/** The mobile browser bar in the page's colour (cream on the froggo theme). */
export function rewardsViewport(route: ChannelRoute): Viewport {
  return publicThemeViewport(routeChannel(route));
}

export async function rewardsMetadata(route: ChannelRoute): Promise<Metadata> {
  if (!(await publicPageAllowed('rewards'))) return { title: 'Rewards', robots: { index: false } };
  const site = (await resolveChannelRoute(route, loadSite))?.data;
  if (!site) return { title: 'Rewards', robots: { index: false } };
  return {
    title: `${site.channel} rewards`,
    description: `Spend your ${site.config.points.name} on twitch.tv/${site.channel}'s rewards. Powered by ${BRAND.name}.`,
    ...publicCanonical(publicPagePath('rewards', site.guild.id, site.channel, homepageChannel())),
  };
}

/**
 * The viewer rewards site: a channel's rewards that are allowed on the web,
 * open to anyone. Signed in with Twitch, a viewer sees their balance, their
 * own price (role pricing), and can redeem. A plain 404 unless the site is
 * open (viewerSiteByChannel), the same as for a channel without Hopps.
 */
export async function RewardsPage({ route, searchParams }: { route: ChannelRoute; searchParams: SearchParams }) {
  if (!(await publicPageAllowed('rewards'))) return <SlowDown />;
  const resolved = await resolveChannelRoute(route, loadSite);
  if (!resolved) notFound();
  if (resolved.action === 'redirect') permanentRedirect(shortPathWithQuery('rewards', searchParams));
  const { guild, config, channel } = resolved.data;
  const guildId = guild.id;
  const currency = config.points.name;

  const viewer = await readViewer(guildId);
  const rewards = webRewards(config.rewards);
  const stream = await openTwitchStream(guildId);
  const [usage, balance, roles] = await Promise.all([
    rewardSiteUsage({
      guildId,
      rewardIds: rewards.map((reward) => reward.id),
      userId: viewer?.sub ?? null,
      live: stream.live,
      streamId: stream.streamId,
    }),
    viewer ? balanceOf(guildId, viewer.sub) : Promise.resolve(0),
    viewer ? viewerRewardRoles(guildId, channel, viewer.sub) : Promise.resolve(NO_ROLES),
  ]);
  const now = Date.now();
  const ignored = Boolean(viewer && loginIgnored(config.points.ignored, viewer.login));
  const catalogue = {
    rewards,
    pricing: config.rewards.pricing,
    viewer: viewer ? { balance, roles, ignored } : null,
    live: stream.live,
    usage,
    now,
  };
  const cards = rewardCards(catalogue);
  // What the polling island compares with (the state endpoint builds the same).
  const stateKey = viewerStateKey(
    {
      now,
      live: stream.live,
      signedIn: Boolean(viewer),
      ...(viewer ? { balance } : {}),
      rewards: rewardStateEntries(catalogue),
    },
    'rewards',
  );
  const signin = searchParams.signin;
  const notice = signInNotice(Array.isArray(signin) ? signin[0] : signin);

  if (publicTheme(channel) === 'froggo') {
    const home = homepageChannel();
    const [site, standing, history] = await Promise.all([
      pondSite({ page: 'rewards', guild, channel, config, home }),
      viewer ? viewerStanding(guildId, viewer.sub, config.points.ignored) : null,
      viewer ? viewerRedemptions(guildId, viewer.sub, VIEWER_STATE_RECENT) : [],
    ]);
    const recent = history.map((row) => ({ id: row.id, status: recentStatus(row) }));
    return (
      <PublicShell site={site} className="pg-rewards">
        <LiveRefresh guildId={guildId} view="rewards" stateKey={stateKey} />
        {/* The shop shows the viewer's receipts too: while one isn't settled, watch those as well. */}
        {recent.some((row) => row.status === 'CHECKING' || row.status === 'PENDING') && (
          <LiveRefresh
            guildId={guildId}
            view="me"
            stateKey={viewerStateKey({ now, live: false, signedIn: true, balance, recent }, 'me')}
          />
        )}
        <RewardsShop
          guildId={guildId}
          config={config}
          rewards={rewards}
          cards={cards}
          usage={usage}
          live={stream.live}
          viewer={
            viewer && standing
              ? {
                  name: viewer.name,
                  roles,
                  ignored,
                  // One balance for the whole page: the one its prices were worked out with.
                  standing: { ...standing, points: balance },
                  history,
                }
              : null
          }
          links={{
            me: viewerSitePath(channel, 'me'),
            tts: viewerTtsOpen(config) ? viewerSitePath(channel, 'tts') : null,
            signIn: viewerLoginHref(guildId, 'rewards'),
          }}
          notice={notice}
          now={now}
          redeem={redeemRewardAction}
        />
      </PublicShell>
    );
  }

  const perks = rewardPerks(config.rewards.pricing);
  const { subMultiplier } = config.points;

  return (
    <PublicChannelShell
      page="rewards"
      guild={guild}
      channel={channel}
      config={config}
      home={homepageChannel()}
      eyebrow={
        <>
          <Gift aria-hidden className="h-3.5 w-3.5" />
          Rewards
        </>
      }
    >
      <LiveRefresh guildId={guildId} view="rewards" stateKey={stateKey} />
      <ViewerBar
        guildId={guildId}
        channel={channel}
        page="rewards"
        viewer={viewer ? { name: viewer.name, login: viewer.login } : null}
        balance={balance}
        currency={currency}
        ttsOpen={viewerTtsOpen(config)}
        notice={notice}
        ignored={ignored}
      />

      <div className="trw-toolbar">
        <span className="trw-live" data-live={stream.live || undefined}>
          <Radio aria-hidden className="trw-icon" />
          {stream.live ? 'Live now' : 'Offline'}
        </span>
        <span className="trw-perks">
          {[
            perks,
            subMultiplier > 1 ? `Subs earn ${subMultiplier}x ${currency}` : null,
            'Redeems are announced in chat',
          ]
            .filter(Boolean)
            .join(' · ')}
        </span>
      </div>

      <ul className="trw-grid">
        {cards.map((card) => (
          <li key={card.id}>
            <RewardCardView
              guildId={guildId}
              card={card}
              currency={currency}
              balance={viewer ? balance : null}
              signInHref={viewerLoginHref(guildId, 'rewards')}
              serverNow={now}
            />
          </li>
        ))}
      </ul>
    </PublicChannelShell>
  );
}
