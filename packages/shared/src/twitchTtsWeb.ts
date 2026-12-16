import {
  tidyTtsText,
  ttsPrice,
  ttsTextLength,
  ttsWebVoices,
  viewerTtsOpen,
  type TwitchChatConfig,
  type TwitchRewardRoles,
} from './config/twitchChat';
import { WEB_CHAT_MODE_REASONS, chatModeRefundLabel, isRewardIdempotencyKey } from './twitchRewardRedeem';

/**
 * Text to speech sent from the viewer site (/c/<channel>/tts). The web app
 * runs the checks chat's !tts runs before it pays (TTS on, live only, the
 * account allowed, one message waiting per viewer, the queue not full, the
 * per-viewer cooldown), charges the !tts price with role pricing (ttsPrice,
 * the same function chat uses) and saves a request row, all in one
 * transaction under a per-channel lock. The bot then screens the text and the
 * viewer like a web reward redeem (blocked terms, filters, bans) and puts it
 * through the very same TTS queue as !tts, which has the last word: anything
 * it refuses, or that's skipped or expires later, is refunded, exactly what
 * was charged and only once. The database side is `ttsWebStore()` in
 * @refx/database; this file only decides.
 */

export type WebTtsRefusal =
  /** TTS, its website option or the viewer site is off. */
  | 'off'
  /** The login is ignored on the Points page or blocked from TTS. */
  | 'ignored'
  | 'invalid_key'
  | 'empty'
  /** Longer than the channel's longest message (chat cuts it; the web refuses it). */
  | 'too_long'
  /** Not one of the voices the streamer lets viewers pick. */
  | 'voice'
  /** TTS only works while live, and the stream is offline. */
  | 'offline'
  /** It costs points and Points are off. */
  | 'points_off'
  /** The viewer already has a message waiting to be read (chat's rule too). */
  | 'waiting'
  | 'queue_full'
  /** The per-viewer cooldown (mods and the broadcaster skip it, like in chat). */
  | 'cooldown'
  | 'short'
  /** This key was used already (`request` is set when it was this viewer's). */
  | 'duplicate';

export interface WebTtsRequest {
  guildId: string;
  /** Read fresh from the database. */
  config: Pick<TwitchChatConfig, 'channel' | 'points' | 'rewards' | 'tts'>;
  viewer: { userId: string; login: string; displayName: string };
  /** From Twitch (fresh), for the price and the cooldown exemption. */
  roles: TwitchRewardRoles;
  /** What the viewer typed, as typed. */
  text: string;
  voice: string;
  live: boolean;
  streamId: string | null;
  idempotencyKey: unknown;
  /** The clock the cooldown is checked against, and the row's time (ms). */
  now?: number;
}

export interface WebTtsPlan {
  /** What this viewer pays (0 = nothing is charged). */
  price: number;
  /** The tidied text. */
  text: string;
  voice: string;
  /** A mod or the broadcaster: skips the per-viewer cooldown (as `exempt` does in chat). */
  staff: boolean;
}

export interface WebTtsRequestRef {
  id: string;
  userId: string;
  status: 'CHECKING' | 'QUEUED' | 'REFUNDED';
}

export type WebTtsResult =
  | {
      ok: true;
      request: { id: string };
      price: number;
      /** The balance after paying; null when nothing was charged. */
      balance: number | null;
    }
  | {
      ok: false;
      reason: WebTtsRefusal;
      /** For 'cooldown': how long until it's free again. */
      retryAfterMs?: number;
      /** For 'duplicate': the request this key already made, when it was this viewer's. */
      request?: { id: string };
    };

export interface WebTtsUsage {
  /** Messages waiting or playing in the channel, plus web requests not yet checked. */
  active: number;
  /** The same for this viewer. */
  mine: number;
  /** This viewer's latest TTS message (any trigger) or web request that wasn't refunded. */
  lastAt: Date | null;
}

export interface WebTtsInsert {
  guildId: string;
  userId: string;
  login: string;
  displayName: string;
  text: string;
  voice: string;
  cost: number;
  staff: boolean;
  streamId: string | null;
  idempotencyKey: string;
  at: Date;
}

export interface WebTtsTx {
  /** Held until the transaction ends: one web TTS per channel at a time. */
  lock(guildId: string): Promise<void>;
  findByKey(guildId: string, key: string): Promise<WebTtsRequestRef | null>;
  usage(guildId: string, userId: string): Promise<WebTtsUsage>;
  /** The new balance, or null when the viewer is short (nothing taken). */
  spendPoints(guildId: string, userId: string, amount: number): Promise<number | null>;
  createRequest(row: WebTtsInsert): Promise<{ id: string }>;
}

export interface WebTtsStore {
  transaction<T>(fn: (tx: WebTtsTx) => Promise<T>): Promise<T>;
  findByKey(guildId: string, key: string): Promise<WebTtsRequestRef | null>;
  isDuplicateKey(err: unknown): boolean;
}

type Checked = { ok: true; plan: WebTtsPlan } | { ok: false; reason: WebTtsRefusal };

const refuse = (reason: WebTtsRefusal) => ({ ok: false as const, reason });

/**
 * The checks that need no database, in the order chat answers them: on, the
 * account, live, the text, the voice, Points. Pure, so the page can show the
 * same state; sendWebTts runs it again.
 */
