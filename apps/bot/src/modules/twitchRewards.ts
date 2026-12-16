import { createRedemption, lockReward, prisma, rewardUsage } from '@refx/database';
import {
  cleanRewardInput,
  renderRewardMessage,
  rewardActive,
  rewardPrice,
  rewardsListMessage,
  twitchPermissionRank,
  twitchRewardRoles,
  type TwitchChatConfig,
  type TwitchPermission,
  type TwitchReward,
} from '@refx/shared';
import { findBlockedTerm } from '../lib/twitchChat/filters';
import { formatPoints } from '../lib/twitchChat/points';
import type { ChannelState, ChatEvent, Chatter, ChatRuntime } from './twitchChatRuntime';
import { spendPoints } from './twitchPointsData';

/**
 * Rewards: the bot's own redeemables, paid with loyalty points instead of
 * Twitch channel points. "!hydrate" or "!survivor Meg" charges the viewer,
 * records a TwitchRewardRedemption (pending in the streamer's queue on the
 * Rewards page, or done straight away for rewards that skip it) and posts the
 * reward's announcement in chat.
 *
 * Cooldowns and per-stream limits are read from the redemption rows, so they
 * hold across bot restarts. The checks, the charge and the new row happen in
 * one transaction under a lock per reward: two viewers redeeming at once are
 * handled one after the other, and if anything fails the charge is rolled
 * back with it (the viewer keeps their points). None of this may break the
 * rest of chat handling, so the entry point catches.
 */

/** One error reply per person this often, so spam can't drain the send budget. */
const COMPLAINT_GAP_MS = 10_000;
/** A viewer's repeats of the same reward this soon are ignored (each try reads the database). */
const ATTEMPT_GAP_MS = 2_000;

const isStaff = (level: TwitchPermission) =>
  twitchPermissionRank(level) >= twitchPermissionRank('moderator');

/** True when this person hasn't had a reward error reply in the last few seconds. */
function mayComplain(state: ChannelState, userId: string): boolean {
  const key = `rewarde:${userId}`;
  const now = Date.now();
  if ((state.cooldowns.get(key) ?? 0) > now) return false;
  state.cooldowns.set(key, now + COMPLAINT_GAP_MS);
  return true;
}

/** False when this viewer tried this reward a moment ago (the repeat is dropped quietly). */
function mayAttempt(state: ChannelState, rewardId: string, userId: string): boolean {
  const key = `rewarda:${rewardId}:${userId}`;
  const now = Date.now();
  if ((state.cooldowns.get(key) ?? 0) > now) return false;
  state.cooldowns.set(key, now + ATTEMPT_GAP_MS);
  return true;
}

/**
 * The text after the command, as typed (emotes included, since they're part
 * of what the viewer wants), without the "@parent" a chat reply starts with.
 */
export function rewardInputText(event: ChatEvent | undefined, args: readonly string[]): string {
  if (!event) return args.join(' ');
  let text = event.message.text.trim();
  if (event.reply?.parent_user_login) text = text.replace(/^@\S+\s+/, '');
  return text.replace(/^!\S*\s*/, '');
}

/** "45s", "4m 12s", "1h 05m", "2d 3h". */
export function formatWait(seconds: number): string {
  const s = Math.max(1, Math.ceil(seconds));
  if (s < 60) return `${s}s`;
  if (s < 3600) {
    const rest = s % 60;
    return rest ? `${Math.floor(s / 60)}m ${rest}s` : `${s / 60}m`;
  }
  if (s < 86_400) {
    return `${Math.floor(s / 3600)}h ${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}m`;
  }
  const hours = Math.floor((s % 86_400) / 3600);
  return `${Math.floor(s / 86_400)}d${hours ? ` ${hours}h` : ''}`;
}

export type RedeemResult =
  /** `balance` is null when nothing was charged (a free redemption). */
  | { ok: true; id: string; balance: number | null }
  | { ok: false; reason: 'cooldown' | 'userCooldown'; seconds: number }
  | { ok: false; reason: 'streamLimit' | 'userLimit' | 'short' };

