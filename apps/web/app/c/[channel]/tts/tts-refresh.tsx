'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { TTS_REFRESH_MS } from '../../../../lib/viewer-tts';

/**
 * While one of the viewer's messages is still on its way (being checked, in
 * the queue, playing), re-render the page every few seconds so its status
 * moves on by itself. Only while the tab is visible; renders nothing.
 */
export function TtsRefresh({ active }: { active: boolean }) {
  const router = useRouter();
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') router.refresh();
    }, TTS_REFRESH_MS);
    return () => clearInterval(timer);
  }, [active, router]);
  return null;
}
