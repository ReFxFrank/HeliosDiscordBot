import type { CSSProperties, ReactNode } from 'react';
import type { ViewerRedemptionRow, ViewerStanding } from '@refx/database';
import { VIEWER_STATE_RECENT } from '../../../lib/viewer-rewards';
import { Art } from '../art';
import { BigName } from '../big-name';
import { count } from './items';
import { PondSide } from './pond-side';
import { Purse } from './purse';
import { Receipts } from './receipts';
import './rewards.css';

/** My rewards, inside the site's frame: the viewer's purse, and the whole till roll. Only ever their own. */
export function MyRewards({
  currency,
  viewer,
  links,
  notice,
  now,
  minecraft = null,
}: {
  currency: string;
  /** Null when nobody is signed in: then there is only the way to do that. */
  viewer: {
    name: string;
    avatar: string | null;
    ignored: boolean;
    standing: ViewerStanding;
    history: readonly ViewerRedemptionRow[];
  } | null;
  links: { shop: string; tts: string | null; signIn: string };
  notice: string | null;
  now: number;
  /** The Minecraft card, or true when it's there for whoever signs in. */
  minecraft?: ReactNode;
}) {
  return (
    <>
      <section className="shop mine-top gingham" data-water-zone="1" aria-label="My rewards">
        <PondSide />
        <div className="d-wrap">
          <div className="shop-top">
            <div className="shop-say">
              <BigName t="My rewards" className="shop-name" />
              <p className="d-lead" data-in="rise" style={{ '--d': '0.2s' } as CSSProperties}>
                Your {currency}, and what became of everything you redeemed.
              </p>
            </div>
            <Purse
              name={viewer?.name ?? null}
              balance={count(viewer?.standing.points ?? 0)}
              currency={currency}
              links={{
                other: { href: links.shop, label: 'All rewards', to: 'shop' },
                tts: links.tts,
                signIn: links.signIn,
              }}
              notice={notice}
              note={
                viewer?.ignored
                  ? 'This account is set to be ignored here, so it can’t redeem rewards.'
                  : null
              }
              pitch={`Sign in with Twitch to see your ${currency} and your redemptions${minecraft ? ', and to link Minecraft' : ''}.`}
            />
          </div>
          <span className="mine-frog" aria-hidden>
            <Art n="frog" wear="glasses" mood={viewer ? 'awake' : 'sleep'} />
            <Art n="pad" />
          </span>
        </div>
      </section>
      {viewer && (
        <section className="d-sec shop-after" aria-labelledby="mine-t">
          <div className="d-wrap mine-roll">
            {minecraft}
            <h2 id="mine-t" className="d-h2">
              My redemptions
            </h2>
            <Receipts
              standing={viewer.standing}
              history={viewer.history}
              currency={currency}
              now={now}
              who={{ name: viewer.name, avatar: viewer.avatar }}
            />
            {viewer.history.length >= VIEWER_STATE_RECENT && (
              <p className="d-note mine-end">The newest {VIEWER_STATE_RECENT} are here.</p>
            )}
          </div>
        </section>
      )}
    </>
  );
}
