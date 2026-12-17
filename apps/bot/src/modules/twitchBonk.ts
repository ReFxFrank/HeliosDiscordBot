import {
  bonkCommandPrice,
  bonkOverlayKey,
  parseBonkOverlayStatus,
  pushBonkEvent,
  twitchPermissionRank,
  twitchRewardRoles,
  type TwitchBonkThrow,
  type TwitchPermission,
} from '@refx/shared';
import {
  bonkForCheer,
  bonkForFollow,
  bonkForNotification,
  bonkForRaid,
  bonkOverlayProblem,
  bonkRewardFor,
  bonkThrow,
  type BonkNotification,
} from '../lib/twitchChat/bonk';
import { formatPoints } from '../lib/twitchChat/points';
import { redis } from '../services/redis';
import type { ChannelState, ChatEvent, Chatter, ChatRuntime } from './twitchChatRuntime';
import { grantPoints, spendPoints } from './twitchPointsData';

/**
 * Bonk triggers: the paid !bonk and !barrage chat commands, and the channel
 * events that throw things on their own (cheers, subs, gift subs, follows,
 * raids, channel point rewards). Each one pushes an event into Redis for the
 * OBS overlay (/overlay/bonk/<key>), which animates the throw and makes the
 * VTube Studio model flinch. None of this may break the rest of chat
 * handling, so every entry point catches.
 */

/** One error reply per person this often, so spam can't drain the send budget. */
const COMPLAINT_GAP_MS = 10_000;
/** Each viewer's follow throws once a month at most (unfollow + follow doesn't repeat it). */
const FOLLOW_ONCE_SECONDS = 30 * 86_400;

/** Redis key remembering that this viewer's follow already threw something. */
export const bonkFollowedKey = (guildId: string, userId: string) =>
  `twitchbonk:followed:${guildId}:${userId}`;

const isStaff = (level: TwitchPermission) =>
  twitchPermissionRank(level) >= twitchPermissionRank('moderator');

/** True when this person hasn't had a Bonk error reply in the last few seconds. */
function mayComplain(state: ChannelState, userId: string): boolean {
  const key = `bonke:${userId}`;
  const now = Date.now();
  if ((state.cooldowns.get(key) ?? 0) > now) return false;
  state.cooldowns.set(key, now + COMPLAINT_GAP_MS);
  return true;
}

/** The overlay's last heartbeat, or null when it isn't running (or Redis can't say). */
async function overlayStatus(state: ChannelState) {
  const raw = await redis.get(bonkOverlayKey(state.guildId)).catch(() => null);
  return parseBonkOverlayStatus(raw);
}

// ── !bonk and !barrage ──────────────────────────────────────────────────────

export type BonkCommand = 'bonk' | 'barrage';

/**
 * A paid throw from chat. Refused before anything is charged when the stream
 * is offline (with live only on), the viewer or channel is cooling down, or
 * the overlay isn't open (a heartbeat in the last few seconds), connected to
 * VTube Studio and done calibrating (it drops throws while calibrating). When
 * the push itself fails, the points go back. A successful throw replies with
 * what it cost and the points left (unless the streamer turned that off).
 */
export async function handleBonkCommand(
  rt: ChatRuntime,
  state: ChannelState,
  chatter: Chatter,
  key: BonkCommand,
): Promise<void> {
  try {
    await runBonkCommand(rt, state, chatter, key);
  } catch (err) {
    rt.ctx.logger.warn({ err, channel: state.login, command: key }, 'Twitch bonk command failed');
  }
}

async function runBonkCommand(
  rt: ChatRuntime,
  state: ChannelState,
  chatter: Chatter,
  key: BonkCommand,
): Promise<void> {
  const config = state.config.bonk;
  const command = key === 'bonk' ? config.command : config.barrageCommand;
  if (!config.enabled || !command.enabled) return;
  const currency = state.config.points.name;
  const fail = async (message: string) => {
    if (mayComplain(state, chatter.id)) await rt.respond(state, chatter, message, 'mention');
  };

  if (config.liveOnly && !state.live) {
    return void (await fail('bonks only work while the stream is live.'));
  }

  // Cooldowns are taken before any await, so two quick commands can't both
  // slip through, and handed back if the throw doesn't happen. Mods and the
  // broadcaster skip them.
  const now = Date.now();
  const userKey = `bonk:${key}:${chatter.id}`;
  const channelKey = 'bonk:channel';
  const staff = isStaff(chatter.level);
  if (!staff) {
    const userUntil = state.cooldowns.get(userKey) ?? 0;
    if (userUntil > now) {
      const seconds = Math.ceil((userUntil - now) / 1000);
      return void (await fail(
        `wait ${seconds}s before you ${key === 'bonk' ? 'bonk' : 'barrage'} again.`,
      ));
    }
    // A channel-wide cooldown is only a few seconds: no reply, or a busy chat gets spammed.
    if ((state.cooldowns.get(channelKey) ?? 0) > now) return;
    if (command.userCooldown > 0) state.cooldowns.set(userKey, now + command.userCooldown * 1000);
    if (config.globalCooldown > 0) {
      state.cooldowns.set(channelKey, now + config.globalCooldown * 1000);
    }
  }
  const release = () => {
    if (staff) return;
    state.cooldowns.delete(userKey);
    state.cooldowns.delete(channelKey);
  };

  const problem = bonkOverlayProblem(await overlayStatus(state));
  if (problem) {
    release();
    return void (await fail(`${problem} Nothing was thrown and nothing was charged.`));
  }

  // Mods and the broadcaster throw free when the Rewards page says so, even
  // with Points off, so nothing below touches the ledger for them.
  const cost = bonkCommandPrice(
    command.cost,
    state.config.rewards.pricing,
    twitchRewardRoles(chatter.level),
  );
  let left: number | null = null;
  if (cost > 0) {
    if (!state.config.points.enabled) {
      release();
      return void (await fail('Bonk needs Points switched on.'));
    }
    left = await spendPoints(state.guildId, chatter.id, cost);
    if (left === null) {
      release();
      return void (await fail(
        `you need ${formatPoints(cost)} ${currency} to ${key === 'bonk' ? 'bonk' : 'barrage'}.`,
      ));
    }
  }

  const count = key === 'bonk' ? 1 : config.barrageCommand.count;
  const body =
    key === 'bonk'
      ? bonkThrow('single', 1, 'command', chatter.name)
      : bonkThrow('barrage', count, 'barrage', chatter.name);
  try {
    await pushBonkEvent(redis, state.guildId, body);
  } catch (err) {
    rt.ctx.logger.warn({ err, channel: state.login }, 'Twitch bonk push failed');
    release();
    let back = '';
    if (cost > 0) {
      try {
        await grantPoints(
          state.guildId,
          { id: chatter.id, login: chatter.login, name: chatter.name },
          cost,
        );
        back = ` You got your ${formatPoints(cost)} ${currency} back.`;
      } catch (refundErr) {
        rt.ctx.logger.error(
          { err: refundErr, channel: state.login, user: chatter.login, cost },
          'Twitch bonk refund failed',
        );
      }
    }
    await fail(`the bonk didn’t go through.${back}`);
    return;
  }

  if (config.confirm) {
    await rt.respond(state, chatter, bonkConfirmation(count, cost, left, currency), 'mention');
  }
}

