'use client';

import { useEffect, useState } from 'react';
import { formatClock } from '../../../lib/stream-schedule';

const TICK_MS = 20_000;

export interface VisitorClock {
  now: number;
  /** The visitor's time zone; undefined until the page is running in their browser. */
  zone: string | undefined;
}

/**
 * The time where the visitor is. Starts as the server's own time, so the first
 * picture is the server's exactly, and then keeps itself fresh.
 */
export function useVisitorClock(serverNow: number): VisitorClock {
  const [clock, setClock] = useState<VisitorClock>({ now: serverNow, zone: undefined });
  useEffect(() => {
    let zone: string | undefined;
    try {
      zone = Intl.DateTimeFormat().resolvedOptions().timeZone || undefined;
    } catch {
      zone = undefined;
    }
    const tick = () => setClock({ now: Date.now(), zone });
    tick();
    const timer = setInterval(tick, TICK_MS);
    return () => clearInterval(timer);
  }, []);
  return clock;
}

/** Whether the visitor's clock reads the same as hers at that moment. */
export function sameClock(instant: number, zone: string, visitor: string | undefined): boolean {
  return !visitor || formatClock(instant, zone, 'long') === formatClock(instant, visitor, 'long');
}
