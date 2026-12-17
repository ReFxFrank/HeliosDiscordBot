import { BRAND } from '@refx/shared';
import {
  TTS_QUEUE_POLL_MS,
  TTS_QUEUE_RECHECK_MS,
  ttsQueueRechecks,
  type TtsQueueAccess,
  type TtsQueueItem,
} from '../../../../../lib/tts-queue';
import { TtsModQueue } from './tts-mod-queue';
import { TtsQueueRefresher } from './tts-queue-refresher';

/**
 * What the queue page shows under the viewer bar, for each kind of visitor
 * (see ttsQueueAccess): the queue itself for the broadcaster and mods, and
 * for anyone else a short note and no messages. Plain props, so the dev
 * preview renders it with made-up rows (`demo`: the buttons answer locally).
 */
export function TtsQueueBody({
  guildId,
  channel,
  access,
  approval,
  pending,
  upNext,
  maxAgeMinutes,
  demo = false,
  highlight,
}: {
  guildId: string;
  channel: string;
  access: TtsQueueAccess;
  /** tts.requireApproval: whether new messages wait for a mod at all. */
  approval: boolean;
  pending: TtsQueueItem[];
  upNext: TtsQueueItem[];
  maxAgeMinutes: number;
  demo?: boolean;
  highlight?: readonly string[];
}) {
  if (access.kind === 'staff') {
    return (
      <TtsModQueue
        guildId={guildId}
        approval={approval}
        pending={pending}
        upNext={upNext}
        maxAgeMinutes={maxAgeMinutes}
        demo={demo}
        highlight={highlight}
      />
    );
  }

  const note =
    access.kind === 'signin'
      ? {
          title: 'For the channel’s mods',
          body: `Mods of twitch.tv/${channel} approve or reject TTS messages here before they play. Sign in with Twitch above to see them.`,
        }
      : access.kind === 'unchecked'
        ? {
            title: 'Checking with Twitch…',
            body: 'Twitch didn’t answer whether you’re a mod just now. This page tries again by itself every few seconds.',
          }
        : access.kind === 'denied'
          ? {
              title: 'Only the channel’s mods can see this',
              body: `This is where ${channel}’s mods check TTS messages before they play. If you were just made a mod, give it a few minutes: this page checks again by itself.`,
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
    <section className="tlb-panel trw-history" aria-labelledby="trw-queue-note-title">
      <h2 id="trw-queue-note-title" className="trw-section-title">
        {note.title}
      </h2>
      <p className="trw-empty">{note.body}</p>
      {/* Signed in but not let in this time: keep checking, so a mod is never stuck here. */}
      {!demo && ttsQueueRechecks(access) && (
        <TtsQueueRefresher intervalMs={access.kind === 'unchecked' ? TTS_QUEUE_POLL_MS : TTS_QUEUE_RECHECK_MS} />
      )}
    </section>
  );
}
