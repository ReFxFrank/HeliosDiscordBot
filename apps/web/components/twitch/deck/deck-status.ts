'use client';

import { useEffect, useState } from 'react';
import type { TwitchBonkOverlayStatus, TwitchDeckButton } from '@refx/shared';
import { deckStatus } from '../../../lib/frog-deck-actions';
import { DECK_STATUS_POLL_MS, deckObsCommand, type DeckPressResult } from '../../../lib/frog-deck';

/** What the deck editor and the full screen deck share: the overlay's status, and a preview's answers. */

/** Polls the overlay's status every two seconds while the tab is visible. */
export function useDeckStatus(
  guildId: string,
  initial: TwitchBonkOverlayStatus | null,
  enabled: boolean,
): TwitchBonkOverlayStatus | null {
  const [status, setStatus] = useState(initial);
  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      if (document.visibilityState === 'visible') {
        try {
          const next = await deckStatus(guildId);
          if (!stopped) setStatus(next.status);
        } catch {
          // Signed out or offline: keep what's shown, try again.
        }
      }
      if (!stopped) timer = setTimeout(tick, DECK_STATUS_POLL_MS);
    };
    timer = setTimeout(tick, DECK_STATUS_POLL_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [guildId, enabled]);
  return status;
}

/** What a preview press answers (no server). */
export function demoPress(button: Pick<TwitchDeckButton, 'action'>): DeckPressResult {
  if (deckObsCommand(button.action)) return { ok: true, message: 'Sent to OBS. (preview)' };
  if (button.action.type === 'say') return { ok: true, message: 'Sent to chat. (preview)' };
  return { ok: true, message: 'Sent to VTube Studio. (preview)' };
}
