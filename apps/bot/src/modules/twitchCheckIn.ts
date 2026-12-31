import { recordCheckIn } from '@refx/database';
import { pushBonkEvent, twitchCheckInReward } from '@refx/shared';
import { formatPoints } from '../lib/twitchChat/points';
import { redis } from '../services/redis';
import type { ChannelState, Chatter, ChatRuntime } from './twitchChatRuntime';
import { grantPoints } from './twitchPointsData';

/**
 * Check-ins (!ribbit, or the name the channel gave it on the Points page):
 * once per stream, each viewer can check in. A sound plays
 * through the Bonk overlay in OBS (even while Bonk itself is off), they get
 * points that grow with their streak of streams in a row, and the bot replies
 * with the streak and their new balance. The database row per (stream,
 * viewer) is what stops a second check-in, so it holds across bot restarts.
 *
 * Going live brings a rush of check-ins, and the bot has one send budget for
 * everything (alerts, timers, mod replies). So only the first check-in in a
 * quiet spell gets its own reply; the ones after it are collected for a few
 * seconds and confirmed together in one message.
 */

/** One error reply per person this often, so spam can't drain the send budget. */
const COMPLAINT_GAP_MS = 10_000;
/** Check-ins this soon after a reply are confirmed together in one message. */
export const CHECK_IN_BATCH_MS = 5_000;
/** Longest combined message (Twitch allows 500 characters). */
const COMBINED_MAX_LENGTH = 450;

/** True when this person hasn't had a check-in error reply in the last few seconds. */
function mayComplain(state: ChannelState, userId: string): boolean {
  const key = `checkine:${userId}`;
  const now = Date.now();
  if ((state.cooldowns.get(key) ?? 0) > now) return false;
  state.cooldowns.set(key, now + COMPLAINT_GAP_MS);
  return true;
}

/** A viewer typed the check-in command. Never throws. */
export async function handleCheckIn(
  rt: ChatRuntime,
  state: ChannelState,
  chatter: Chatter,
): Promise<void> {
  try {
    await runCheckIn(rt, state, chatter);
  } catch (err) {
    rt.ctx.logger.warn(
      { err, channel: state.login, user: chatter.login },
      'Twitch check-in failed',
    );
  }
}

async function runCheckIn(rt: ChatRuntime, state: ChannelState, chatter: Chatter): Promise<void> {
  const config = state.config.checkIn;
  if (!config.enabled) return;
  const fail = async (message: string) => {
    if (mayComplain(state, chatter.id)) await rt.respond(state, chatter, message, 'mention');
  };

  if (!state.live) return void (await fail('check-ins open when the stream is live.'));
  // Twitch's stream id tells one stream from the next, even on the same day.
  // The id the stream.online event carried comes first: Helix lags both ways,
  // not listing a new stream for 30–90 s and still listing one that just
  // ended, so after a crash and restart it would hand back the old stream's
  // id. Helix only fills in when the bot started mid-stream (no event seen).
  // Both are the same Twitch stream id, so a check-in counts for the same
  // stream either way.
  const streamKey = state.liveStream?.id ?? (await rt.stream(state))?.id;
  if (!streamKey) {
    return void (await fail('I can’t see the stream yet, try again in a minute.'));
  }

  const result = await recordCheckIn(
    state.guildId,
    { id: chatter.id, login: chatter.login },
    streamKey,
  );
  if (!result.fresh) {
    return void (await fail('you already checked in this stream. See you next time!'));
  }

  // From here on the check-in counts, so a failed grant or push doesn't stop
  // the rest: they still hear the ribbit and get their reply.
  let points: CheckInPoints | null = null;
  const amount = twitchCheckInReward(config, result.streak);
  // Viewers on the Points ignore list (other bots, and this one) check in and
  // croak like anyone else, they just don't earn, as everywhere else.
  const earns = state.config.points.enabled && !rt.points.ignored(state, chatter.login);
  if (earns && amount > 0) {
    try {
      const balance = await grantPoints(
        state.guildId,
        { id: chatter.id, login: chatter.login, name: chatter.name },
        amount,
      );
      points = { amount, balance, currency: state.config.points.name };
    } catch (err) {
      rt.ctx.logger.warn(
        { err, channel: state.login, user: chatter.login, amount },
        'Twitch check-in points failed',
      );
    }
  }

  try {
    await pushBonkEvent(redis, state.guildId, {
      type: 'sound',
      sound: config.sound,
      volume: config.volume,
      source: 'checkin',
      by: chatter.name,
    });
  } catch (err) {
    rt.ctx.logger.warn({ err, channel: state.login }, 'Twitch check-in sound push failed');
  }

  if (config.reply) await confirm(rt, state, chatter, result.streak, result.total, points);
}

// ── Confirmations ───────────────────────────────────────────────────────────

/** One check-in waiting for the combined message. */
export interface CheckInEntry {
  /** Display name. */
  name: string;
  streak: number;
  /** Points it gave (0 for none). */
  amount: number;
}

interface Batch {
  rt: ChatRuntime;
  entries: CheckInEntry[];
  timer: NodeJS.Timeout;
}

/** broadcasterId → the collecting window that's open there. */
const batches = new Map<string, Batch>();

