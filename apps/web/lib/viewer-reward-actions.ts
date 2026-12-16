'use server';

import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { openTwitchStream, rewardRedeemStore } from '@refx/database';
import {
  TWITCH_REWARD_NUDGE_CHANNEL,
  redeemReward,
  webRewards,
  type RewardRedeemResult,
  type TwitchRewardNudge,
} from '@refx/shared';
import { clientIp } from './public-rate-limit';
import { getRedis } from './redis';
import { readViewer } from './viewer-session';
import { viewerActionAllowed, viewerRedeemAllowed } from './viewer-rate-limit';
import { viewerRewardRoles } from './viewer-roles';
import { redeemMessage, type ViewerRedeemReason } from './viewer-rewards';
import { loadViewerSite, viewerSitePath } from './viewer-site';

/**
 * Redeem a reward from the viewer site (/c/<channel>). A server action: a
 * POST with Next's Origin check, and the session cookie is sameSite lax.
 *
 * In order: a per-IP limit on every call (before anything is read, so a
 * script without a session can't make it hit the database for free), the
 * site's gates (read fresh: a switched-off site or reward refuses at once,
 * and only the server the channel belongs to has a site), the reward among
 * the ones on the web (a hidden or unknown reward answers exactly the same,
 * before the session or Twitch is asked anything), the viewer's session for
 * this server, the redeem limits (per viewer and per IP; refused when Redis
 * can't count), the viewer's roles for pricing (asked of Twitch again for a
 * mod or VIP, never taken from the cache), the live state, then the shared
 * redeemReward, the same one
 * chat uses: the same checks, cooldowns, limits and charge, in one
 * transaction, and the idempotency key so a double click or a retry never
 * pays twice. The redemption is saved unscreened and the bot is nudged to
 * check and announce it (or refund it).
 *
 * The answer is a message for the viewer and the new balance; never internals.
 */

export interface ViewerRedeemOutcome {
  ok: boolean;
  message: string;
  reason?: ViewerRedeemReason;
  /** The balance after paying (null when nothing was charged or it's unknown). */
  balance?: number | null;
}

const GUILD_ID = /^\d{17,20}$/;
/** Far more than a reward keeps (TWITCH_REWARD_INPUT_MAX): the redeem refuses it as too long. */
const INPUT_READ_MAX = 4_000;
const PUBLISH_WAIT_MS = 300;

/** Tell the bot to look now. Only a nudge: never waits long, never fails the redeem. */
async function nudgeBot(nudge: TwitchRewardNudge): Promise<void> {
  const sent = getRedis()
    .publish(TWITCH_REWARD_NUDGE_CHANNEL, JSON.stringify(nudge))
    .catch(() => 0);
  await Promise.race([sent, new Promise((resolve) => setTimeout(resolve, PUBLISH_WAIT_MS))]);
}

export async function redeemRewardAction(
  guildId: unknown,
  rewardId: unknown,
  input: unknown,
  idempotencyKey: unknown,
): Promise<ViewerRedeemOutcome> {
  const unavailable: ViewerRedeemOutcome = {
    ok: false,
    reason: 'unavailable',
    message: 'This reward can’t be redeemed here right now.',
  };
  if (typeof guildId !== 'string' || !GUILD_ID.test(guildId)) return unavailable;
  if (typeof rewardId !== 'string' || rewardId.length === 0 || rewardId.length > 100) {
    return unavailable;
  }
  const text = typeof input === 'string' ? input.slice(0, INPUT_READ_MAX) : '';
  const ip = clientIp(await headers());
  if (!(await viewerActionAllowed(ip))) {
    return {
      ok: false,
      reason: 'rate_limited',
      message: redeemMessage({ ok: false, reason: 'rate_limited', title: '', currency: '' }),
    };
  }

  const site = await loadViewerSite(guildId);
  if (!site) return unavailable;
  const { config } = site;
  // Only the rewards the site shows: a disabled or hidden one is "unavailable", like an unknown id.
  const reward = webRewards(config.rewards).find((entry) => entry.id === rewardId);
  if (!reward) return unavailable;
  const currency = config.points.name;
  const refused = (reason: ViewerRedeemReason, retryAfterMs?: number): ViewerRedeemOutcome => ({
    ok: false,
    reason,
    message: redeemMessage({ ok: false, reason, title: reward.title, currency, retryAfterMs }),
  });

  const viewer = await readViewer(guildId);
  if (!viewer) return refused('signin');
  if (!(await viewerRedeemAllowed(guildId, viewer.sub, ip))) return refused('rate_limited');

  const [roles, stream] = await Promise.all([
    viewerRewardRoles(guildId, site.channel, viewer.sub, { fresh: true }),
    openTwitchStream(guildId),
  ]);

  let result: RewardRedeemResult;
  try {
    result = await redeemReward(rewardRedeemStore(), {
      guildId,
      config,
      reward,
      viewer: { userId: viewer.sub, login: viewer.login, displayName: viewer.name },
      roles,
      input: text,
      source: 'WEB',
      live: stream.live,
      streamId: stream.streamId,
      idempotencyKey: typeof idempotencyKey === 'string' ? idempotencyKey : null,
    });
  } catch (err) {
    // The charge was in the same transaction, so it was rolled back too.
    console.error('Viewer reward redeem failed', { guildId, rewardId, err });
    return refused('error');
  }

  if (!result.ok) {
    // The same click again (a retry or a double click): the first went through.
    if (result.reason === 'duplicate' && result.redemption) {
      return { ok: true, message: redeemMessage({ ok: false, reason: 'duplicate', title: reward.title, currency }) };
    }
    return refused(result.reason, result.retryAfterMs);
  }

  await nudgeBot({ guildId, redemptionId: result.redemption.id });
  revalidatePath(viewerSitePath(site.channel));
  revalidatePath(viewerSitePath(site.channel, 'me'));
  return {
    ok: true,
    balance: result.balance,
    message: redeemMessage({
      ok: true,
      title: reward.title,
      price: result.price,
      currency,
      balance: result.balance,
      done: result.redemption.status === 'DONE',
      // Every web redeem waits for the bot's check before it's announced.
      checking: true,
    }),
  };
}