export function checkWebTts(request: WebTtsRequest): Checked {
  const { config, viewer } = request;
  const { tts } = config;
  if (!viewerTtsOpen(config)) return refuse('off');
  const login = viewer.login.toLowerCase();
  if (config.points.ignored.includes(login) || tts.blockedUsers.includes(login)) {
    return refuse('ignored');
  }
  if (!isRewardIdempotencyKey(request.idempotencyKey)) return refuse('invalid_key');
  if (tts.liveOnly && !request.live) return refuse('offline');

  const raw = typeof request.text === 'string' ? request.text : '';
  if (ttsTextLength(raw) > tts.maxChars) return refuse('too_long');
  const text = tidyTtsText(raw);
  if (!text) return refuse('empty');
  if (!(ttsWebVoices(tts) as string[]).includes(request.voice)) return refuse('voice');

  const price = ttsPrice(config, request.roles);
  if (price > 0 && !config.points.enabled) return refuse('points_off');
  return {
    ok: true,
    plan: {
      price,
      text,
      voice: request.voice,
      staff: request.roles.broadcaster || request.roles.moderator,
    },
  };
}

function duplicate(existing: WebTtsRequestRef, request: WebTtsRequest): WebTtsResult {
  return existing.userId === request.viewer.userId
    ? { ok: false, reason: 'duplicate', request: { id: existing.id } }
    : { ok: false, reason: 'duplicate' };
}

/**
 * Send a TTS message from the website: the key first (a retry of a send that
 * went through is "duplicate" whatever changed since: the text, the voice
 * list, the stream), the checks above, then in one transaction under the
 * channel's lock: the key again (two clicks at once), the queue and the
 * viewer's waiting message, the cooldown, the charge and the request row.
 * Throws when the database does (the charge is rolled back with everything
 * else).
 */
export async function sendWebTts(store: WebTtsStore, request: WebTtsRequest): Promise<WebTtsResult> {
  if (isRewardIdempotencyKey(request.idempotencyKey)) {
    const earlier = await store.findByKey(request.guildId, request.idempotencyKey);
    if (earlier) return duplicate(earlier, request);
  }
  const checked = checkWebTts(request);
  if (!checked.ok) return checked;
  const { plan } = checked;
  const { guildId, viewer, config } = request;
  const key = request.idempotencyKey as string;
  const now = request.now ?? Date.now();

  try {
    return await store.transaction(async (tx): Promise<WebTtsResult> => {
      await tx.lock(guildId);
      const existing = await tx.findByKey(guildId, key);
      if (existing) return duplicate(existing, request);
      const usage = await tx.usage(guildId, viewer.userId);
      if (usage.mine > 0) return refuse('waiting');
      if (usage.active >= config.tts.maxQueue) return refuse('queue_full');
      if (!plan.staff && usage.lastAt && config.tts.userCooldown > 0) {
        const wait = usage.lastAt.getTime() + config.tts.userCooldown * 1000 - now;
        if (wait > 0) return { ok: false, reason: 'cooldown', retryAfterMs: wait };
      }
      let balance: number | null = null;
      if (plan.price > 0) {
        balance = await tx.spendPoints(guildId, viewer.userId, plan.price);
        if (balance === null) return refuse('short');
      }
      const row = await tx.createRequest({
        guildId,
        userId: viewer.userId,
        login: viewer.login.toLowerCase(),
        displayName: viewer.displayName,
        text: plan.text,
        voice: plan.voice,
        // What was charged: a refund gives back exactly this.
        cost: plan.price,
        staff: plan.staff,
        streamId: request.live ? request.streamId : null,
        idempotencyKey: key,
        at: new Date(now),
      });
      return { ok: true, request: { id: row.id }, price: plan.price, balance };
    });
  } catch (err) {
    if (store.isDuplicateKey(err)) {
      const existing = await store.findByKey(guildId, key);
      if (existing) return duplicate(existing, request);
    }
    throw err;
  }
}

// ── Refunds and statuses ────────────────────────────────────────────────────

/**
 * Why a web TTS request was refunded before it reached the queue
 * (TwitchTtsWebRequest.refundReason). The reward outbox's reasons, plus
 * "refused": the TTS queue itself turned it down, with its own words in
 * refundDetail ("Text to speech is on cooldown for 12s.").
 */
export const TTS_WEB_REFUND_REASONS = [
  /** A blocked term or a spam filter, or Twitch's AutoMod would hold it. */
  'blocked',
  'banned',
  'stream_ended',
  'not_processed',
  /** No token can read the ban list or ask AutoMod. */
  'unchecked',
  'refused',
  /** Chat was emote-, subscribers- or followers-only and the viewer couldn't have talked. */
  ...WEB_CHAT_MODE_REASONS,
] as const;
export type TtsWebRefundReason = (typeof TTS_WEB_REFUND_REASONS)[number];

/** A refund reason as the viewer reads it (never "banned"). */
export function ttsWebRefundLabel(reason: string | null | undefined, detail?: string | null): string | null {
  switch (reason) {
    case 'blocked':
      return 'the message isn’t allowed here';
    case 'banned':
      return 'can’t send TTS right now';
    case 'stream_ended':
      return 'the stream ended';
    case 'not_processed':
      return 'not processed in time';
    case 'unchecked':
      return 'couldn’t be checked right now';
    case 'refused':
      return detail?.trim() ? detail.trim().replace(/\.$/, '') : 'it couldn’t be read';
    default:
      return chatModeRefundLabel(reason);
  }
}
