import {
  ttsAccessCheckNote,
  ttsQueueRecheckMs,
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
      : access.kind === 'denied'
        ? {
            title: 'Only the channel’s mods can see this',
            body: `This is where ${channel}’s mods check TTS messages before they play. If you were just made a mod, give it a few minutes: this page checks again by itself.`,
          }
        : ttsAccessCheckNote(access, 'this page');
  const recheckMs = ttsQueueRecheckMs(access);

  return (
    <section className="tlb-panel trw-history" aria-labelledby="trw-queue-note-title">
      <h2 id="trw-queue-note-title" className="trw-section-title">
        {note.title}
      </h2>
      <p className="trw-empty">{note.body}</p>
      {/* Signed in but not let in this time: keep checking, so a mod is never stuck here. */}
      {!demo && recheckMs !== null && <TtsQueueRefresher intervalMs={recheckMs} />}
    </section>
  );
}