/**
 * Reply on its own when the channel's been quiet; otherwise add to the
 * window that's collecting, which posts them all in one message.
 */
async function confirm(
  rt: ChatRuntime,
  state: ChannelState,
  chatter: Chatter,
  streak: number,
  total: number,
  points: CheckInPoints | null,
): Promise<void> {
  const open = batches.get(state.broadcasterId);
  if (open) {
    open.entries.push({ name: chatter.name, streak, amount: points?.amount ?? 0 });
    return;
  }
  batches.set(state.broadcasterId, { rt, entries: [], timer: startWindow(state.broadcasterId) });
  await rt.respond(state, chatter, checkInReply(streak, total, points), 'mention');
}

function startWindow(broadcasterId: string): NodeJS.Timeout {
  const timer = setTimeout(() => void closeWindow(broadcasterId), CHECK_IN_BATCH_MS);
  // A pending confirmation never keeps the bot from exiting.
  timer.unref?.();
  return timer;
}

/** A window ended: post what it collected, and keep collecting while it's busy. */
async function closeWindow(broadcasterId: string): Promise<void> {
  const batch = batches.get(broadcasterId);
  if (!batch) return;
  const entries = batch.entries.splice(0);
  if (entries.length === 0) {
    // Quiet for a whole window: the next check-in gets its own reply again.
    batches.delete(broadcasterId);
    return;
  }
  // Still busy, so the next ones wait for the next window too: a long rush
  // posts one message per window rather than a reply plus a message each time.
  batch.timer = startWindow(broadcasterId);
  await postCombined(batch.rt, broadcasterId, entries);
}

async function postCombined(
  rt: ChatRuntime,
  broadcasterId: string,
  entries: CheckInEntry[],
): Promise<void> {
  // The current state: the one the window started with may be stale.
  const state = rt.channelState(broadcasterId);
  if (!state) {
    // The channel was removed: drop what's waiting and stop the window.
    const batch = batches.get(broadcasterId);
    if (batch) clearTimeout(batch.timer);
    batches.delete(broadcasterId);
    return;
  }
  if (!state.config.checkIn.enabled || !state.config.checkIn.reply) return;
  try {
    await rt.say(state, combinedCheckInReply(entries, state.config.points.name));
  } catch (err) {
    rt.ctx.logger.warn({ err, channel: state.login }, 'Twitch check-in confirmation failed');
  }
}

/**
 * On shutdown: stop every window and post what's waiting (the points were
 * already given, so people still hear they're checked in).
 */
export async function flushCheckIns(): Promise<void> {
  const pending = [...batches.entries()];
  batches.clear();
  await Promise.all(
    pending.map(async ([broadcasterId, batch]) => {
      clearTimeout(batch.timer);
      if (batch.entries.length > 0) await postCombined(batch.rt, broadcasterId, batch.entries);
    }),
  );
}

export interface CheckInPoints {
  /** Points this check-in gave. */
  amount: number;
  /** Their balance afterwards. */
  balance: number;
  /** What the channel calls its points ("Ribbits"). */
  currency: string;
}

/**
 * The chat reply to a check-in: the streak (when there is one), how many
 * check-ins they have, and the points it gave (when it gave any).
 */
export function checkInReply(streak: number, total: number, points: CheckInPoints | null): string {
  const count = total <= 1 ? 'your first check-in!' : `${formatPoints(total)} check-ins so far`;
  const head =
    streak > 1
      ? `ribbit! 🐸 You’re checked in, ${formatPoints(streak)} streams in a row (${count}).`
      : `ribbit! 🐸 You’re checked in for this stream (${count}).`;
  if (!points) return head;
  return `${head} +${formatPoints(points.amount)} ${points.currency}, you have ${formatPoints(points.balance)}.`;
}

/**
 * One message confirming several check-ins: each name with its streak (when
 * it's more than one stream), and the points, as "+50 Ribbits each" when
 * everyone got the same or per name when not. Balances are left out (there's
 * !points for that). Names that don't fit end as "and 12 more".
 */
export function combinedCheckInReply(
  entries: CheckInEntry[],
  currency: string,
  maxLength = COMBINED_MAX_LENGTH,
): string {
  const amounts = new Set(entries.map((e) => e.amount));
  const [only] = amounts;
  const shared = amounts.size === 1 && only !== undefined && only > 0 ? only : null;
  const label = (entry: CheckInEntry) => {
    const streak = entry.streak > 1 ? ` (${formatPoints(entry.streak)} in a row)` : '';
    const points =
      shared === null && entry.amount > 0 ? ` +${formatPoints(entry.amount)} ${currency}` : '';
    return `${entry.name}${streak}${points}`;
  };
  const tail =
    shared === null
      ? ''
      : ` +${formatPoints(shared)} ${currency}${entries.length > 1 ? ' each' : ''}`;
  const build = (names: string[], more: number) =>
    `ribbit! 🐸 Checked in: ${names.join(', ')}${more > 0 ? ` and ${formatPoints(more)} more` : ''}${tail}`;

  const names: string[] = [];
  for (const [index, entry] of entries.entries()) {
    const next = [...names, label(entry)];
    // Always at least one name, however long.
    if (names.length > 0 && build(next, entries.length - index - 1).length > maxLength) break;
    names.push(label(entry));
  }
  return build(names, entries.length - names.length);
}
