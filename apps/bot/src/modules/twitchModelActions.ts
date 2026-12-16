import {
  BONK_ACTION_QUEUE_MAX,
  bonkHotkeyEvent,
  bonkHotkeyMissing,
  bonkOverlayKey,
  modelActionCommandActive,
  modelActionsForReward,
  parseBonkOverlayStatus,
  pushBonkEvent,
  twitchCanUse,
  twitchPermissionRank,
  type TwitchBonkOverlayStatus,
  type TwitchModelAction,
  type TwitchModelActionSource,
  type TwitchModelActionsConfig,
  type TwitchPermission,
} from '@refx/shared';
import { bonkOverlayProblem, type BonkNotification } from '../lib/twitchChat/bonk';
import { formatPoints } from '../lib/twitchChat/points';
import { redis } from '../services/redis';
import type { ChannelState, ChatEvent, Chatter, ChatRuntime } from './twitchChatRuntime';
import { grantPoints, spendPoints } from './twitchPointsData';

/**
 * Model actions: press a hotkey on the streamer's VTube Studio model (play an
 * animation, switch an expression) from a chat command, a channel point
 * reward, a cheer, a sub, a gift sub, a follow or a raid. The bot only pushes
 * a "hotkey" event into the Bonk event list; the Bonk overlay in OBS presses
 * the hotkey through the VTube Studio API, so the keybind set in VTube Studio
 * doesn't matter. None of this may break the rest of chat handling, so every
 * entry point catches.
 */

/** One error reply per person this often, so spam can't drain the send budget. */
const COMPLAINT_GAP_MS = 10_000;
/** Each viewer's follow plays its actions once a month at most (unfollow + follow doesn't repeat it). */
const FOLLOW_ONCE_SECONDS = 30 * 86_400;

/**
 * Redis key remembering that this viewer's follow already played the model's
 * follow actions. Separate from Bonk's, so a follow can throw something and
 * play an animation too.
 */
export const modelFollowedKey = (guildId: string, userId: string) =>
  `twitchmodel:followed:${guildId}:${userId}`;

/**
 * The overlay drops a second press of the same hotkey within 750 ms (so
 * bursts don't flood VTube Studio). A paid command inside this gap is refused
 * before charging, so nobody pays for a press the overlay would throw away.
 * A little longer than the overlay's gap, to cover the trip through Redis.
 */
export const MODEL_HOTKEY_GAP_MS = 1_000;

const isStaff = (level: TwitchPermission) =>
  twitchPermissionRank(level) >= twitchPermissionRank('moderator');

/** Cooldown key for "this hotkey was just pressed" (by id, else by name, like the overlay's match). */
const pressKey = (action: Pick<TwitchModelAction, 'hotkey'>) =>
  `modelkey:${action.hotkey.id || action.hotkey.name.trim().toLowerCase()}`;

/** Remember a press of this hotkey; returns a function that takes it back. */
function markPressed(state: ChannelState, action: Pick<TwitchModelAction, 'hotkey'>): () => void {
  const key = pressKey(action);
  const previous = state.cooldowns.get(key);
  state.cooldowns.set(key, Date.now() + MODEL_HOTKEY_GAP_MS);
  return () => {
    if (previous === undefined) state.cooldowns.delete(key);
    else state.cooldowns.set(key, previous);
  };
}

/** True when this person hasn't had a model action error reply in the last few seconds. */
function mayComplain(state: ChannelState, userId: string): boolean {
  const key = `modele:${userId}`;
  const now = Date.now();
  if ((state.cooldowns.get(key) ?? 0) > now) return false;
  state.cooldowns.set(key, now + COMPLAINT_GAP_MS);
  return true;
}

/** The overlay's last heartbeat, or null when it isn't running (or Redis can't say). */
async function overlayStatus(state: ChannelState): Promise<TwitchBonkOverlayStatus | null> {
  const raw = await redis.get(bonkOverlayKey(state.guildId)).catch(() => null);
  return parseBonkOverlayStatus(raw);
}

/**
 * Why a chat command's model action can't play right now, or null when it can.
 * The same rules as a paid bonk (the overlay is open, connected to VTube
 * Studio and not mid-calibration), plus: a model has to be loaded (the
 * overlay skips hotkeys without one, and a paid press would just be lost),
 * and when the overlay lists the loaded model's whole hotkey list, the
 * action's hotkey has to be among them, so nobody pays for an animation the
 * model doesn't have. (An older overlay that doesn't list hotkeys, or a list
 * cut short to fit the heartbeat, gets the benefit of the doubt.)
 */
export function modelActionProblem(
  status: TwitchBonkOverlayStatus | null,
  action: Pick<TwitchModelAction, 'hotkey'>,
  now = Date.now(),
): string | null {
  const problem = bonkOverlayProblem(status, now);
  if (problem || !status) return problem;
  if (!status.model) return 'no model is loaded in VTube Studio right now.';
  // The overlay plays one action at a time and holds only a few waiting.
  if ((status.queued ?? 0) >= BONK_ACTION_QUEUE_MAX) {
    return 'the model is busy, try again in a moment.';
  }
  if (bonkHotkeyMissing(status, action.hotkey)) {
    return `the model in VTube Studio doesn’t have the “${action.hotkey.name}” hotkey right now.`;
  }
  return null;
}

