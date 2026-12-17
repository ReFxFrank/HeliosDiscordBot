'use server';

import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { clientIp } from './public-rate-limit';
import { isTtsQueueStaff, ttsReviewMessage, type TtsReviewOutcome, type TtsReviewReason } from './tts-queue';
import { isTtsReviewDecision, reviewTtsMessage } from './tts-review';
import { isTtsMessageId } from './twitch-tts';
import { viewerActionAllowed, viewerTtsModAllowed } from './viewer-rate-limit';
import { readViewer } from './viewer-session';
import { loadViewerSite, viewerSitePath } from './viewer-site';
import { loadTtsQueueAccess } from './viewer-tts-queue';

/**
 * Approve or reject a waiting TTS message from the mods' queue page
 * (/c/<channel>/tts/queue). A server action: a POST with Next's Origin
 * check, and the session cookie is sameSite lax.
 *
 * In order: the arguments, a per-IP limit on every call (before anything is
 * read), the page's gate (TTS on, and only the server the channel belongs
 * to), the viewer's session for this server, a per-mod limit (refused when
 * Redis can't count), then whether they are the broadcaster or a mod, asked
 * of Twitch again (never a kept answer), so someone unmodded a moment ago
 * can't act. Then the same approve/reject as the dashboard (tts-review.ts):
 * only from waiting, refunded by the bot when rejected, logged with the
 * mod's login.
 *
 * The answer is a message for the mod; never internals.
 */

const GUILD_ID = /^\d{17,20}$/;

const refused = (reason: TtsReviewReason): TtsReviewOutcome => ({
  ok: false,
  reason,
  message: ttsReviewMessage({ ok: false, reason }),
});

export async function reviewQueuedTtsAction(
  guildId: unknown,
  id: unknown,
  decision: unknown,
): Promise<TtsReviewOutcome> {
  if (typeof guildId !== 'string' || !GUILD_ID.test(guildId)) return refused('unavailable');
  if (!isTtsMessageId(id)) return refused('gone');
  if (!isTtsReviewDecision(decision)) return refused('error');

  const ip = clientIp(await headers());
  if (!(await viewerActionAllowed(ip))) return refused('rate_limited');

  const site = await loadViewerSite(guildId, 'ttsqueue');
  if (!site) return refused('unavailable');
  const viewer = await readViewer(guildId);
  if (!viewer) return refused('signin');
  if (!(await viewerTtsModAllowed(guildId, viewer.sub))) return refused('rate_limited');

  const access = await loadTtsQueueAccess(guildId, site.channel, viewer, { fresh: true });
  if (!isTtsQueueStaff(access)) {
    return refused(access.kind === 'signin' ? 'signin' : access.kind === 'unchecked' ? 'unchecked' : 'forbidden');
  }

  let result: Awaited<ReturnType<typeof reviewTtsMessage>>;
  try {
    result = await reviewTtsMessage({
      guildId,
      id,
      decision,
      reviewer: { kind: 'mod-page', twitchUserId: viewer.sub, login: viewer.login },
    });
  } catch (err) {
    console.error('TTS queue review failed', { guildId, err });
    return refused('error');
  }
  revalidatePath(viewerSitePath(site.channel, 'ttsqueue'));
  if (!result.ok) return refused(result.reason);
  return { ok: true, message: ttsReviewMessage({ ok: true, decision }) };
}
