import {
  cleanRewardInput,
  rewardActive,
  rewardInputTooLong,
  rewardOnWeb,
  rewardPrice,
  viewerSiteOpen,
  type TwitchChatConfig,
  type TwitchReward,
  type TwitchRewardRoles,
} from './config/twitchChat';

/**
 * Redeeming one of the bot's rewards, the same way from chat (`!hydrate`) and
 * from the viewer site: the same gates, the same role pricing (rewardPrice),
 * the same cooldowns and per-stream limits, and the same bookkeeping. A chat
 * redeem and a web redeem share cooldowns and counts because both are read
 * from the redemption rows.
 *
 * The checks, the charge and the new row happen in one transaction under a
 * lock per reward (RewardRedeemStore.transaction + lockReward), so two
 * redeems at once, from the bot and the web app, are handled one after the
 * other; when anything fails the charge rolls back with it. The database side
 * is `rewardRedeemStore()` in @refx/database; this file only decides.
 */

export type RewardRedeemSource = 'CHAT' | 'WEB';

export type RewardRedeemRefusal =
  /** Rewards are off, or this reward is. */
  | 'disabled'
  /** Web: the viewer site is closed, or this reward isn't allowed on it. */
  | 'not_on_web'
  /** Web: the login is on the Points page's ignored list (other bots). */
  | 'ignored'
  /** The reward only works while live, and the stream is offline. */
  | 'live_only'
  /** The reward only works while offline, and the stream is live. */
  | 'offline_only'
  | 'input_required'
  /** Web: the text is longer than a redemption keeps (chat cuts it instead). */
  | 'input_too_long'
  /** The caller's screen refused the text (chat: blocked terms). */
  | 'blocked'
  /** It costs points and Points are off. */
  | 'points_off'
  /** Live, the reward has per-stream limits, and the stream's id isn't known yet. */
  | 'no_stream'
  /** Web: no usable idempotency key. */
  | 'invalid_key'
  | 'cooldown'
  | 'user_cooldown'
  | 'stream_limit'
  | 'user_stream_limit'
  | 'short'
  /** Web: this key was used already (`redemption` is set when it was this viewer's redeem of this reward). */
  | 'duplicate';

export interface RewardRedeemRequest {
  guildId: string;
  /** The channel's Twitch chat settings, already parsed (read fresh for the web). */
  config: Pick<TwitchChatConfig, 'channel' | 'points' | 'rewards'>;
  reward: TwitchReward;
  viewer: { userId: string; login: string; displayName: string };
  /** Chat: from the chatter's badges (twitchRewardRoles). Web: from Helix. */
  roles: TwitchRewardRoles;
  /** What the viewer typed, as typed (cleaned here). */
  input: string | null;
  source: RewardRedeemSource;
  live: boolean;
  /** Twitch's id of the live stream (the per-stream scope); ignored offline. */
  streamId: string | null;
  /** Web only: one key per click, so a retry or double click can't pay twice. */
  idempotencyKey?: string | null;
  /** Return true to refuse the text as 'blocked' (chat: blocked terms; staff skip it). */
  screen?: (input: string) => boolean;
  /** The clock the cooldowns are checked against, and the row's time (ms). */
  now?: number;
}

export interface RewardRedeemPlan {
  /** What this viewer pays after role pricing (0 = nothing is charged). */
  price: number;
  /** The cleaned text to keep, or null. */
  input: string | null;
  /** Mods and the broadcaster skip the per-viewer cooldown. */
  skipUserCooldown: boolean;
  /** Skips the queue: recorded as done straight away. */
  done: boolean;
}

export interface RewardRedemptionRef {
  id: string;
  rewardId: string;
  userId: string;
  status: 'PENDING' | 'DONE' | 'REFUNDED';
}

export type RewardRedeemResult =
  | {
      ok: true;
      redemption: { id: string; status: 'PENDING' | 'DONE' };
      price: number;
      /** The balance after paying; null when nothing was charged. */
      balance: number | null;
      input: string | null;
    }
  | {
      ok: false;
      reason: RewardRedeemRefusal;
      /** For 'cooldown' and 'user_cooldown': how long until it's free again. */
      retryAfterMs?: number;
      /** For 'duplicate': the redemption this key already made. */
      redemption?: { id: string; status: RewardRedemptionRef['status'] };
    };

export interface RewardRedeemUsage {
  /** The reward's latest counted (pending or done) redemption by anyone. */
  lastAt: Date | null;
  /** This viewer's latest counted redemption of it. */
  userLastAt: Date | null;
  /** Counted redemptions this stream (offline: since the last stream ended). */
  streamCount: number;
  userStreamCount: number;
}

export interface RewardRedemptionInsert {
  guildId: string;
  rewardId: string;
  rewardTitle: string;
  command: string;
  cost: number;
  userId: string;
  login: string;
  displayName: string;
  input: string | null;
  streamId: string | null;
  done: boolean;
  at: Date;
  source: RewardRedeemSource;
  idempotencyKey: string | null;
  /** Chat text was checked before saving; web text waits for the bot. */
  screened: boolean;
}

