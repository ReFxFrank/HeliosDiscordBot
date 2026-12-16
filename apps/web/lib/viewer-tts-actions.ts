'use server';

import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { openTwitchStream, ttsWebStore } from '@refx/database';
import {
  TWITCH_TTS_NUDGE_CHANNEL,
  sendWebTts,
  type TwitchTtsNudge,
  type WebTtsResult,
} from '@refx/shared';
import { clientIp } from './public-rate-limit';
import { getRedis } from './redis';
import { readViewer } from './viewer-session';
import { viewerActionAllowed, viewerTtsAllowed } from './viewer-rate-limit';
import { viewerRewardRoles } from './viewer-roles';
import { loadViewerSite, viewerSitePath } from './viewer-site';
import { ttsSendMessage, type ViewerTtsReason } from './viewer-tts';

/**
 * Send a TTS message from the viewer site (/c/<channel>/tts). A server
 * action: a POST with Next's Origin check, and the session cookie is sameSite
 * lax.
 *
 * In order, like a reward redeem: a per-IP limit on every call (before
 * anything is read), the TTS page's gates (read fresh: TTS, its website
 * option and the site, and only the server the channel belongs to), the
 * viewer's session for this server, the TTS limits (per viewer and per IP;
 * refused when Redis can't count), the viewer's roles for the price (asked of
 * Twitch again, never taken from the cache), the live state, then the shared
 * sendWebTts: chat's checks, the charge and the request row in one
 * transaction, with the idempotency key so a double click or a retry never
 * pays twice. The bot is nudged to check it and queue it (or refund it).
 *
 * The answer is a message for the viewer and the new balance; never internals.
 */

export interface ViewerTtsOutcome {
  ok: boolean;
  message: string;
  reason?: ViewerTtsReason;
  /** The balance after paying (null when nothing was charged or it's unknown). */
  balance?: number | null;
}

const GUILD_ID = /^\d{17,20}$/;
/** Far more than any message keeps: the send refuses it as too long. */
const TEXT_READ_MAX = 8_000;
const PUBLISH_WAIT_MS = 300;

/** Tell the bot to look now. Only a nudge: never waits long, never fails the send. */
async function nudgeBot(nudge: TwitchTtsNudge): Promise<void> {
  const sent = getRedis()
    .publish(TWITCH_TTS_NUDGE_CHANNEL, JSON.stringify(nudge))
    .catch(() => 0);
  await Promise.race([sent, new Promise((resolve) => setTimeout(resolve, PUBLISH_WAIT_MS))]);
}

export async function sendTtsAction(
  guildId: unknown,
  text: unknown,
  voice: unknown,
  idempotencyKey: unknown,
): Promise<ViewerTtsOutcome> {
  const unavailable: ViewerTtsOutcome = {
    ok: false,
    reason: 'unavailable',
    message: 'TTS can’t be sent here right now.',
  };
  if (typeof guildId !== 'string' || !GUILD_ID.test(guildId)) return unavailable;
  const message = typeof text === 'string' ? text.slice(0, TEXT_READ_MAX) : '';
  const picked = typeof voice === 'string' ? voice.slice(0, 64) : '';
  const ip = clientIp(await headers());
  if (!(await viewerActionAllowed(ip))) {
    return {
      ok: false,
      reason: 'rate_limited',
      message: ttsSendMessage({ ok: false, reason: 'rate_limited', currency: '', maxChars: 0 }),
    };
  }

  const site = await loadViewerSite(guildId, 'tts');
  if (!site) return unavailable;
  const { config } = site;
  const currency = config.points.name;
  const refused = (reason: ViewerTtsReason, retryAfterMs?: number): ViewerTtsOutcome => ({
    ok: false,
    reason,
    message: ttsSendMessage({ ok: false, reason, currency, maxChars: config.tts.maxChars, retryAfterMs }),
  });

  const viewer = await readViewer(guildId);
  if (!viewer) return refused('signin');
  if (!(await viewerTtsAllowed(guildId, viewer.sub, ip))) return refused('rate_limited');

  const [roles, stream] = await Promise.all([
    viewerRewardRoles(guildId, site.channel, viewer.sub, { fresh: true }),
    openTwitchStream(guildId),
  ]);

  let result: WebTtsResult;
  try {
    result = await sendWebTts(ttsWebStore(), {
      guildId,
      config,
      viewer: { userId: viewer.sub, login: viewer.login, displayName: viewer.name },
      roles,
      text: message,
      voice: picked,
      live: stream.live,
      streamId: stream.streamId,
      idempotencyKey,
    });
  } catch (err) {
    // The charge was in the same transaction, so it was rolled back too.
    console.error('Viewer TTS send failed', { guildId, err });
    return refused('error');
  }

  if (!result.ok) {
    // The same click again (a retry or a double click): the first went through.
    if (result.reason === 'duplicate' && result.request) {
      return { ok: true, message: ttsSendMessage({ ok: false, reason: 'duplicate', currency, maxChars: 0 }) };
    }
    return refused(result.reason, result.retryAfterMs);
  }

  await nudgeBot({ guildId, requestId: result.request.id });
  revalidatePath(viewerSitePath(site.channel, 'tts'));
  return {
    ok: true,
    balance: result.balance,
    message: ttsSendMessage({ ok: true, price: result.price, currency, balance: result.balance }),
  };
}
