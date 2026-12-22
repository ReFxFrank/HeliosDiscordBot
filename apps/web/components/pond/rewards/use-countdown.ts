import { useEffect, useState } from 'react';
import { countdownSeconds } from '../../../lib/viewer-rewards';

/**
 * Seconds left until `until`, counted on this device from the server's clock
 * at render: a wrong device clock doesn't matter, and every refresh (a newer
 * `serverNow`) starts counting from its own moment.
 */
export function useCountdown(until: number | null, serverNow: number): number {
  const [left, setLeft] = useState(() => countdownSeconds(until, serverNow, 0, 0));
  useEffect(() => {
    if (!until) return;
    const shownAt = Date.now();
    const tick = () => setLeft(countdownSeconds(until, serverNow, shownAt, Date.now()));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [until, serverNow]);
  return left;
}
