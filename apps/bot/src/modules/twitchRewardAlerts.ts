import {
  buildRewardAlert,
  pushRewardAlert,
  type TwitchReward,
  type TwitchRewardAlertBody,
} from '@refx/shared';
import { findBlockedTerm } from '../lib/twitchChat/filters';
import { redis } from '../services/redis';
import type { ChannelState, ChatRuntime } from './twitchChatRuntime';

/**
 * Reward alerts: the on-screen card (the OBS overlay at /overlay/rewards/<key>)
 * for a redeem that went through. Called once per redeem, after the charge
 * and the redemption row are saved: by the chat command (twitchRewards) and,
 * for the viewer site, by the outbox once a web redeem passes its checks
 * (never on its announcement retries). Refused or refunded redeems never get here.
 */

/** A redeem that went through. */
export interface RewardAlertRedeem {
  /** The redemption's id. */
  id: string;
  source: 'chat' | 'web';
  /** Who redeemed it (display name). */
  viewer: string;
  /** The reward as configured now (undefined: deleted since, the saved title is used). */
  reward:
    Pick<TwitchReward, 'title' | 'color' | 'icon' | 'input' | 'sound' | 'soundVolume'> | undefined;
  /** The reward's name as saved on the redemption. */
  title: string;
  /** What they actually paid. */
  cost: number;
  /** What they typed (already cleaned), or null. */
  input: string | null;
}

/**
 * The alert for a redeem, or null while the overlay is switched off. The text
 * goes through the channel's blocked terms once more (for everyone, mods
 * included: it's on stream), and a hit only drops the text, not the alert.
 */
export function rewardAlertFor(
  state: Pick<ChannelState, 'config' | 'blocked' | 'broadcasterId'>,
  redeem: RewardAlertRedeem,
): TwitchRewardAlertBody | null {
  const { rewards, points } = state.config;
  if (!rewards.overlay.enabled) return null;
  const text = rewards.overlay.showInput ? (redeem.input?.trim() ?? '') : '';
  const blocked = Boolean(
    text &&
    state.blocked &&
    findBlockedTerm(state.blocked, text, `${state.broadcasterId}:reward-alert:${redeem.id}`),
  );
  return buildRewardAlert({
    id: redeem.id,
    source: redeem.source,
    viewer: redeem.viewer,
    reward: {
      title: redeem.title,
      color: redeem.reward?.color,
      icon: redeem.reward?.icon,
      sound: redeem.reward?.sound,
      soundVolume: redeem.reward?.soundVolume,
      input: redeem.reward?.input,
    },
    cost: redeem.cost,
    currency: points.name.trim() || 'points',
    input: text || null,
    showInput: rewards.overlay.showInput,
    inputBlocked: blocked,
  });
}

/**
 * Push the redeem's alert for the overlay. Never throws, and callers don't
 * wait for it: Redis queues commands while it's down, and a redeem (or the
 * web outbox) must never hang on an alert.
 */
export function sendRewardAlert(
  rt: Pick<ChatRuntime, 'ctx'>,
  state: Pick<ChannelState, 'config' | 'blocked' | 'broadcasterId' | 'guildId' | 'login'>,
  redeem: RewardAlertRedeem,
): Promise<void> {
  return (async () => {
    const alert = rewardAlertFor(state, redeem);
    if (alert) await pushRewardAlert(redis, state.guildId, alert);
  })().catch((err: unknown) => {
    rt.ctx.logger.warn(
      { err, channel: state.login, id: redeem.id },
      'Twitch reward alert push failed',
    );
  });
}
