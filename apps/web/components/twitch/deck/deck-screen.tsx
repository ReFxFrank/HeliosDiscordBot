'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Maximize2, Minimize2 } from 'lucide-react';
import type { TwitchBonkOverlayStatus, TwitchDeckButton, TwitchDeckConfig } from '@refx/shared';
import { deckPress } from '../../../lib/frog-deck-actions';
import { deckLive, type DeckPressResult } from '../../../lib/frog-deck';
import { demoPress, useDeckStatus } from './deck-status';
import { DeckPanel } from './deck-panel';

/**
 * The deck alone, for a tablet, a phone, a second screen or an OBS Custom
 * Browser Dock (/servers/<id>/twitch/deck/screen): no sidebar, the buttons
 * as big as the screen allows, and a button to go properly full screen.
 */

/** Asks the browser for real full screen (hidden where it can't, like an iPhone or an OBS dock). */
export function DeckFullscreenTool() {
  const [supported, setSupported] = useState(false);
  const [active, setActive] = useState(false);
  useEffect(() => {
    setSupported(typeof document !== 'undefined' && document.fullscreenEnabled === true);
    const onChange = () => setActive(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);
  if (!supported) return null;
  return (
    <button
      type="button"
      className="fd-tool"
      onClick={() => {
        if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
        else void document.documentElement.requestFullscreen().catch(() => undefined);
      }}
    >
      {active ? <Minimize2 aria-hidden /> : <Maximize2 aria-hidden />}
      {active ? 'Exit full screen' : 'Full screen'}
    </button>
  );
}

export function DeckScreen({
  guildId,
  deck,
  initialStatus,
  backHref,
  demo = false,
}: {
  guildId: string;
  deck: TwitchDeckConfig;
  initialStatus: TwitchBonkOverlayStatus | null;
  backHref: string;
  demo?: boolean;
}) {
  const status = useDeckStatus(guildId, initialStatus, !demo);
  const live = useMemo(() => deckLive(status, deck.buttons), [status, deck.buttons]);
  const onPress = useCallback(
    async (button: TwitchDeckButton, confirm: boolean): Promise<DeckPressResult> =>
      demo ? demoPress(button) : deckPress(guildId, button.id, { confirm }),
    [demo, guildId],
  );
  return (
    <div className="fd-screen">
      <DeckPanel
        buttons={deck.buttons}
        columns={deck.columns}
        live={live}
        onPress={onPress}
        tools={
          <>
            <DeckFullscreenTool />
            <a className="fd-tool" href={backHref}>
              <ArrowLeft aria-hidden />
              Dashboard
            </a>
          </>
        }
        empty={
          <>
            <h3>Your deck is empty</h3>
            <p>Add buttons on the dashboard’s Frog Deck page, then come back here.</p>
          </>
        }
      />
    </div>
  );
}
