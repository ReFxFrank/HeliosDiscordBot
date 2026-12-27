import {
  isTtsPetCommand,
  ttsPrice,
  twitchPermissionRank,
  twitchRewardRoles,
  type TwitchPermission,
} from '@refx/shared';
import { formatPoints } from '../lib/twitchChat/points';
import { textFromFragments } from '../lib/twitchChat/tts';
import type { ChannelState, ChatEvent, Chatter, ChatRuntime } from './twitchChatRuntime';
import { spendPoints, type ViewerRef } from './twitchPointsData';
import { ttsControlWord, ttsRewardMatches, ttsRewardSwitchedOff } from './twitchTts';

/**
 * Text to speech triggers: the !tts command (paid with loyalty points, plus
 * the mods' skip/pause/resume/clear), cheers, resub messages and the channel
 * point reward. The queue itself lives in TwitchTts (twitchTts.ts). None of
 * this may break the rest of chat handling, so every entry point catches.
 */

/** One error reply per person this often, so spam can't drain the send budget. */
const COMPLAINT_GAP_MS = 10_000;

const isStaff = (level: TwitchPermission) =>
  twitchPermissionRank(level) >= twitchPermissionRank('moderator');

/** True when this person hasn't had a TTS error reply in the last few seconds. */
function mayComplain(state: ChannelState, userId: string): boolean {
  const key = `ttse:${userId}`;
  const now = Date.now();
  if ((state.cooldowns.get(key) ?? 0) > now) return false;
  state.cooldowns.set(key, now + COMPLAINT_GAP_MS);
  return true;
}

const self = (chatter: Chatter): ViewerRef => ({
  id: chatter.id,
  login: chatter.login,
  name: chatter.name,
});

/**
 * The words after "!tts", without emotes, and without the "@parent" a chat
 * reply starts with.
 */
export function ttsCommandText(event: ChatEvent): string {
  let fragments = event.message.fragments;
  let fallback = event.message.text.trim();
  if (event.reply?.parent_user_login) {
    fallback = fallback.replace(/^@\S+\s+/, '');
    if (fragments?.[0]?.type === 'mention') fragments = fragments.slice(1);
  }
  return textFromFragments(fragments, fallback)
    .trim()
    .replace(/^!\S+\s*/, '')
    .trim();
}

// ── !tts ────────────────────────────────────────────────────────────────────

export function handleTtsCommand(
  rt: ChatRuntime,
  state: ChannelState,
  chatter: Chatter,
  args: string[],
  text: string,
): Promise<void> {
  // Tracked so shutdown waits for a spend to be queued or refunded.
  return rt.tts.guard(() => runTtsCommand(rt, state, chatter, args, text));
}

async function runTtsCommand(
  rt: ChatRuntime,
  state: ChannelState,
  chatter: Chatter,
  args: string[],
  text: string,
): Promise<void> {
  const config = state.config.tts;
  const currency = state.config.points.name;
  const mention = (message: string) => rt.respond(state, chatter, message, 'mention');
  const fail = async (message: string) => {
    if (mayComplain(state, chatter.id)) await mention(message);
  };

  const control = ttsControlWord(args);
  if (control && isStaff(chatter.level)) {
    const result = await rt.tts.control(state, control, `twitch:${chatter.login}`);
    await mention(result.message);
    return;
  }
  // Mods' controls work with the paid command off; nothing else does.
  if (!config.enabled || !config.command.enabled) return;

  // The !tts cost with the Rewards page's role pricing (VIPs' discount, mods
  // free), the same price the website charges; a refund gives back exactly this.
  const cost = ttsPrice(state.config, twitchRewardRoles(chatter.level));
  if (!text) {
    return void (await fail(
      cost > 0
        ? `Usage: !tts <message> (costs ${formatPoints(cost)} ${currency}).`
        : 'Usage: !tts <message>',
    ));
  }
  if (cost > 0) {
    if (!state.config.points.enabled) return void (await fail('TTS needs Points switched on.'));
    if ((await spendPoints(state.guildId, chatter.id, cost)) === null) {
      return void (await fail(`you need ${formatPoints(cost)} ${currency} for TTS.`));
    }
  }
  const result = await rt.tts.enqueue(state, {
    source: 'command',
    user: self(chatter),
    text,
    cost,
    exempt: isStaff(chatter.level),
  });
  if (result.ok) {
    await mention(
      result.status === 'pending'
        ? 'your TTS message is waiting for a mod to approve it.'
        : `queued for TTS (#${result.position}).`,
    );
    return;
  }
  const back =
    cost > 0 && result.refunded ? ` You got your ${formatPoints(cost)} ${currency} back.` : '';
  await fail(`${result.reason}${back}`);
}

// ── Cheers, resubs, rewards ─────────────────────────────────────────────────

/**
 * A chat message for the stream pet ("!say hello"), which is never read out:
 * the bot sends those itself for messages it's reading. (Its own chat messages
 * are skipped before any of this; this is for everybody else's.)
 */
const forPet = (state: ChannelState, text: string): boolean => {
  const { pet } = state.config.tts;
  return pet.enabled && isTtsPetCommand(text, pet.command);
};