/** What the redeem needs inside its transaction. */
export interface RewardRedeemTx {
  /** Held until the transaction ends. */
  lockReward(guildId: string, rewardId: string): Promise<void>;
  findByKey(guildId: string, key: string): Promise<RewardRedemptionRef | null>;
  rewardUsage(query: {
    guildId: string;
    rewardId: string;
    userId: string;
    streamId: string | null;
  }): Promise<RewardRedeemUsage>;
  /** The new balance, or null when the viewer is short (nothing taken). */
  spendPoints(guildId: string, userId: string, amount: number): Promise<number | null>;
  createRedemption(row: RewardRedemptionInsert): Promise<{ id: string }>;
}

export interface RewardRedeemStore {
  /** Runs `fn` in one transaction: a throw rolls everything back. */
  transaction<T>(fn: (tx: RewardRedeemTx) => Promise<T>): Promise<T>;
  /** Outside a transaction, after a unique-key race. */
  findByKey(guildId: string, key: string): Promise<RewardRedemptionRef | null>;
  /** True for the database's unique-violation error. */
  isDuplicateKey(err: unknown): boolean;
}

/** Idempotency keys are random UUIDs (or anything else this tame). */
export const isRewardIdempotencyKey = (key: unknown): key is string =>
  typeof key === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(key);

type Checked = { ok: true; plan: RewardRedeemPlan } | { ok: false; reason: RewardRedeemRefusal };

const refuse = (reason: RewardRedeemRefusal) => ({ ok: false as const, reason });

/**
 * The checks that need no database, in the order chat has always answered
 * them: on, (web: on the site, not ignored), live or offline, the text, the
 * caller's screen, Points. Pure, so chat can answer before it throttles and
 * looks up the stream; redeemReward runs it again.
 */
export function checkRewardRedeem(request: RewardRedeemRequest): Checked {
  const { config, reward, source } = request;
  if (!rewardActive(config.rewards, reward)) return refuse('disabled');
  if (source === 'WEB') {
    if (!viewerSiteOpen(config) || !rewardOnWeb(config.rewards, reward)) return refuse('not_on_web');
    if (config.points.ignored.includes(request.viewer.login.toLowerCase())) return refuse('ignored');
    if (!isRewardIdempotencyKey(request.idempotencyKey)) return refuse('invalid_key');
  }
  if (request.live ? !reward.whenLive : !reward.whenOffline) {
    return refuse(request.live ? 'offline_only' : 'live_only');
  }

  const raw = request.input ?? '';
  let input: string | null = null;
  if (reward.input !== 'none') {
    // The web refuses text it would have to cut; chat cuts it, as before.
    const normalized = source === 'WEB' ? raw.normalize('NFC') : raw;
    if (source === 'WEB' && rewardInputTooLong(normalized)) return refuse('input_too_long');
    input = cleanRewardInput(normalized) || null;
  }
  if (reward.input === 'required' && !input) return refuse('input_required');
  if (input && request.screen?.(input)) return refuse('blocked');

  const price = rewardPrice(reward, config.rewards.pricing, request.roles);
  if (price > 0 && !config.points.enabled) return refuse('points_off');
  return {
    ok: true,
    plan: {
      price,
      input,
      skipUserCooldown: request.roles.broadcaster || request.roles.moderator,
      done: reward.skipQueue,
    },
  };
}

/** A key already used: the original redemption when it was this viewer's redeem of this reward. */
function duplicate(existing: RewardRedemptionRef, request: RewardRedeemRequest): RewardRedeemResult {
  const same = existing.userId === request.viewer.userId && existing.rewardId === request.reward.id;
  return same
    ? { ok: false, reason: 'duplicate', redemption: { id: existing.id, status: existing.status } }
    : { ok: false, reason: 'duplicate' };
}

/**
 * Redeem a reward: the checks above, then in one transaction under the
 * reward's lock: the idempotency key, the cooldowns and per-stream limits
 * (refunded redemptions don't count), the charge and the new row. Throws when
 * the database does (the charge is rolled back with everything else).
 */