export interface RedeemRequest {
  guildId: string;
  reward: TwitchReward;
  /**
   * What this viewer pays (rewardPrice: the cost after role pricing). It's
   * what the redemption row stores, so a refund gives back exactly this.
   */
  price: number;
  viewer: { id: string; login: string; name: string };
  input: string | null;
  streamId: string | null;
  /** Mods and the broadcaster skip the per-viewer cooldown. */
  skipUserCooldown: boolean;
  now?: number;
}

/**
 * Check the cooldowns and limits, charge and record the redemption, all in
 * one transaction under the reward's lock. When the insert (or anything else)
 * fails, the transaction rolls back and the charge with it, then it throws.
 */
export async function redeemReward(request: RedeemRequest): Promise<RedeemResult> {
  const { guildId, reward, viewer, input, streamId } = request;
  const price = Math.max(0, Math.trunc(request.price));
  return prisma.$transaction(async (tx) => {
    await lockReward(tx, guildId, reward.id);
    const usage = await rewardUsage(tx, {
      guildId,
      rewardId: reward.id,
      userId: viewer.id,
      streamId,
    });
    const now = request.now ?? Date.now();
    const left = (at: Date | null, seconds: number) =>
      at && seconds > 0 ? (at.getTime() + seconds * 1000 - now) / 1000 : 0;
    const channelWait = left(usage.lastAt, reward.cooldown);
    if (channelWait > 0) return { ok: false, reason: 'cooldown', seconds: channelWait };
    if (!request.skipUserCooldown) {
      const userWait = left(usage.userLastAt, reward.userCooldown);
      if (userWait > 0) return { ok: false, reason: 'userCooldown', seconds: userWait };
    }
    // Live, the counts are this stream's; offline, the offline redemptions
    // since the last stream ended (see rewardUsage).
    if (reward.perStream > 0 && usage.streamCount >= reward.perStream) {
      return { ok: false, reason: 'streamLimit' };
    }
    if (reward.perUserPerStream > 0 && usage.userStreamCount >= reward.perUserPerStream) {
      return { ok: false, reason: 'userLimit' };
    }
    // Free (a free reward, or a mod with mods free): nothing to charge.
    let balance: number | null = null;
    if (price > 0) {
      balance = await spendPoints(guildId, viewer.id, price, tx);
      if (balance === null) return { ok: false, reason: 'short' };
    }
    const row = await createRedemption(tx, {
      guildId,
      rewardId: reward.id,
      rewardTitle: reward.title,
      command: reward.command,
      // What was charged, not the base cost: refunds give back exactly this.
      cost: price,
      userId: viewer.id,
      login: viewer.login,
      displayName: viewer.name,
      input,
      streamId,
      done: reward.skipQueue,
      // The clock the cooldowns above were checked against.
      at: new Date(now),
    });
    return { ok: true, id: row.id, balance };
  });
}

/** A viewer typed a reward's command. Never throws. */
export async function handleRewardCommand(
  rt: ChatRuntime,
  state: ChannelState,
  chatter: Chatter,
  reward: TwitchReward,
  rawInput: string,
): Promise<void> {
  try {
    await runRewardCommand(rt, state, chatter, reward, rawInput);
  } catch (err) {
    rt.ctx.logger.warn(
      { err, channel: state.login, reward: reward.id, user: chatter.login },
      'Twitch reward command failed',
    );
  }
}