// ── Chat commands ───────────────────────────────────────────────────────────

/**
 * A model action from chat. Viewers without the permission are ignored, like
 * any command. Refused (with a reply, at most one per viewer every few
 * seconds) before anything is charged when the stream is offline (with live
 * only on), the viewer is cooling down, the overlay can't play it right now,
 * or (when it costs points) the same hotkey went off a moment ago and the
 * overlay would drop this press. The channel-wide cooldown is silent. When the push itself fails, the
 * points go back. A successful action doesn't reply: the model moving is the
 * answer.
 */
export async function handleModelActionCommand(
  rt: ChatRuntime,
  state: ChannelState,
  chatter: Chatter,
  action: TwitchModelAction,
): Promise<void> {
  try {
    await runModelActionCommand(rt, state, chatter, action);
  } catch (err) {
    rt.ctx.logger.warn(
      { err, channel: state.login, action: action.id },
      'Twitch model action command failed',
    );
  }
}

async function runModelActionCommand(
  rt: ChatRuntime,
  state: ChannelState,
  chatter: Chatter,
  action: TwitchModelAction,
): Promise<void> {
  const section = state.config.modelActions;
  const command = action.command;
  if (!modelActionCommandActive(section, action)) return;
  if (!twitchCanUse(chatter.level, command.permission)) return;
  const name = `!${command.name}`;
  const currency = state.config.points.name;
  const fail = async (message: string) => {
    if (mayComplain(state, chatter.id)) await rt.respond(state, chatter, message, 'mention');
  };

  if (section.liveOnly && !state.live) {
    return void (await fail(`${name} only works while the stream is live.`));
  }

  // Cooldowns are taken before any await, so two quick commands can't both
  // slip through, and handed back if the action doesn't play. Mods and the
  // broadcaster skip them.
  const now = Date.now();
  const userKey = `model:${action.id}:${chatter.id}`;
  const channelKey = 'model:channel';
  const staff = isStaff(chatter.level);
  if (!staff) {
    const userUntil = state.cooldowns.get(userKey) ?? 0;
    if (userUntil > now) {
      const seconds = Math.ceil((userUntil - now) / 1000);
      return void (await fail(`wait ${seconds}s before you use ${name} again.`));
    }
    // A channel-wide cooldown is only a few seconds: no reply, or a busy chat gets spammed.
    if ((state.cooldowns.get(channelKey) ?? 0) > now) return;
    if (command.userCooldown > 0) state.cooldowns.set(userKey, now + command.userCooldown * 1000);
    if (section.globalCooldown > 0) {
      state.cooldowns.set(channelKey, now + section.globalCooldown * 1000);
    }
  }
  const release = () => {
    if (staff) return;
    state.cooldowns.delete(userKey);
    state.cooldowns.delete(channelKey);
  };

  const cost = command.cost;
  const problem = modelActionProblem(await overlayStatus(state), action);
  if (problem) {
    release();
    return void (await fail(cost > 0 ? `${problem} Nothing was charged.` : problem));
  }
  // The overlay would drop this press (the same hotkey just went off), so a
  // paid one is refused before charging. A free one just goes; dropping it costs nothing.
  if (cost > 0 && (state.cooldowns.get(pressKey(action)) ?? 0) > Date.now()) {
    release();
    return void (await fail(`${name} just went off. Try again in a moment. Nothing was charged.`));
  }
  // Marked before the awaits below, so two quick paid presses can't both pass.
  const unpress = markPressed(state, action);

  if (cost > 0) {
    if (!state.config.points.enabled) {
      release();
      unpress();
      return void (await fail(`${name} needs Points switched on.`));
    }
    const left = await spendPoints(state.guildId, chatter.id, cost);
    if (left === null) {
      release();
      unpress();
      return void (await fail(`you need ${formatPoints(cost)} ${currency} to use ${name}.`));
    }
  }

  try {
    await pushBonkEvent(redis, state.guildId, bonkHotkeyEvent(action, 'command', chatter.name));
  } catch (err) {
    rt.ctx.logger.warn({ err, channel: state.login }, 'Twitch model action push failed');
    release();
    unpress();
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
          'Twitch model action refund failed',
        );
      }
    }
    await fail(`${name} didn’t go through.${back}`);
  }
}

// ── Channel events ──────────────────────────────────────────────────────────

/** A channel event that can play model actions. */
export type ModelActionTrigger =
  | { type: 'bits'; bits: number }
  | { type: 'sub' }
  | { type: 'giftsub' }
  | { type: 'follow' }
  | { type: 'raid' }
  | { type: 'reward'; title: string };

/**
 * The switched-on actions this event plays (in the order they're listed).
 * Every bits action whose minimum the cheer reaches plays, so a big cheer can
 * set off several. Empty while the feature is off; going live is checked by
 * the caller.
 */
