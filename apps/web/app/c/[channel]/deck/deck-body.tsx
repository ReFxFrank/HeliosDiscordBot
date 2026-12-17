import { BRAND, type TwitchDeckButton } from '@refx/shared';
import type { DeckLive } from '../../../../lib/frog-deck';
import {
  TTS_QUEUE_POLL_MS,
  TTS_QUEUE_RECHECK_MS,
  ttsQueueRechecks,
  type TtsQueueAccess,
} from '../../../../lib/tts-queue';
import { ModDeck } from '../../../../components/twitch/deck/mod-deck';
import { TtsQueueRefresher } from '../tts/queue/tts-queue-refresher';

/**
 * What the mods' Frog Deck page shows under the viewer bar, for each kind of
 * visitor (the same access as the mods' TTS queue): the deck for the
 * broadcaster and mods (only the buttons marked for mods), and for anyone
 * else a short note and no buttons. Plain props, so the dev preview renders
 * it with made-up buttons (`demo`: presses answer locally).
 */
export function DeckBody({
  guildId,
  channel,
  access,
  buttons,
  columns,
  live,
  demo = false,
}: {
  guildId: string;
  channel: string;
  access: TtsQueueAccess;
  buttons: TwitchDeckButton[];
  columns: number;
  live: DeckLive;
  demo?: boolean;
}) {
  if (access.kind === 'staff') {
    return (
      <ModDeck
        guildId={guildId}
        buttons={buttons}
        columns={columns}
        initialLive={live}
        demo={demo}
      />
    );
  }

  const note =
    access.kind === 'signin'
      ? {
          title: 'For the channel’s mods',
          body: `Mods of twitch.tv/${channel} can press the streamer’s Frog Deck here: scenes, expressions and more. Sign in with Twitch above to use it.`,
        }
      : access.kind === 'unchecked'
        ? {
            title: 'Checking with Twitch…',
            body: 'Twitch didn’t answer whether you’re a mod just now. This page tries again by itself every few seconds.',
          }
        : access.kind === 'denied'
          ? {
              title: 'Only the channel’s mods can use this',
              body: `This is ${channel}’s Frog Deck for mods. If you were just made a mod, give it a few minutes: this page checks again by itself.`,
            }
          : access.check === 'reconnect'
            ? {
                title: 'Mods can’t be checked yet',
                body: `The streamer needs to reconnect their Twitch account on the ${BRAND.name} dashboard so mods can be recognised here. Until then only the streamer can use this page.`,
              }
            : {
                title: 'Mods can’t be checked yet',
                body: `The channel’s Twitch account isn’t connected to ${BRAND.name}, so nobody can be checked here. The streamer can connect it on the dashboard.`,
              };

  return (
    <section className="tlb-panel trw-history" aria-labelledby="fd-note-title">
      <h2 id="fd-note-title" className="trw-section-title">
        {note.title}
      </h2>
      <p className="trw-empty">{note.body}</p>
      {/* Signed in but not let in this time: keep checking, so a mod is never stuck here. */}
      {!demo && ttsQueueRechecks(access) && (
        <TtsQueueRefresher
          intervalMs={access.kind === 'unchecked' ? TTS_QUEUE_POLL_MS : TTS_QUEUE_RECHECK_MS}
        />
      )}
    </section>
  );
}
