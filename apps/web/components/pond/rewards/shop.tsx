import type { CSSProperties } from 'react';
import Link from 'next/link';
import { ArrowRight, Moon } from 'lucide-react';
import type { ViewerRedemptionRow, ViewerStanding } from '@refx/database';
import type { TwitchChatConfig, TwitchReward, TwitchRewardRoles } from '@refx/shared';
import type { redeemRewardAction } from '../../../lib/viewer-reward-actions';
import type { RewardCard, RewardUsageView } from '../../../lib/viewer-rewards';
import { BigName } from '../big-name';
import { Earning } from './earning';
import { shopItems } from './items';
import { PondSide } from './pond-side';
import { PriceBoard } from './price-board';
import { TwitchSignIn } from './purse';
import { Receipts } from './receipts';
import { Shopfront } from './shopfront';
import { ThingDrawings } from './things';
import './rewards.css';

/** How many receipts hang in the shop; My rewards has the rest. */
const RECEIPTS = 4;

/** "The Ribbit Shop", after the channel's own currency (at most 20 letters; a long one is left out). */
function shopName(currency: string): string {
  const one = currency.replace(/s$/i, '');
  return one.length > 0 && one.length <= 9
    ? `The ${one.charAt(0).toUpperCase()}${one.slice(1)} Shop`
    : 'The Shop';
}

export interface ShopViewer {
  name: string;
  roles: TwitchRewardRoles;
  /** The login is on the Points page's ignored list (bots): it can't redeem. */
  ignored: boolean;
  standing: ViewerStanding;
  history: readonly ViewerRedemptionRow[];
}

/** Everything on the rewards page, inside the site's frame: the stall, the receipts, the prices, the pond. */
export function RewardsShop({
  guildId,
  config,
  rewards,
  cards,
  usage,
  live,
  viewer,
  links,
  notice,
  now,
  redeem,
}: {
  guildId: string;
  config: TwitchChatConfig;
  rewards: readonly TwitchReward[];
  /** rewardCards() of the same rewards, for this viewer. */
  cards: readonly RewardCard[];
  usage: Map<string, RewardUsageView>;
  live: boolean;
  viewer: ShopViewer | null;
  links: { me: string; tts: string | null; signIn: string };
  notice: string | null;
  now: number;
  redeem: typeof redeemRewardAction;
}) {
  const currency = config.points.name;
  const name = shopName(currency);
  return (
    <>
      <ThingDrawings />
      <section className="shop gingham" data-water-zone="1" aria-label={name}>
        <PondSide />
        <Shopfront
          guildId={guildId}
          items={shopItems(cards, rewards, usage)}
          currency={currency}
          live={live}
          viewer={viewer ? { name: viewer.name, balance: viewer.standing.points } : null}
          links={{
            other: { href: links.me, label: 'My redemptions', to: 'mine' },
            tts: links.tts,
            signIn: links.signIn,
          }}
          notice={notice}
          note={
            viewer?.ignored
              ? 'This account is set to be ignored here, so it can’t redeem rewards.'
              : null
          }
          serverNow={now}
          redeem={redeem}
        >
          <div className="shop-say">
            <BigName t={name} className="shop-name" />
            <p className="d-lead" data-in="rise" style={{ '--d': '0.2s' } as CSSProperties}>
              Spend your {currency}, Hopps rings it up, froggo pays the price.
            </p>
            <p className="perks" data-in="rise" style={{ '--d': '0.28s' } as CSSProperties}>
              {live ? (
                <span className="d-chip d-chip-live">
                  <span className="d-dot" />
                  Live now
                </span>
              ) : (
                <span className="d-chip">
                  <Moon aria-hidden className="i" size={16} />
                  Offline
                </span>
              )}
              <span>Redeems are announced in chat</span>
            </p>
          </div>
        </Shopfront>
      </section>
      <section className="d-sec shop-after" aria-label="Receipts and prices">
        <div className="d-wrap after">
          <div>
            <h2 className="d-h2">My redemptions</h2>
            {viewer ? (
              <>
                <Receipts
                  standing={viewer.standing}
                  history={viewer.history.slice(0, RECEIPTS)}
                  currency={currency}
                  now={now}
                />
                {viewer.history.length > RECEIPTS && (
                  <Link
                    className="d-btn d-btn-paper d-btn-sm roll-more"
                    href={links.me}
                    prefetch={false}
                  >
                    See all my redemptions
                    <ArrowRight aria-hidden className="i" size={18} />
                  </Link>
                )}
              </>
            ) : (
              <div className="roll-out">
                <p>Sign in with Twitch to see your {currency} and your redemptions.</p>
                <TwitchSignIn href={links.signIn} />
              </div>
            )}
          </div>
          <PriceBoard
            rewards={rewards}
            pricing={config.rewards.pricing}
            roles={viewer?.roles ?? null}
          />
        </div>
      </section>
      <Earning points={config.points} />
    </>
  );
}
