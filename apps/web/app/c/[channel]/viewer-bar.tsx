import Link from 'next/link';
import { History, LayoutGrid } from 'lucide-react';
import { viewerLoginHref } from '../../../lib/viewer-rewards';
import { viewerSitePath } from '../../../lib/viewer-site';
import { SignOutButton } from './sign-out-button';

/**
 * The strip at the top of the viewer site: who is signed in and their
 * balance, with links between the catalogue and their own page; or the
 * "Sign in with Twitch" link (a plain navigation: the CSP only allows forms
 * to post to this site).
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
}: {
  guildId: string;
  channel: string;
  page: 'rewards' | 'me';
  viewer: { name: string; login: string } | null;
  balance: number;
  currency: string;
  notice: string | null;
  /** The signed-in login is on the Points page's ignored list (bots): it can't redeem. */
  ignored?: boolean;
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
            <span className="trw-balance">
              <strong>{balance.toLocaleString('en-US')}</strong> {currency}
            </span>
          </div>
          <div className="trw-viewer-links">
            {page === 'rewards' ? (
              <Link href={viewerSitePath(channel, 'me')} prefetch={false} className="trw-link-button">
                <History aria-hidden className="trw-icon" />
                My redemptions
              </Link>
            ) : (
              <Link href={viewerSitePath(channel)} prefetch={false} className="trw-link-button">
                <LayoutGrid aria-hidden className="trw-icon" />
                All rewards
              </Link>
            )}
            <SignOutButton />
          </div>
          {ignored && (
            <p className="trw-viewer-note">This account is set to be ignored here, so it can’t redeem rewards.</p>
          )}
        </div>
      ) : (
        <div className="trw-viewer-row">
          <p className="trw-viewer-pitch">
            {page === 'me'
              ? `Sign in with Twitch to see your ${currency} and your redemptions.`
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