/** Queue in the background (synthesis takes a moment) and never throw. */
function runInBackground(
  rt: ChatRuntime,
  state: ChannelState,
  what: string,
  work: () => Promise<void>,
): void {
  try {
    void rt.tts
      .guard(work)
      .catch((err: unknown) =>
        rt.ctx.logger.warn({ err, channel: state.login, what }, 'Twitch TTS trigger failed'),
      );
  } catch (err) {
    rt.ctx.logger.warn({ err, channel: state.login, what }, 'Twitch TTS trigger failed');
  }
}

/** A cheer of at least the minimum reads its message (only this channel's, not Shared Chat). */
export function ttsOnCheer(rt: ChatRuntime, state: ChannelState, chat: ChatEvent): void {
  const config = state.config.tts;
  const bits = chat.cheer?.bits ?? 0;
  if (!config.enabled || !config.bits.enabled || bits < config.bits.min) return;
  if (forPet(state, chat.message.text)) return;
  runInBackground(rt, state, 'bits', async () => {
    const text = textFromFragments(chat.message.fragments, chat.message.text).trim();
    if (!text) return;
    const user = {
      id: chat.chatter_user_id,
      login: chat.chatter_user_login,
      name: chat.chatter_user_name,
    };
    const result = await rt.tts.enqueue(state, { source: 'bits', user, text });
    if (!result.ok && mayComplain(state, user.id)) {
      await rt.say(state, `@${user.name}, your cheer message wasn’t read: ${result.reason}`);
    }
  });
}

interface TtsNotification {
  notice_type: string;
  chatter_user_id: string;
  chatter_user_login: string;
  chatter_user_name: string;
  chatter_is_anonymous?: boolean;
  message?: { text?: string; fragments?: { type: string; text: string }[] | null } | null;
}

/** A resub with a message reads it (shared_chat_resub is a partner channel's). */
export function ttsOnNotification(
  rt: ChatRuntime,
  state: ChannelState,
  event: TtsNotification,
): void {
  const config = state.config.tts;
  if (event.notice_type !== 'resub' || !config.enabled || !config.resub.enabled) return;
  if (forPet(state, event.message?.text ?? '')) return;
  runInBackground(rt, state, 'resub', async () => {
    const text = textFromFragments(
      event.message?.fragments ?? undefined,
      event.message?.text ?? '',
    ).trim();
    if (!text) return;
    const anonymous = Boolean(event.chatter_is_anonymous);
    const user = anonymous
      ? { id: '', login: 'anonymous', name: 'Anonymous' }
      : {
          id: event.chatter_user_id,
          login: event.chatter_user_login,
          name: event.chatter_user_name,
        };
    const result = await rt.tts.enqueue(state, { source: 'resub', user, text });
    if (!result.ok && !anonymous && mayComplain(state, user.id)) {
      await rt.say(state, `@${user.name}, your resub message wasn’t read: ${result.reason}`);
    }
  });
}

/**
 * channel_points_custom_reward_redemption.add for the TTS reward. Refused
 * messages are cancelled on Twitch (a refund), which only works for the
 * reward the bot created.
 */
export function ttsOnRedemption(
  rt: ChatRuntime,
  state: ChannelState,
  event: Record<string, unknown>,
): void {
  const reward = event.reward as { id?: string; title?: string } | undefined;
  const str = (key: string) => (typeof event[key] === 'string' ? (event[key] as string) : '');
  const redemptionId = str('id');
  const rewardId = reward?.id ?? '';
  const user = { id: str('user_id'), login: str('user_login'), name: str('user_name') };
  if (ttsRewardSwitchedOff(state.config.tts, reward)) {
    // The bot's reward is still redeemable on Twitch while TTS is off: hand the points back.
    if (!redemptionId) return;
    runInBackground(rt, state, 'reward', async () => {
      const refunded = await rt.tts.cancelRedemption(state, { id: redemptionId, rewardId });
      if (refunded && mayComplain(state, user.id)) {
        await rt.say(
          state,
          `@${user.name}, text to speech is off right now. Your channel points were refunded.`,
        );
      }
    });
    return;
  }
  if (!ttsRewardMatches(state.config.tts, reward)) return;
  if (!redemptionId || !rewardId) return;
  if (forPet(state, str('user_input'))) {
    // Twitch shows the input in chat, so the pet has it already: not read, points back.
    runInBackground(rt, state, 'reward', async () => {
      const refunded = await rt.tts.cancelRedemption(state, { id: redemptionId, rewardId });
      if (!mayComplain(state, user.id)) return;
      const back = refunded ? ' Your channel points were refunded.' : '';
      await rt.say(
        state,
        `@${user.name}, your TTS wasn’t read: leave out !${state.config.tts.pet.command}.${back}`,
      );
    });
    return;
  }
  runInBackground(rt, state, 'reward', async () => {
    const result = await rt.tts.enqueue(state, {
      source: 'reward',
      user,
      text: str('user_input'),
      redemption: { id: redemptionId, rewardId },
    });
    if (result.ok) return;
    const back = result.refunded ? ' Your channel points were refunded.' : '';
    await rt.say(state, `@${user.name}, your TTS wasn’t read: ${result.reason}${back}`);
  });
}
