'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { TTS_QUEUE_POLL_MS } from '../../../../../lib/tts-queue';

/**
 * Re-renders the queue page every few seconds while the tab is visible, for
 * the pages that don't show the queue itself: Twitch didn't answer whether
 * the viewer is a mod, they aren't one (yet), mods can't be checked, or the
 * page asked them to slow down. One bad render then never leaves a mod
 * stuck on a note: the next tick checks again, and the queue comes back by
 * itself once they're let in. Renders nothing.
 */
export function TtsQueueRefresher({ intervalMs = TTS_QUEUE_POLL_MS }: { intervalMs?: number }) {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') router.refresh();
    }, intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs, router]);
  return null;
}
