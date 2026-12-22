'use client';

import type { TwitchDeckButton } from '@refx/shared';
import { deckButtonTarget, type DeckLive } from '../../../lib/frog-deck';
import { useModDeck } from '../../pond/mod-deck/use-mod-deck';
import { DeckPanel } from './deck-panel';
import { DeckFullscreenTool } from './deck-screen';

/**
 * The mods' Frog Deck: the streamer's buttons marked for mods, press only,
 * with the same live state as hers (see useModDeck).
 */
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
  const { live, onPress } = useModDeck(guildId, initialLive, demo);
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
