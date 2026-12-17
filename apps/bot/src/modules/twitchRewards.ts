import { rewardRedeemStore } from '@refx/database';
import {
  checkRewardRedeem,
  homepageChannelLogin,
  redeemReward,
  renderRewardMessage,
  rewardActive,
  rewardPrice,
  rewardsListMessage,
  twitchPermissionRank,
  twitchRewardRoles,
  viewerSiteOpen,
  viewerSitePagePath,
  type RewardRedeemRefusal,
  type RewardRedeemRequest,
  type RewardRedeemResult,
  type TwitchChatConfig,
  type TwitchPermission,
  type TwitchReward,
} from '@refx/shared';
import { findBlockedTerm } from '../lib/twitchChat/filters';
import { formatPoints } from '../lib/twitchChat/points';
import { sendRewardAlert } from './twitchRewardAlerts';
import type { ChannelState, ChatEvent, Chatter, ChatRuntime } from './twitchChatRuntime';

/**
 * Rewards: the bot's own redeemables, paid with loyalty points instead of
 * Twitch channel points. "!hydrate" or "!survivor Meg" charges the viewer,
 * records a TwitchRewardRedemption (pending in the streamer's queue on the
 * Rewards page, or done straight away for rewards that skip it) and posts the
 * reward's announcement in chat.
 *
 * The redeem itself is redeemReward (@refx/shared, with the database side
 * from @refx/database), the same one the viewer site uses: the same gates,
 * role pricing, cooldowns and per-stream limits, read from the redemption
 * rows, so they hold across bot restarts and are shared with web redeems. The
 * checks, the charge and the new row happen in one transaction under a lock
 * per reward: two viewers redeeming at once are handled one after the other,
 * and if anything fails the charge is rolled back with it (the viewer keeps
 * their points). None of this may break the rest of chat handling, so the
 * entry point catches.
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
  const fail = async (message: string) => {
    if (mayComplain(state, chatter.id)) await rt.respond(state, chatter, message, 'mention');
  };

  let screened: { input: string; blocked: boolean } | null = null;
  const request: RewardRedeemRequest = {
    guildId: state.guildId,
    config,
    reward,
    viewer: { userId: chatter.id, login: chatter.login, displayName: chatter.name },
    // Role pricing from their badges (VIPs pay less, mods and the
    // broadcaster can redeem free). Limits and cooldowns still apply.
    roles: twitchRewardRoles(chatter.level),
    input: rawInput,
    source: 'CHAT',
    live: state.live,
    streamId: null,
    // The message already went through blocked terms on its way in (staff
    // skip them); checked again here because the bot posts this text itself.
    // Once per text: the checks run again inside redeemReward, and the
    // regex terms have one time budget per message.
    screen: (input) => {
      if (screened?.input !== input) {
        const blocked =
          !staff &&
          Boolean(
            state.blocked &&
              findBlockedTerm(
                state.blocked,
                input,
                `${state.broadcasterId}:reward:${chatter.messageId ?? input}`,
              ),
          );
        screened = { input, blocked };
      }
      return screened.blocked;
    },
  };
  // This viewer’s price, for the replies (redeemReward works it out the same way).
  const cost = rewardPrice(reward, config.rewards.pricing, request.roles);
  const context = { reward, name, currency, live: state.live, price: cost };

  // The checks that need no database first, so the replies come before the
  // throttle and the stream lookup, as they always have.
  const checked = checkRewardRedeem(request);
  if (!checked.ok) {
    const message = refusalMessage(checked, context);
    if (message) await fail(message);
    return;
  }
  if (!mayAttempt(state, reward.id, chatter.id)) return;

  // Twitch's id for the stream, so per-stream limits reset each stream (the
  // stream.online event's first, as for check-ins: Helix lags both ways).
  const streamId = state.live
    ? (state.liveStream?.id ?? (await rt.stream(state))?.id ?? null)
    : null;

  let result: RewardRedeemResult;
  try {
    result = await redeemReward(rewardRedeemStore(), { ...request, streamId });
  } catch (err) {
    // The charge was part of the same transaction, so it was rolled back too.
    rt.ctx.logger.warn(
      { err, channel: state.login, reward: reward.id, user: chatter.login },
      'Twitch reward redemption failed',
    );
    return void (await fail(`${reward.title} didn’t go through. Nothing was charged.`));
  }

  if (!result.ok) {
    const message = refusalMessage(result, context);
    if (message) await fail(message);
    return;
  }

  // Charged and saved: the on-screen alert, once per redeem. Not awaited, so
  // the announcement never waits on Redis (it never throws).
  void sendRewardAlert(rt, state, {
    id: result.redemption.id,
    source: 'chat',
    viewer: chatter.name,
    reward,
    title: reward.title,
    cost: result.price,
    input: result.input,
  });

  await rt.say(
    state,
    renderRewardMessage(reward.message, {
      user: chatter.name,
      reward: reward.title,
      cost,
      currency,
      input: result.input ?? '',
    }),
  );
}

/** The chat reply for a refused redeem (null: stay quiet). */
function refusalMessage(
  result: { reason: RewardRedeemRefusal; retryAfterMs?: number },
  context: { reward: TwitchReward; name: string; currency: string; live: boolean; price: number },
): string | null {
  const { reward, name, currency, live, price } = context;
  const seconds = (result.retryAfterMs ?? 0) / 1000;
  switch (result.reason) {
    case 'live_only':
    case 'offline_only':
      return `${reward.title} can only be redeemed while the stream is ${live ? 'offline' : 'live'}.`;
    case 'input_required':
      // This viewer’s own price (VIPs pay less, mods may be free).
      return `Usage: ${name} <${reward.inputHint || 'text'}>${
        price > 0 ? ` (costs ${formatPoints(price)} ${currency})` : ''
      }`;
    case 'blocked':
      return 'that text isn’t allowed here. Nothing was charged.';
    case 'points_off':
      return `${name} needs Points switched on.`;
    case 'no_stream':
      return 'I can’t see the stream yet, try again in a minute.';
    case 'cooldown':
      return `${reward.title} is on cooldown. Try again in ${formatWait(seconds)}.`;
    case 'user_cooldown':
      return `you can redeem ${reward.title} again in ${formatWait(seconds)}.`;
    case 'stream_limit':
      return live
        ? `${reward.title} can’t be redeemed again this stream.`
        : `${reward.title} can’t be redeemed again until after the next stream.`;
    case 'user_stream_limit':
      return live
        ? `you’ve redeemed ${reward.title} as many times as you can this stream.`
        : `you’ve redeemed ${reward.title} as many times as you can until after the next stream.`;
    case 'short':
      return `you need ${formatPoints(price)} ${currency} to redeem ${reward.title}.`;
    default:
      // 'disabled' and the web-only reasons: nothing to say in chat.
      return null;
  }
}