/**
 * The chat reply after a paid throw: what was thrown, and (when it cost
 * anything) the price and the points left.
 */
export function bonkConfirmation(
  count: number,
  cost: number,
  left: number | null,
  currency: string,
): string {
  const thrown = count === 1 ? 'bonk incoming!' : `barrage of ${formatPoints(count)} incoming!`;
  if (cost <= 0 || left === null) return thrown;
  return `${thrown} That cost ${formatPoints(cost)} ${currency}; you have ${formatPoints(left)} left.`;
}

// ── Channel events ──────────────────────────────────────────────────────────

/**
 * Push a throw in the background, whether or not the overlay is open (it may
 * be reconnecting; stale events are skipped there). Never throws.
 */
function throwInBackground(
  rt: ChatRuntime,
  state: ChannelState,
  what: string,
  build: () => Promise<TwitchBonkThrow | null> | TwitchBonkThrow | null,
): void {
  const config = state.config.bonk;
  if (!config.enabled || (config.liveOnly && !state.live)) return;
  const warn = (err: unknown) =>
    rt.ctx.logger.warn({ err, channel: state.login, what }, 'Twitch bonk trigger failed');
  try {
    void (async () => {
      const body = await build();
      if (body) await pushBonkEvent(redis, state.guildId, body);
    })().catch(warn);
  } catch (err) {
    warn(err);
  }
}

/** A cheer of at least the minimum throws bit gems (only this channel's, not Shared Chat). */
export function bonkOnCheer(rt: ChatRuntime, state: ChannelState, chat: ChatEvent): void {
  const bits = chat.cheer?.bits ?? 0;
  if (bits <= 0) return;
  throwInBackground(rt, state, 'bits', () =>
    bonkForCheer(state.config.bonk, bits, chat.chatter_user_name),
  );
}

/** channel.chat.notification: subs, resubs, gift subs and gift bombs. */
export function bonkOnNotification(
  rt: ChatRuntime,
  state: ChannelState,
  event: BonkNotification,
): void {
  throwInBackground(rt, state, event.notice_type, () =>
    bonkForNotification(state.config.bonk, event),
  );
}

/** Follows (once per viewer), raids and channel point rewards. */
export function bonkOnChannelEvent(
  rt: ChatRuntime,
  state: ChannelState,
  type: string,
  event: Record<string, unknown>,
): void {
  const config = state.config.bonk;
  const str = (key: string) => (typeof event[key] === 'string' ? (event[key] as string) : '');
  switch (type) {
    case 'channel.follow': {
      const userId = str('user_id');
      if (!userId || !config.follows.enabled) return;
      throwInBackground(rt, state, 'follow', async () => {
        const fresh = await redis.set(
          bonkFollowedKey(state.guildId, userId),
          '1',
          'EX',
          FOLLOW_ONCE_SECONDS,
          'NX',
        );
        return fresh === 'OK' ? bonkForFollow(config, str('user_name') || str('user_login')) : null;
      });
      return;
    }
    case 'channel.raid': {
      const viewers = typeof event.viewers === 'number' ? event.viewers : 0;
      const raider = {
        id: str('from_broadcaster_user_id'),
        name: str('from_broadcaster_user_name') || str('from_broadcaster_user_login'),
      };
      throwInBackground(rt, state, 'raid', () => bonkForRaid(config, raider, viewers));
      return;
    }
    case 'channel.channel_points_custom_reward_redemption.add': {
      const reward = event.reward as { title?: string } | undefined;
      const match = bonkRewardFor(config, reward?.title);
      if (!match) return;
      // Another app's reward can't be refunded from here, so it's just thrown.
      throwInBackground(rt, state, 'reward', () =>
        bonkThrow(match.kind, match.count, 'reward', str('user_name') || str('user_login')),
      );
      return;
    }
    default:
  }
}
