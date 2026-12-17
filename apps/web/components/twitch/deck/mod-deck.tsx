'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { DECK_OBS_RESULTS_MAX, type TwitchDeckButton } from '@refx/shared';
import {
  DECK_RESULT_WAIT_MS,
  DECK_STATUS_POLL_MS,
  deckButtonTarget,
  type DeckLive,
  type DeckPressResult,
} from '../../../lib/frog-deck';
import { modDeckPress, modDeckStatus } from '../../../lib/viewer-deck-actions';
import { demoPress } from './deck-editor';
import { DeckPanel } from './deck-panel';
import { DeckFullscreenTool } from './deck-screen';

/**
 * The mods' Frog Deck: the streamer's buttons marked for mods, press only,
 * with the same live state as hers. Asks for the state every two seconds
 * while visible; if the visitor stops being let in (unmodded, signed out, the
 * deck switched off), the page renders again and shows why; if only the
 * status limit was hit, it keeps what it shows and asks less often for a
 * while. OBS's answers come back only for the presses made here: the deck
 * asks for those press ids until each is answered or given up on.
 * `demo` (dev preview): presses answer locally and nothing is polled.
 */

/** How much longer the deck waits between asks while the status limit is hit. */
const BUSY_BACKOFF = 5;
export function ModDeck({
  guildId,
  buttons,
  columns,
  initialLive,
  demo = false,
}: {
  guildId: string;
  buttons: TwitchDeckButton[];
  columns: number;
  initialLive: DeckLive;
  demo?: boolean;
}) {
  const router = useRouter();
  const [live, setLive] = useState<DeckLive>(initialLive);
  /** Press ids waiting for OBS's answer, and until when. */
  const waiting = useRef(new Map<string, number>());

  useEffect(() => {
    if (demo) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      let delay = DECK_STATUS_POLL_MS;
      if (document.visibilityState === 'visible') {
        const now = Date.now();
        for (const [id, until] of waiting.current) if (now > until) waiting.current.delete(id);
        try {
          const next = await modDeckStatus(
            guildId,
            [...waiting.current.keys()].slice(-DECK_OBS_RESULTS_MAX),
          );
          if (stopped) return;
          if (next.live) {
            // Answered: the panel takes it from this state, so stop asking.
            for (const result of next.live.results) waiting.current.delete(result.id);
            setLive(next.live);
          } else if (next.busy) {
            // Too many asks from this address for now: keep what's shown.
            delay = DECK_STATUS_POLL_MS * BUSY_BACKOFF;
          } else {
            // No longer let in (or the deck closed): the page says why.
            router.refresh();
          }
        } catch {
          // Offline for a moment: try again.
        }
      }
      if (!stopped) timer = setTimeout(tick, delay);
    };
    timer = setTimeout(tick, DECK_STATUS_POLL_MS);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [demo, guildId, router]);

  const onPress = useCallback(
    async (button: TwitchDeckButton, confirm: boolean): Promise<DeckPressResult> => {
      if (demo) return demoPress(button);
      const result = await modDeckPress(guildId, button.id, confirm);
      if (result.ok && result.pressId)
        waiting.current.set(result.pressId, Date.now() + DECK_RESULT_WAIT_MS);
      if (result.reason === 'gone' || result.reason === 'signin' || result.reason === 'unavailable')
        router.refresh();
      return result;
    },
    [demo, guildId, router],
  );

  const targets = new Set(buttons.map((button) => deckButtonTarget(button.action)));

  return (
    <DeckPanel
      buttons={buttons}
      columns={columns}
      live={live}
      onPress={onPress}
      subtitle="For mods"
      pills={{ obs: targets.has('obs'), vts: targets.has('vts') }}
      tools={<DeckFullscreenTool />}
      empty={
        <>
          <h3>No buttons for mods yet</h3>
          <p>The streamer hasn’t marked any deck buttons for mods.</p>
        </>
      }
    />
  );
}