export async function redeemReward(
  store: RewardRedeemStore,
  request: RewardRedeemRequest,
): Promise<RewardRedeemResult> {
  const checked = checkRewardRedeem(request);
  if (!checked.ok) return checked;
  const { plan } = checked;
  const { guildId, reward, viewer } = request;
  const limited = reward.perStream > 0 || reward.perUserPerStream > 0;
  if (request.live && !request.streamId && limited) return refuse('no_stream');
  const streamId = request.live ? request.streamId : null;
  const key = request.source === 'WEB' ? (request.idempotencyKey ?? null) : null;
  const now = request.now ?? Date.now();

  try {
    return await store.transaction(async (tx): Promise<RewardRedeemResult> => {
      await tx.lockReward(guildId, reward.id);
      // The same click again (it waited for the lock above if it was racing
      // itself): the first one's row, nothing charged twice.
      if (key) {
        const existing = await tx.findByKey(guildId, key);
        if (existing) return duplicate(existing, request);
      }
      const usage = await tx.rewardUsage({ guildId, rewardId: reward.id, userId: viewer.userId, streamId });
      const left = (at: Date | null, seconds: number) =>
        at && seconds > 0 ? at.getTime() + seconds * 1000 - now : 0;
      const channelWait = left(usage.lastAt, reward.cooldown);
      if (channelWait > 0) return { ok: false, reason: 'cooldown', retryAfterMs: channelWait };
      if (!plan.skipUserCooldown) {
        const userWait = left(usage.userLastAt, reward.userCooldown);
        if (userWait > 0) return { ok: false, reason: 'user_cooldown', retryAfterMs: userWait };
      }
      if (reward.perStream > 0 && usage.streamCount >= reward.perStream) {
        return refuse('stream_limit');
      }
      if (reward.perUserPerStream > 0 && usage.userStreamCount >= reward.perUserPerStream) {
        return refuse('user_stream_limit');
      }
      // Free (a free reward, or a mod with mods free): nothing to charge.
      let balance: number | null = null;
      if (plan.price > 0) {
        balance = await tx.spendPoints(guildId, viewer.userId, plan.price);
        if (balance === null) return refuse('short');
      }
      const row = await tx.createRedemption({
        guildId,
        rewardId: reward.id,
        rewardTitle: reward.title,
        command: reward.command,
        // What was charged, not the base cost: a refund gives back exactly this.
        cost: plan.price,
        userId: viewer.userId,
        login: viewer.login,
        displayName: viewer.displayName,
        input: plan.input,
        streamId,
        done: plan.done,
        // The clock the cooldowns above were checked against.
        at: new Date(now),
        source: request.source,
        idempotencyKey: key,
        screened: request.source === 'CHAT',
      });
      return {
        ok: true,
        redemption: { id: row.id, status: plan.done ? 'DONE' : 'PENDING' },
        price: plan.price,
        balance,
        input: plan.input,
      };
    });
  } catch (err) {
    // The same key for another reward at the same moment (a different lock):
    // the unique index stopped the second insert and rolled its charge back.
    if (key && store.isDuplicateKey(err)) {
      const existing = await store.findByKey(guildId, key);
      if (existing) return duplicate(existing, request);
    }
    throw err;
  }
}

// ── Refunds ─────────────────────────────────────────────────────────────────

/**
 * Refunds of web text (a reward's input, a TTS message) because Twitch's chat
 * was in a mode the viewer couldn't have talked in: they'd never have got the
 * text into chat, so the website doesn't let it through either.
 */
export const WEB_CHAT_MODE_REASONS = ['emote_only', 'subscribers_only', 'followers_only'] as const;

/** A chat-mode refund as the viewer reads it; null for any other reason. */
export function chatModeRefundLabel(reason: string | null | undefined): string | null {
  switch (reason) {
    case 'emote_only':
      return 'chat is emote-only right now';
    case 'subscribers_only':
      return 'chat is subscribers-only right now';
    case 'followers_only':
      return 'chat is followers-only right now';
    default:
      return null;
  }
}

/**
 * Why a redemption was refunded (TwitchRewardRedemption.refundReason). "mod"
 * is the dashboard queue's refund; the rest are the bot's checks of web
 * redemptions (the outbox).
 */
export const REWARD_REFUND_REASONS = [
  'mod',
  /** The text has a blocked term, a link or too many mentions, or AutoMod would hold it. */
  'blocked',
  /** The viewer is banned or timed out in the channel. */
  'banned',
  /** The stream it was redeemed in ended before the bot got to it. */
  'stream_ended',
  /** The bot couldn't check it in time (it was offline, or Twitch was). */
  'not_processed',
  /** No token can read the channel's ban list or ask AutoMod, so the bot can't check it. */
  'unchecked',
  /** Chat is in a mode the viewer couldn't talk in (web text only; see chatModeRefundLabel). */
  ...WEB_CHAT_MODE_REASONS,
] as const;
export type RewardRefundReason = (typeof REWARD_REFUND_REASONS)[number];

/**
 * The reason as a viewer reads it in their history. Never "banned": the page
 * says "can't redeem right now", the same as the plan's security notes.
 */
export function rewardRefundLabel(reason: string | null | undefined): string | null {
  switch (reason) {
    case 'mod':
      return 'refunded by a mod';
    case 'blocked':
      return 'the text isn’t allowed here';
    case 'banned':
      return 'can’t redeem right now';
    case 'stream_ended':
      return 'the stream ended';
    case 'not_processed':
      return 'not processed in time';
    case 'unchecked':
      return 'couldn’t be checked right now';
    default:
      return chatModeRefundLabel(reason);
  }
}