export function modelActionsFor(
  section: TwitchModelActionsConfig,
  trigger: ModelActionTrigger,
): TwitchModelAction[] {
  if (!section.enabled) return [];
  if (trigger.type === 'reward')
    return modelActionsForReward({ modelActions: section }, trigger.title);
  return section.actions.filter((action) => {
    if (!action.enabled) return false;
    switch (trigger.type) {
      case 'bits':
        return action.bits.enabled && trigger.bits >= action.bits.min;
      case 'sub':
        return action.subs;
      case 'giftsub':
        return action.giftSubs;
      case 'follow':
        return action.follows;
      case 'raid':
        return action.raids;
    }
  });
}

/**
 * Which trigger a channel.chat.notification is: subs and resubs are "sub"; a
 * single gift sub and a whole gift bomb are each one "giftsub" (a bomb's own
 * sub_gift notices are skipped, so 50 gifts play the action once). Shared
 * Chat's partner-channel notices (shared_chat_sub, …) play nothing.
 */
export function modelTriggerForNotification(event: BonkNotification): ModelActionTrigger | null {
  switch (event.notice_type) {
    case 'sub':
    case 'resub':
      return { type: 'sub' };
    case 'sub_gift':
      return event.sub_gift?.community_gift_id ? null : { type: 'giftsub' };
    case 'community_sub_gift':
      return { type: 'giftsub' };
    default:
      return null;
  }
}

/**
 * Push the actions for an event in the background, whether or not the overlay
 * is open (it may be reconnecting; stale events are skipped there). `gate`
 * runs first and can call it off (the once-per-follower check). Never throws.
 */
function playInBackground(
  rt: ChatRuntime,
  state: ChannelState,
  trigger: ModelActionTrigger,
  source: TwitchModelActionSource,
  by: string,
  gate?: () => Promise<boolean>,
): void {
  const warn = (err: unknown) =>
    rt.ctx.logger.warn(
      { err, channel: state.login, what: trigger.type },
      'Twitch model action trigger failed',
    );
  try {
    const section = state.config.modelActions;
    if (!section.enabled || (section.liveOnly && !state.live)) return;
    const actions = modelActionsFor(section, trigger);
    if (actions.length === 0) return;
    void (async () => {
      if (gate && !(await gate())) return;
      for (const action of actions) {
        // Marked so a paid chat command right after (same hotkey) isn't charged for a dropped press.
        const unpress = markPressed(state, action);
        try {
          await pushBonkEvent(redis, state.guildId, bonkHotkeyEvent(action, source, by));
        } catch (err) {
          unpress();
          throw err;
        }
      }
    })().catch(warn);
  } catch (err) {
    warn(err);
  }
}

/** A cheer plays the bits actions it reaches (only this channel's, not Shared Chat). */
export function modelOnCheer(rt: ChatRuntime, state: ChannelState, chat: ChatEvent): void {
  const bits = chat.cheer?.bits ?? 0;
  if (!(bits > 0)) return;
  playInBackground(rt, state, { type: 'bits', bits }, 'bits', chat.chatter_user_name);
}

/** channel.chat.notification: subs, resubs, gift subs and gift bombs. */
export function modelOnNotification(
  rt: ChatRuntime,
  state: ChannelState,
  event: BonkNotification,
): void {
  const trigger = modelTriggerForNotification(event);
  if (!trigger) return;
  const by = event.chatter_is_anonymous ? 'Anonymous' : (event.chatter_user_name ?? '');
  playInBackground(rt, state, trigger, trigger.type === 'sub' ? 'sub' : 'giftsub', by);
}

/** Follows (once per viewer), raids and channel point rewards. */
export function modelOnChannelEvent(
  rt: ChatRuntime,
  state: ChannelState,
  type: string,
  event: Record<string, unknown>,
): void {
  const str = (key: string) => (typeof event[key] === 'string' ? (event[key] as string) : '');
  switch (type) {
    case 'channel.follow': {
      const userId = str('user_id');
      if (!userId) return;
      playInBackground(
        rt,
        state,
        { type: 'follow' },
        'follow',
        str('user_name') || str('user_login'),
        async () =>
          (await redis.set(
            modelFollowedKey(state.guildId, userId),
            '1',
            'EX',
            FOLLOW_ONCE_SECONDS,
            'NX',
          )) === 'OK',
      );
      return;
    }
    case 'channel.raid':
      playInBackground(
        rt,
        state,
        { type: 'raid' },
        'raid',
        str('from_broadcaster_user_name') || str('from_broadcaster_user_login'),
      );
      return;
    case 'channel.channel_points_custom_reward_redemption.add': {
      const reward = event.reward as { title?: unknown } | undefined;
      const title = typeof reward?.title === 'string' ? reward.title : '';
      // Another app's reward can't be refunded from here, so it just plays.
      playInBackground(
        rt,
        state,
        { type: 'reward', title },
        'reward',
        str('user_name') || str('user_login'),
      );
      return;
    }
    default:
  }
}
