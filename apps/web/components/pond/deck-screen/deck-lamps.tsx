'use client';

import { useSyncExternalStore } from 'react';
import { deckObsLabel, deckVtsLabel, type DeckLive } from '../../../lib/frog-deck';

const watch = (changed: () => void) => {
  window.addEventListener('online', changed);
  window.addEventListener('offline', changed);
  return () => {
    window.removeEventListener('online', changed);
    window.removeEventListener('offline', changed);
  };
};

/** What the deck is connected to: on air, OBS or Streamlabs, VTube Studio. */
export function DeckLamps({ live, obs, vts }: { live: DeckLive; obs: boolean; vts: boolean }) {
  const online = useSyncExternalStore(
    watch,
    () => navigator.onLine,
    () => true,
  );
  // What the lamps knew is old by now, so they don't pretend.
  if (!online) {
    return (
      <span className="d-chip pill">
        <span className="lamp" data-tone="bad" aria-hidden />
        No internet
      </span>
    );
  }
  const obsLamp = deckObsLabel(live);
  const vtsLamp = deckVtsLabel(live);
  return (
    <>
      {live.streaming && (
        <span className="d-chip d-chip-live pill">
          <span className="d-dot" aria-hidden />
          Live
        </span>
      )}
      {obs && (
        <span className="d-chip pill">
          <span className="lamp" data-tone={obsLamp.tone} aria-hidden />
          {obsLamp.text}
        </span>
      )}
      {vts && (
        <span className="d-chip pill">
          <span className="lamp" data-tone={vtsLamp.tone} aria-hidden />
          {vtsLamp.text}
        </span>
      )}
    </>
  );
}
