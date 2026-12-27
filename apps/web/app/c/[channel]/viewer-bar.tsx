import Link from 'next/link';
import { History, LayoutGrid, Mic, ShieldCheck } from 'lucide-react';
import { viewerLoginHref } from '../../../lib/viewer-rewards';
import { viewerSitePath } from '../../../lib/viewer-site';
import { SignOutButton } from './sign-out-button';

/**
 * The strip at the top of the viewer site: who is signed in and their
 * balance, with links between the catalogue and their own page; or the
 * "Sign in with Twitch" link (a plain navigation: the CSP only allows forms
 * to post to this site). On the mods' pages it also links back to the mods'
 * hub, where the other mod tools are.
 */
export function ViewerBar({
  guildId,
  channel,
  page,
  viewer,
  balance,
  currency,
  notice,
  ignored = false,
  rewardsOpen = true,
  ttsOpen = false,
}: {
  guildId: string;
  channel: string;
  /** 'ttsqueue' / 'deck' = the mods' TTS queue and Frog Deck (no balance shown: nothing is spent there). */
  page: 'rewards' | 'me' | 'tts' | 'ttsqueue' | 'deck' | 'frogs';
  viewer: { name: string; login: string } | null;
  /** Null while Points are off (only the frogs page is open then): no balance shown. */
  balance: number | null;
  currency: string;
  notice: string | null;
  /** The signed-in login is on the Points page's ignored list (bots): it can't redeem. */
  ignored?: boolean;
  /** The rewards catalogue is open (its links show). */
  rewardsOpen?: boolean;
  /** The TTS page is open (its link shows). */
  ttsOpen?: boolean;
}) {
  return (
    <section className="tlb-panel trw-viewer" aria-label="Your account">
      {notice && (
        <p className="trw-notice" role="status">
          {notice}
        </p>
      )}
      {viewer ? (
        <div className="trw-viewer-row">
          <div className="trw-viewer-who">
            <span className="trw-viewer-name">
              Signed in as <strong>{viewer.name}</strong>
            </span>
            {page !== 'ttsqueue' && page !== 'deck' && balance !== null && (
              <span className="trw-balance">
                <strong>{balance.toLocaleString('en-US')}</strong> {currency}
              </span>
            )}
          </div>
          <div className="trw-viewer-links">
            {page === 'rewards' ? (
              <Link href={viewerSitePath(channel, 'me')} prefetch={false} className="trw-link-button">
                <History aria-hidden className="trw-icon" />
                My redemptions
              </Link>
            ) : (
              rewardsOpen && (
                <Link href={viewerSitePath(channel)} prefetch={false} className="trw-link-button">
                  <LayoutGrid aria-hidden className="trw-icon" />
                  All rewards
                </Link>
              )
            )}
            {page !== 'tts' && ttsOpen && (
              <Link href={viewerSitePath(channel, 'tts')} prefetch={false} className="trw-link-button">
                <Mic aria-hidden className="trw-icon" />
                Send a TTS
              </Link>
            )}
            {(page === 'ttsqueue' || page === 'deck') && (
              // The hub opens whenever these do (same channel and site switch).
              <Link href={viewerSitePath(channel, 'mods')} prefetch={false} className="trw-link-button">
                <ShieldCheck aria-hidden className="trw-icon" />
                All mod tools
              </Link>
            )}
            <SignOutButton />
          </div>
          {ignored && (
            <p className="trw-viewer-note">
              {page === 'tts'
                ? 'This account is set to be ignored here, so it can’t send TTS.'
                : page === 'frogs'
                  ? 'This account is set to be ignored here, so it can’t open boxes.'
                  : 'This account is set to be ignored here, so it can’t redeem rewards.'}
            </p>
          )}
        </div>
      ) : (
        <div className="trw-viewer-row">
          <p className="trw-viewer-pitch">
            {page === 'me'
              ? `Sign in with Twitch to see your ${currency} and your redemptions.`
              : page === 'tts'
                ? `Sign in with Twitch to see your ${currency} and send a TTS.`
                : page === 'ttsqueue'
                  ? 'This page is for the channel’s mods. Sign in with Twitch to approve TTS messages.'
                  : page === 'deck'
                    ? 'This page is for the channel’s mods. Sign in with Twitch to use the Frog Deck.'
                    : page === 'frogs'
                      ? 'These are all the frogs there are. Sign in with Twitch to see which ones are yours.'
                  : `Anyone can look. Sign in with Twitch to see your ${currency} and redeem.`}
          </p>
          <a className="trw-btn trw-btn-twitch" href={viewerLoginHref(guildId, page)}>
            Sign in with Twitch
          </a>
        </div>
      )}
    </section>
  );
}
