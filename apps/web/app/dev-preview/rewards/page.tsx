import type { Metadata, Viewport } from 'next';
import { notFound } from 'next/navigation';
import { Gift, Radio } from 'lucide-react';
import { rewardPerks, twitchChatConfigSchema, webRewards } from '@refx/shared';
import { homepageChannel } from '../../../lib/homepage-env';
import { PublicChannelShell } from '../../../components/twitch/public-channel-shell';
import { rewardCards, viewerLoginHref } from '../../../lib/viewer-rewards';
import { RewardCardView } from '../../c/[channel]/reward-card';
import { ViewerBar } from '../../c/[channel]/viewer-bar';
import '../../leaderboard/[guildId]/twitch/leaderboard.css';
import '../../c/[channel]/rewards.css';

/**
 * DEV ONLY: the viewer rewards site's catalogue (/c/<channel>) with static
 * mock data, so its look can be checked without a database, Redis or Twitch.
 * The same gate as /dev-preview. Options: ?signedout=1, ?offline=1,
 * ?vip=1. Redeem opens the confirm sheet; sending it needs a database.
 */
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Rewards preview' };
export const viewport: Viewport = { themeColor: '#fbf3e4' };

const GUILD_ID = '100000000000000001';
const NOW = Date.UTC(2026, 11, 16, 20, 0);

const CONFIG = twitchChatConfigSchema.parse({
  channel: 'thesleepyfroggo',
  points: { enabled: true, name: 'Ribbits', subMultiplier: 1.5 },
  rewards: {
    viewerSite: true,
    pricing: { vipDiscount: 20, modsFree: true },
    rewards: [
      {
        id: 'hydrate',
        title: 'Hydrate🫗',
        command: 'hydrate',
        cost: 250,
        description: 'Froggo takes a big sip of water.',
        cooldown: 300,
        allowWeb: true,
      },
      {
        id: 'survivor',
        title: 'Choose My Survivor!🔦',
        command: 'survivor',
        cost: 1500,
        input: 'required',
        inputHint: 'survivor’s name',
        description: 'Pick who I play next match.',
        perStream: 3,
        perUserPerStream: 1,
        allowWeb: true,
      },
      {
        id: 'hug',
        title: 'Virtual hug',
        command: 'hug',
        cost: 50,
        input: 'optional',
        inputHint: 'a message',
        skipQueue: true,
        whenOffline: true,
        allowWeb: true,
      },
      {
        id: 'song',
        title: 'Pick the next song',
        command: 'pick',
        cost: 5000,
        description: 'The next song on stream is yours.',
        allowWeb: true,
      },
    ],
  },
});

export default async function RewardsPreviewPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (process.env.DASHBOARD_PREVIEW !== '1' || process.env.NODE_ENV === 'production') notFound();
  const query = await searchParams;
  const signedIn = query.signedout !== '1';
  const live = query.offline !== '1';
  const balance = 1370;
  const roles = { broadcaster: false, moderator: false, vip: query.vip === '1' };
  const usage = new Map([
    ['hydrate', { lastAt: new Date(NOW - 48_000), userLastAt: null, streamCount: 4, userStreamCount: 0 }],
    ['survivor', { lastAt: null, userLastAt: null, streamCount: 1, userStreamCount: 0 }],
  ]);
  const cards = rewardCards({
    rewards: webRewards(CONFIG.rewards),
    pricing: CONFIG.rewards.pricing,
    viewer: signedIn ? { balance, roles } : null,
    live,
    usage,
    now: NOW,
  });

  return (
    <PublicChannelShell
      page="rewards"
      guild={{ id: GUILD_ID, name: 'Ribbit Retreat', icon: null }}
      channel="thesleepyfroggo"
      config={CONFIG}

      home={homepageChannel()}
      eyebrow={
        <>
          <Gift aria-hidden className="h-3.5 w-3.5" />
          Rewards
        </>
      }
    >
      <ViewerBar
        guildId={GUILD_ID}
        channel="thesleepyfroggo"
        page="rewards"
        viewer={signedIn ? { name: 'FrogFan', login: 'frogfan' } : null}
        balance={balance}
        currency="Ribbits"
        notice={query.signin === 'expired' ? 'That sign-in took too long. Try again.' : null}
      />
      <div className="trw-toolbar">
        <span className="trw-live" data-live={live || undefined}>
          <Radio aria-hidden className="trw-icon" />
          {live ? 'Live now' : 'Offline'}
        </span>
        <span className="trw-perks">
          {[rewardPerks(CONFIG.rewards.pricing), 'Subs earn 1.5x Ribbits', 'Redeems are announced in chat'].join(
            ' · ',
          )}
        </span>
      </div>
      <ul className="trw-grid">
        {cards.map((card) => (
          <li key={card.id}>
            <RewardCardView
              guildId={GUILD_ID}
              card={card}
              currency="Ribbits"
              balance={signedIn ? balance : null}
              signInHref={viewerLoginHref(GUILD_ID, 'rewards')}
              serverNow={NOW}
            />
          </li>
        ))}
      </ul>
    </PublicChannelShell>
  );
}
