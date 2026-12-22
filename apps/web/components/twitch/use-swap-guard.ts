'use client';

import { useLayoutEffect, useRef, type KeyboardEvent } from 'react';

/** After a list moves, how long the buttons in it don't answer. */
const SWAP_GUARD_MS = 600;

/**
 * For lists whose rows leave or arrive by themselves: when that happens, other
 * buttons may be under the finger, and a press already on its way isn't meant
 * for them. Returns whether a press should be left alone; `clicks` (the
 * event's detail) is 2 for the second half of a double click.
 */
export function useSwapGuard(items: readonly { id: string }[]): (clicks: number) => boolean {
  const ids = items.map((item) => item.id).join(' ');
  const shown = useRef(ids);
  const holdUntil = useRef(0);
  // Before paint, so no press lands in between.
  useLayoutEffect(() => {
    if (shown.current === ids) return;
    shown.current = ids;
    holdUntil.current = Date.now() + SWAP_GUARD_MS;
  }, [ids]);
  return (clicks) => clicks > 1 || Date.now() < holdUntil.current;
}

/** A held key presses once: it must not answer the next row unread. */
export function noRepeat(e: KeyboardEvent) {
  if (e.repeat && e.key === 'Enter' && e.target instanceof HTMLButtonElement) e.preventDefault();
}
