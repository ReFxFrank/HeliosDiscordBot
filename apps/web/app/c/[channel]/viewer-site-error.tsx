'use client';

import { createContext, useContext, useTransition, type ReactNode } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { BRAND } from '@refx/shared';
import { Frog } from '../../../components/twitch/leaderboard/art';
import { PondShell } from '../../../components/twitch/pond-shell';
import { nunito, publicTheme } from '../../../components/twitch/public-theme';
import { BrandMark } from '../../../components/ui/brand-mark';
import { useStalePageReload } from '../../../lib/use-stale-page-reload';

/**
 * When the rewards site or the viewer's page can't be built (the database or
 * Twitch didn't answer): the channel's own theme (the homepage's cream
 * frame on thesleepyfroggo), a plain "try again in a moment" and a Try again button,
 * never Next's default error page. Nothing about the error is shown. The
 * error boundary of /c/<channel> (error.tsx) and of the homepage channel's
 * short /rewards and /tts, whose layouts name the channel (ViewerSiteChannel).
 */

const ChannelContext = createContext<string | null>(null);

/** Names the channel for the error view on addresses without one (/rewards, /tts). */
export function ViewerSiteChannel({ channel, children }: { channel: string | null; children: ReactNode }) {
  return <ChannelContext.Provider value={channel}>{children}</ChannelContext.Provider>;
}

/** The default words: the rewards site is what most of these boundaries guard. */
const REWARDS_MESSAGE = 'The rewards couldn’t be loaded just now. Nothing was charged. Try again in a moment.';

export function ViewerSiteError({
  error,
  reset,
  message = REWARDS_MESSAGE,
}: {
  error: Error;
  reset: () => void;
  /** What couldn't be loaded, for the pages that aren't about rewards (the mods' hub). */
  message?: string;
}) {
  const params = useParams<{ channel?: string }>();
  const named = useContext(ChannelContext);
  const router = useRouter();
  const [retrying, start] = useTransition();
  // A page left open across a site update: one reload fixes it.
  const reloading = useStalePageReload(error);
  if (reloading) return null;
  const channel = typeof params.channel === 'string' ? params.channel : named;
  const theme = publicTheme(channel);

  const retry = () =>
    start(() => {
      // Ask the server again, then re-render the page that failed.
      router.refresh();
      reset();
    });

  if (theme === 'froggo' && channel) {
    return (
      <PondShell channel={channel} community={BRAND.community} homeHref={null} tabs={[]}>
        <section className="tlb-panel trw-error" role="alert">
          <Frog className="pond-error-frog" />
          <h1 className="trw-error-title">The pond is a little busy</h1>
          <p className="trw-error-text">{message}</p>
          <button type="button" className="trw-btn trw-btn-primary" onClick={retry} disabled={retrying}>
            {retrying ? 'Trying again…' : 'Try again'}
          </button>
        </section>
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
          <section className="tlb-panel trw-error" role="alert">
            <h1 className="trw-error-title">The pond is a little busy</h1>
            <p className="trw-error-text">{message}</p>
            <button type="button" className="trw-btn trw-btn-primary" onClick={retry} disabled={retrying}>
              {retrying ? 'Trying again…' : 'Try again'}
            </button>
          </section>
        </main>
        <footer className="tlb-footer">
          Powered by <strong>{BRAND.name}</strong>
        </footer>
      </div>
    </div>
  );
}