async function runRewardCommand(
  rt: ChatRuntime,
  state: ChannelState,
  chatter: Chatter,
  reward: TwitchReward,
  rawInput: string,
): Promise<void> {
  const config = state.config;
  if (!rewardActive(config.rewards, reward) || !chatter.id) return;
  const name = `!${reward.command}`;
  const currency = config.points.name;
  const staff = isStaff(chatter.level);
  // This viewer's price: role pricing from their badges (VIPs pay less, mods
  // and the broadcaster can redeem free). Limits and cooldowns still apply.
  const cost = rewardPrice(reward, config.rewards.pricing, twitchRewardRoles(chatter.level));
  const fail = async (message: string) => {
    if (mayComplain(state, chatter.id)) await rt.respond(state, chatter, message, 'mention');
  };

  if (state.live ? !reward.whenLive : !reward.whenOffline) {
    return void (await fail(
      `${reward.title} can only be redeemed while the stream is ${state.live ? 'offline' : 'live'}.`,
    ));
  }

  const typed = cleanRewardInput(rawInput);
  const input = reward.input === 'none' || !typed ? null : typed;
  if (reward.input === 'required' && !input) {
    const price = cost > 0 ? ` (costs ${formatPoints(cost)} ${currency})` : '';
    return void (await fail(`Usage: ${name} <${reward.inputHint || 'text'}>${price}`));
  }
  // The message already went through blocked terms on its way in (staff
  // skip them); checked again here because the bot posts this text itself.
  if (
    input &&
    !staff &&
    state.blocked &&
    findBlockedTerm(state.blocked, input, `${state.broadcasterId}:reward:${chatter.messageId ?? input}`)
  ) {
    return void (await fail('that text isn’t allowed here. Nothing was charged.'));
  }
  if (cost > 0 && !config.points.enabled) {
    return void (await fail(`${name} needs Points switched on.`));
  }
  if (!mayAttempt(state, reward.id, chatter.id)) return;

  // Twitch's id for the stream, so per-stream limits reset each stream (the
  // stream.online event's first, as for check-ins: Helix lags both ways).
  const streamId = state.live
    ? (state.liveStream?.id ?? (await rt.stream(state))?.id ?? null)
    : null;
  if (state.live && !streamId && (reward.perStream > 0 || reward.perUserPerStream > 0)) {
    return void (await fail('I can’t see the stream yet, try again in a minute.'));
  }

  let result: RedeemResult;
  try {
    result = await redeemReward({
      guildId: state.guildId,
      reward,
      price: cost,
      viewer: { id: chatter.id, login: chatter.login, name: chatter.name },
      input,
      streamId,
      skipUserCooldown: staff,
    });
  } catch (err) {
    // The charge was part of the same transaction, so it was rolled back too.
    rt.ctx.logger.warn(
      { err, channel: state.login, reward: reward.id, user: chatter.login },
      'Twitch reward redemption failed',
    );
    return void (await fail(`${reward.title} didn’t go through. Nothing was charged.`));
  }

  if (!result.ok) {
    switch (result.reason) {
      case 'cooldown':
        return void (await fail(
          `${reward.title} is on cooldown. Try again in ${formatWait(result.seconds)}.`,
        ));
      case 'userCooldown':
        return void (await fail(
          `you can redeem ${reward.title} again in ${formatWait(result.seconds)}.`,
        ));
      case 'streamLimit':
        return void (await fail(
          state.live
            ? `${reward.title} can’t be redeemed again this stream.`
            : `${reward.title} can’t be redeemed again until after the next stream.`,
        ));
      case 'userLimit':
        return void (await fail(
          state.live
            ? `you’ve redeemed ${reward.title} as many times as you can this stream.`
            : `you’ve redeemed ${reward.title} as many times as you can until after the next stream.`,
        ));
      case 'short':
        return void (await fail(
          `you need ${formatPoints(cost)} ${currency} to redeem ${reward.title}.`,
        ));
    }
  }

  await rt.say(
    state,
    renderRewardMessage(reward.message, {
      user: chatter.name,
      reward: reward.title,
      cost,
      currency,
      input: input ?? '',
    }),
  );
}

/**
 * The !rewards reply: every switched-on reward with its command and base
 * cost, and the role perks ("VIPs 20% off, mods free") when they fit.
 */
export function rewardsReply(config: Pick<TwitchChatConfig, 'rewards' | 'points'>): string {
  const section = config.rewards;
  return rewardsListMessage(
    section.rewards.filter((reward) => rewardActive(section, reward)),
    config.points.name.trim() || 'points',
    undefined,
    section.pricing,
  );
}
