'use client';

import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import type { DashStatus } from '../../lib/dash-status';

const POLL_MS = 20_000;

const StatusContext = createContext<DashStatus | null>(null);

/** What the stream is doing, for the frame around every dashboard page (null until it is known). */
export const useDashStatus = () => useContext(StatusContext);

/** Asks again every 20 seconds while the dashboard is in view. `fixed`: use this instead (previews). */
export function DashStatusProvider({
  guildId,
  fixed,
  children,
}: {
  guildId: string;
  fixed?: DashStatus;
  children: ReactNode;
}) {
  const [status, setStatus] = useState<DashStatus | null>(fixed ?? null);
  const preview = fixed !== undefined;

  useEffect(() => {
    if (preview) return;
    let gone = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let last = 0;
    const ask = async () => {
      clearTimeout(timer);
      if (document.hidden) return; // coming back asks again
      last = Date.now();
      try {
        const answer = await fetch(`/api/servers/${guildId}/status`, { cache: 'no-store' });
        if (gone) return;
        if (answer.ok) setStatus((await answer.json()) as DashStatus);
        else if (answer.status === 401 || answer.status === 404) return setStatus(null);
      } catch {
        // No connection for a moment: keep what we knew.
      }
      if (!gone) {
        clearTimeout(timer);
        timer = setTimeout(ask, POLL_MS);
      }
    };
    const back = () => {
      if (!document.hidden && Date.now() - last > 5_000) void ask();
    };
    void ask();
    document.addEventListener('visibilitychange', back);
    return () => {
      gone = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', back);
    };
  }, [guildId, preview]);

  return <StatusContext.Provider value={status}>{children}</StatusContext.Provider>;
}
