'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

const EVERY_MS = 20_000;

/**
 * Keeps the open song queue current without reloading it (a reload would cut
 * the record and the frog off mid-move): while the tab can be seen it asks the
 * server again every 20 s, and at once on coming back. Without JavaScript the
 * page reloads itself instead. Renders nothing else.
 */
export function SongRefresh() {
  const router = useRouter();
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined;
    // Offline, a failed refresh would swap the page for the browser's error.
    const refresh = () => {
      if (navigator.onLine) router.refresh();
    };
    const start = () => {
      clearInterval(timer);
      timer = document.visibilityState === 'visible' ? setInterval(refresh, EVERY_MS) : undefined;
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') refresh();
      start();
    };
    start();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [router]);
  return (
    <noscript>
      <meta httpEquiv="refresh" content="20" />
    </noscript>
  );
}
