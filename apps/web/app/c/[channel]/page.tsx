import type { Metadata, Viewport } from 'next';
import { notFound } from 'next/navigation';
import { Gift, Radio } from 'lucide-react';
import { balanceOf, openTwitchStream, rewardSiteUsage } from '@refx/database';
import { BRAND, rewardPerks, viewerTtsOpen, webRewards } from '@refx/shared';
import { PublicChannelShell } from '../../../components/twitch/public-channel-shell';
import { publicThemeViewport } from '../../../components/twitch/public-theme';
import { publicPageAllowed } from '../../../lib/public-rate-limit';
import { NO_ROLES, viewerRewardRoles } from '../../../lib/viewer-roles';
import {
  loginIgnored,
  rewardCards,
  rewardStateEntries,
  signInNotice,
  viewerLoginHref,
  viewerStateKey,
} from '../../../lib/viewer-rewards';
import { readViewer } from '../../../lib/viewer-session';
import { viewerSiteByChannel } from '../../../lib/viewer-site';
import { SlowDown } from '../../leaderboard/slow-down';
import { LiveRefresh } from './live-refresh';
import { RewardCardView } from './reward-card';
import { ViewerBar } from './viewer-bar';
import '../../leaderboard/[guildId]/twitch/leaderboard.css';
import './rewards.css';

export const dynamic = 'force-dynamic';

/** The mobile browser bar in the page's colour (cream on the froggo theme). */
export async function generateViewport({
  params,
}: {
  params: Promise<{ channel: string }>;
}): Promise<Viewport> {
  return publicThemeViewport((await params).channel);
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ channel: string }>;
}): Promise<Metadata> {
  if (!(await publicPageAllowed('rewards'))) return { title: 'Rewards', robots: { index: false } };
  const site = await viewerSiteByChannel((await params).channel);
  if (!site) return { title: 'Rewards', robots: { index: false } };
  return {
    title: `${site.channel} rewards`,
    description: `Spend your ${site.config.points.name} on twitch.tv/${site.channel}'s rewards. Powered by ${BRAND.name}.`,
  };
}

/**
 * The viewer rewards site: a channel's rewards that are allowed on the web,
 * open to anyone. Signed in with Twitch, a viewer sees their balance, their
 * own price (role pricing), and can redeem. A plain 404 unless the site is
 * open (viewerSiteByChannel), the same as for a channel without Hopps.
 */
export default async function ViewerRewardsPage({
  params,
  searchParams,
}: {
  params: Promise<{ channel: string }>;
  searchParams: Promise<{ signin?: string | string[] }>;
}) {
  if (!(await publicPageAllowed('rewards'))) return <SlowDown />;
  const site = await viewerSiteByChannel((await params).channel);
  if (!site) notFound();
  const { guild, config, channel } = site;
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
  const perks = rewardPerks(config.rewards.pricing);
  const { subMultiplier } = config.points;
  const signin = (await searchParams).signin;

  return (
    <PublicChannelShell
      page="rewards"
      guild={guild}
      channel={channel}
      config={config}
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
        notice={signInNotice(Array.isArray(signin) ? signin[0] : signin)}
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