/** The longest !rewards reply (Twitch's own limit is 500). */
const REWARDS_REPLY_MAX = 480;

/**
 * The !rewards reply: every switched-on reward with its command and base
 * cost, and the role perks ("VIPs 20% off, mods free") when they fit. While
 * the viewer site is open and its address is known, it ends with "Or redeem
 * at <link>" (the list is shortened first so the link always fits).
 * `dashboardUrl` turns a path into a full address (the runtime's, null when
 * the dashboard's address isn't set); it's only asked while the site is open.
 */
export function rewardsReply(
  config: Pick<TwitchChatConfig, 'rewards' | 'points' | 'channel'>,
  dashboardUrl?: (path: string) => string | null,
): string {
  const section = config.rewards;
  const rewards = section.rewards.filter((reward) => rewardActive(section, reward));
  const currency = config.points.name.trim() || 'points';
  const siteUrl =
    dashboardUrl && config.channel && viewerSiteOpen(config) ? dashboardUrl(viewerSitePath(config.channel)) : null;
  const link = siteUrl ? ` Or redeem at ${siteUrl}` : '';
  // Without a link, the list keeps its usual length (rewardsListMessage's default).
  const max = link ? REWARDS_REPLY_MAX - link.length - 1 : undefined;
  const list = rewardsListMessage(rewards, currency, max, section.pricing);
  if (!link) return list;
  return `${list}${/[.!?]$/.test(list) ? '' : '.'}${link}`;
}

/**
 * The viewer site's path for a channel (the bot prefixes the dashboard's base
 * URL): /rewards for the homepage channel (HOMEPAGE_CHANNEL), else /c/<channel>.
 */
export function viewerSitePath(channel: string, home: string | null = homepageChannelLogin()): string {
  return viewerSitePagePath('rewards', channel, home);
}
