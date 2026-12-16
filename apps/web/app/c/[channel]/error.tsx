'use client';

import { useTransition } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { BRAND } from '@refx/shared';
import { FrogField } from '../../../components/twitch/leaderboard/frog-field';
import { nunito, publicTheme } from '../../../components/twitch/public-theme';
import { BrandMark } from '../../../components/ui/brand-mark';
import { useStalePageReload } from '../../../lib/use-stale-page-reload';
import '../../leaderboard/[guildId]/twitch/leaderboard.css';
import './rewards.css';

/**
 * When the rewards site or the viewer's page can't be built (the database or
 * Twitch didn't answer): the channel's own theme (frogs and lilies on
 * thesleepyfroggo), a plain "try again in a moment" and a Try again button,
 * never Next's default error page. Nothing about the error is shown.
 */
export default function ViewerSiteError({ error, reset }: { error: Error; reset: () => void }) {
  const params = useParams<{ channel?: string }>();
  const router = useRouter();
  const [retrying, start] = useTransition();
  // A page left open across a site update: one reload fixes it.
  const reloading = useStalePageReload(error);
  if (reloading) return null;
  const theme = publicTheme(typeof params.channel === 'string' ? params.channel : null);

  const retry = () =>
    start(() => {
      // Ask the server again, then re-render the page that failed.
      router.refresh();
      reset();
    });

  return (
    <div className={`tlb ${nunito.variable}`} data-theme={theme}>
      <div className="tlb-backdrop" aria-hidden />
      {theme === 'froggo' && <FrogField />}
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
            <p className="trw-error-text">
              The rewards couldn’t be loaded just now. Nothing was charged. Try again in a moment.
            </p>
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
