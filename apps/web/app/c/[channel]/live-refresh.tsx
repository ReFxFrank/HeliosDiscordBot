'use client';

import { useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';
import {
  VIEWER_STATE_POLL_MS,
  nextPollDelay,
  viewerStateHref,
  viewerStateKey,
  type ViewerRewardsState,
} from '../../../lib/viewer-rewards';

/**
 * Keeps an open viewer-site page current without reloading it: while the tab
 * is visible it asks the state endpoint every 15 s (60 s after a failure),
 * and when the answer differs from what the page was rendered with (a redeem
 * somewhere, a refund, the stream going live) it refreshes the server-rendered
 * page. Hidden tabs don't poll; coming back polls at once when a poll is due.
 *
 * It waits while a confirm sheet is open, so the page doesn't move under
 * someone about to press Redeem (the next poll after it closes refreshes).
 * Renders nothing.
 */
export function LiveRefresh({
  guildId,
  view,
  stateKey,
}: {
  guildId: string;
  view: 'rewards' | 'me';
  /** viewerStateKey of the state the page was rendered from. */
  stateKey: string;
}) {
  const router = useRouter();
  const shown = useRef(stateKey);
  // A refresh (or the card's own after a redeem) renders a new key.
  useEffect(() => {
    shown.current = stateKey;
  }, [stateKey]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let stopped = false;
    let inFlight = false;
    let lastPoll = Date.now();
    let failed = false;

    const schedule = (ms: number) => {
      if (timer) clearTimeout(timer);
      timer = stopped ? null : setTimeout(poll, ms);
    };

    async function poll() {
      timer = null;
      if (stopped || inFlight) return;
      // Hidden: stop until the tab is visible again.
      if (document.visibilityState !== 'visible') return;
      inFlight = true;
      lastPoll = Date.now();
      try {
        const res = await fetch(viewerStateHref(guildId, view), {
          cache: 'no-store',
          credentials: 'same-origin',
          headers: { accept: 'application/json' },
        });
        if (res.status === 404) {
          // The site was switched off (or the reward list emptied): let the page say so.
          stopped = true;
          router.refresh();
          return;
        }
        if (!res.ok) {
          failed = true;
          return;
        }
        const state = (await res.json()) as ViewerRewardsState;
        failed = false;
        const key = viewerStateKey(state, view);
        if (key !== shown.current && !document.querySelector('.trw-sheet')) {
          shown.current = key;
          router.refresh();
        }
      } catch {
        failed = true;
      } finally {
        inFlight = false;
        if (!stopped) schedule(nextPollDelay(failed));
      }
    }

    const onVisible = () => {
      if (document.visibilityState !== 'visible' || stopped) return;
      const due = lastPoll + nextPollDelay(failed) - Date.now();
      schedule(Math.max(0, due));
    };

    schedule(VIEWER_STATE_POLL_MS);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [guildId, view, router]);

  return null;
}
