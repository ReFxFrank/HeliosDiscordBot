import { randomUUID } from 'node:crypto';
import {
  describePollyError,
  PollyError,
  pollyCredentials,
  pollyDescribeVoices,
  pollyErrorUnbilled,
  pollyMonthlyCharLimit,
  pollySynthesize,
  pollyUsageChars,
  pruneTtsWebRequests,
  refundTtsWebRequest,
} from '@refx/database';
import {
  TTS_ENGINE_KEY,
  TTS_FALLBACK_VOICE,
  TTS_POLLY_USAGE_TTL_SECONDS,
  TWITCH_DEFAULT_LOOKALIKES,
  TWITCH_POINTS_MAX,
  TWITCH_TTS_MAX_AGE_MINUTES,
  ttsAudioKey,
  ttsLanguageVoice,
  ttsPausedKey,
  ttsPiperVoice,
  ttsPollyUsageKey,
  ttsVoiceInfo,
  ttsWebVoices,
  type TtsEngineStatus,
  type TtsSource,
  type TwitchChatConfig,
  type TwitchTtsLanguage,
  type TwitchTtsVoice,
} from '@refx/shared';
import { env } from '../env';
import { findBlockedTerm } from '../lib/twitchChat/filters';
import {
  cleanTtsName,
  cleanTtsText,
  hasBlockedWord,
  joinWavs,
  ttsLanguageText,
  ttsLengthScale,
  ttsSpokenText,
  ttsTextLanguage,
  wavDurationMs,
} from '../lib/twitchChat/tts';
import type { ChannelState, ChatRuntime } from './twitchChatRuntime';
import { grantPoints, type ViewerRef } from './twitchPointsData';
import {
  claimSettlement,
  clearWaiting,
  countActive,
  createTtsMessage,
  expireOld,
  pruneTtsMessages,
  queuePosition,
  recoverLeases,
  skipPlaying,
  unclaimSettlement,
  unsettledRows,
  TtsWebRequestGone,
  TTS_TERMINAL_STATUSES,
} from './twitchTtsData';

/**
 * Twitch text to speech (part of TWITCH_CHAT). Viewer messages from !tts
 * (paid with loyalty points), a channel point reward, cheers and resubs are
 * cleaned, synthesized by the Piper container (TTS_URL) or, for the classic
 * stream voices, Amazon Polly (the instance's own AWS key, capped per month),
 * stored in Redis and queued in TwitchTtsMessage rows; the OBS overlay on the
 * dashboard leases and plays them. A Polly voice that can't be used (no key,
 * over the monthly limit, AWS failing) is read by the built-in Piper voice
 * instead. A settlement loop expires stale messages, recovers lost overlay
 * leases and, exactly once per row, refunds points and fulfils or cancels the
 * channel point redemption.
 */

type TtsConfig = TwitchChatConfig['tts'];

/** Mod controls: `!tts skip|pause|resume|clear` and the dashboard buttons. */
export type TtsControl = 'skip' | 'pause' | 'resume' | 'clear';
export const TTS_CONTROLS: readonly TtsControl[] = ['skip', 'pause', 'resume', 'clear'];

/** An overlay gets this many tries at a message before it counts as failed. */
export const TTS_MAX_ATTEMPTS = 2;
/** Most synthesis requests waiting for the engine at once. */
const ENGINE_MAX_WAITING = 20;
/** Most synthesis requests one channel may have waiting, so a raid can't starve the rest. */
const ENGINE_GUILD_MAX_WAITING = 5;
const ENGINE_TIMEOUT_MS = 15_000;
const ENGINE_TIMEOUT_MAX_MS = 45_000;
const HEALTH_TIMEOUT_MS = 5_000;
const HEALTH_EVERY_MS = 60_000;
/** Most Amazon Polly calls running at once (they skip Piper's one-at-a-time line). */
export const TTS_POLLY_MAX_IN_FLIGHT = 3;
/** The AWS key is checked (a free DescribeVoices call) at most this often. */
export const TTS_POLLY_CHECK_EVERY_MS = 10 * 60_000;
/** A Polly fallback is logged at most this often. */
const POLLY_WARN_EVERY_MS = 60_000;
/** Channels with TTS off are only tidied every this many ticks. */
const IDLE_TICK_EVERY = 12;
const SETTLE_BATCH = 50;
const SHUTDOWN_TIMEOUT_MS = 8_000;
/** Finished messages are deleted after this long. */
const KEEP_MS = 30 * 86_400_000;
const PRUNE_EVERY_MS = 6 * 3_600_000;
/** A redemption update Twitch refused for a passing reason is tried this many times in all. */
const REDEMPTION_TRIES = 10;
/** Tries for a redemption cancelled straight away (no row to retry from later). */
const REDEMPTION_TRIES_NOW = 3;
const REWARD_PROMPT = 'Your message is read aloud on stream.';
const REDEMPTIONS_SCOPE = 'channel:manage:redemptions';
const RESTARTING = 'The bot is restarting, try again in a minute.';
/** Read out and captioned instead of a name with a blocked word in it. */
const HIDDEN_NAME = 'Someone';
/** Audio outlives the longest wait the settings allow; settlement deletes it sooner. */
const AUDIO_TTL_SECONDS = TWITCH_TTS_MAX_AGE_MINUTES * 60 + 600;

/** Thrown when there's no voice engine to talk to (TTS_URL unset or unreachable). */
export class TtsUnavailable extends Error {
  constructor(message = 'The voice engine is offline.') {
    super(message);
    this.name = 'TtsUnavailable';
  }
}

/** Thrown when too many messages are already waiting for the engine. */
export class TtsBusy extends Error {
  constructor() {
    super('Text to speech is busy, try again in a moment.');
    this.name = 'TtsBusy';
  }
}

export interface TtsEnqueueInput {
  source: TtsSource;
  user: ViewerRef;
  /** Message text, emotes/cheermotes already left out. */
  text: string;
  /** Loyalty points already spent on this (refunded if it never plays). */
  cost?: number;
  /** Channel point redemption to fulfil or cancel. */
  redemption?: { id: string; rewardId: string };
  /** Skip the live-only rule (dashboard test). */
  bypassLive?: boolean;
  /** Skip the per-viewer cooldown (mods using !tts). */
  exempt?: boolean;
  /**
   * The voice a viewer picked on the website: used when it's still one the
   * settings let viewers pick (ttsWebVoices), else the settings' voice.
   */
  voice?: string;
  /**
   * Sent from the viewer site: `cost` was charged there. A refusal refunds it
   * through the request row (once, with the reason for the viewer's list),
   * and the message row is linked to the request when it's saved.
   */
  web?: { requestId: string };
}

export type TtsEnqueueResult =
  | { ok: true; id: string; position: number; status: 'pending' | 'queued' }
  | {
      ok: false;
      reason: string;
      /** Points went back / the redemption was cancelled on Twitch. */
      refunded: boolean;
    };

export interface TtsCommandResult {
  ok: boolean;
  message: string;
  rewardId?: string;
}

/** Synthesized speech and the voice that actually read it. */
export interface TtsSpeech {
  /** WAV bytes. */
  audio: Buffer;
  /** The chosen voice, or TTS_FALLBACK_VOICE when a Polly voice couldn't be used. */
  voice: TwitchTtsVoice;
  /** Why a Polly voice fell back to Piper, in plain words (never a key). */
  fallback?: string;
  /** Set when the message was read by a voice for its language (TWITCH_TTS_LANGUAGES). */
  language?: TwitchTtsLanguage;
  /** That voice's Polly VoiceId. */
  languageVoice?: string;
}

/** Which engine reads a message. */
export type TtsVoicePlan =
  | { provider: 'polly'; voice: TwitchTtsVoice; pollyId: string; limit: number }
  | { provider: 'piper'; voice: TwitchTtsVoice; fallback?: string };

/** Why a Polly call wasn't made or didn't work (all safe to log). */
export interface PollyFallback {
  reason: string;
  /** AWS error type, e.g. `ThrottlingException`. */
  code?: string;
  status?: number;
}

/** The Redis calls the Polly character cap needs (ioredis fits). */
export interface TtsUsageStore {
  incrby(key: string, increment: number): Promise<number>;
  expire(key: string, seconds: number): Promise<number>;
  decrby(key: string, decrement: number): Promise<number>;
}

/** A held share of this month's Polly characters. */
export interface PollyReservation {
  chars: number;
  /** Gives the characters back (only the first call counts). */
  release(): Promise<void>;
}

export const TTS_POLLY_NO_KEY = 'No AWS key is set';
export const TTS_POLLY_OVER_LIMIT = 'This month’s Amazon Polly character limit is used up';
export const TTS_POLLY_GUILD_OVER_LIMIT =
  'This channel’s share of this month’s Amazon Polly characters is used up';
export const TTS_POLLY_NO_COUNTER = 'The Amazon Polly usage counter (Redis) isn’t reachable';

// ── Pure helpers (unit tested) ──────────────────────────────────────────────

/** `!tts skip` and friends: the control word when it's the only argument. */
export function ttsControlWord(args: readonly string[]): TtsControl | null {
  if (args.length !== 1) return null;
  const word = (args[0] ?? '').toLowerCase();
  return TTS_CONTROLS.find((control) => control === word) ?? null;
}

/** What settling a finished row means: points to refund and the redemption update. */
export function ttsSettlement(row: {
  status: string;
  cost: number;
  redemptionId: string | null;
  rewardId: string | null;
}): { refund: number; redemption: 'FULFILLED' | 'CANCELED' | null } | null {
  if (!(TTS_TERMINAL_STATUSES as readonly string[]).includes(row.status)) return null;
  const played = row.status === 'played';
  return {
    refund: played ? 0 : Math.max(0, Math.trunc(row.cost)),
    redemption: row.redemptionId && row.rewardId ? (played ? 'FULFILLED' : 'CANCELED') : null,
  };
}

/** Where a message whose overlay lease ran out goes next. */
export function ttsLeaseOutcome(attempts: number): 'queued' | 'failed' {
  return attempts < TTS_MAX_ATTEMPTS ? 'queued' : 'failed';
}

/** Whether the TTS reward should be redeemable: TTS and its reward trigger both on. */
export function ttsRewardLive(config: TtsConfig): boolean {
  return config.enabled && config.reward.enabled;
}

/** Whether a redeemed channel point reward is the TTS one. */
export function ttsRewardMatches(
  config: TtsConfig,
  reward: { id?: string; title?: string } | undefined,
): boolean {
  if (!reward || !ttsRewardLive(config)) return false;
  if (config.reward.rewardId) return reward.id === config.reward.rewardId;
  const title = (reward.title ?? '').trim().toLowerCase();
  return title !== '' && title === config.reward.title.trim().toLowerCase();
}

/**
 * A redemption of the bot-made reward while TTS or its reward trigger is off
 * (Twitch still had it enabled): it should be cancelled so the points go back.
 */
export function ttsRewardSwitchedOff(
  config: TtsConfig,
  reward: { id?: string } | undefined,
): boolean {
  return Boolean(reward?.id && config.reward.rewardId === reward.id && !ttsRewardLive(config));
}

/**
 * What to set the bot-made reward's is_enabled to after a settings change, or
 * null when it doesn't need touching (no reward, a different one, no change).
 */
export function ttsRewardSwitch(before: TtsConfig, after: TtsConfig): boolean | null {
  const rewardId = after.reward.rewardId;
  if (!rewardId || rewardId !== before.reward.rewardId) return null;
  const live = ttsRewardLive(after);
  return live === ttsRewardLive(before) ? null : live;
}

/**
 * How a channel point redemption update went: done, refused for good
 * (manual reward, already handled) or worth trying again (no answer, rate
 * limited, Twitch error, token trouble).
 */
export function ttsRedemptionOutcome(status: number): 'done' | 'final' | 'retry' {
  if (status >= 200 && status < 300) return 'done';
  if (status === 0 || status === 401 || status === 429 || status >= 500) return 'retry';
  return 'final';
}

/** Wait before retry number `tries` of a redemption update: 10 s doubling, at most 5 min. */
export function ttsRedemptionRetryMs(tries: number): number {
  return Math.min(300_000, 10_000 * 2 ** Math.max(0, tries - 1));
}

/** How long the engine gets for a text: longer texts take longer on a small CPU. */
export function ttsEngineTimeoutMs(chars: number): number {
  return Math.min(ENGINE_TIMEOUT_MAX_MS, ENGINE_TIMEOUT_MS + 60 * Math.max(0, chars));
}

export const ttsCooldownKey = (userId: string) => `tts:${userId}`;

/**
 * Per-viewer cooldown, reserved straight away so two quick messages can't
 * both get through. Returns seconds left (refused) or a function that gives
 * the reservation back when the message is refused later on.
 */
export function reserveTtsCooldown(
  cooldowns: Map<string, number>,
  userId: string,
  seconds: number,
  now: number,
  force = false,
): { wait: number } | { release: () => void } {
  if (seconds <= 0 || !userId) return { release: () => undefined };
  const key = ttsCooldownKey(userId);
  const previous = cooldowns.get(key);
  if (!force && (previous ?? 0) > now) return { wait: Math.ceil(((previous ?? 0) - now) / 1000) };
  const until = Math.max(previous ?? 0, now + seconds * 1000);
  cooldowns.set(key, until);
  return {
    release: () => {
      if (cooldowns.get(key) !== until) return;
      if (previous === undefined) cooldowns.delete(key);
      else cooldowns.set(key, previous);
    },
  };
}

/** Body for creating or updating the TTS channel point reward. */
export function ttsRewardBody(config: TtsConfig): Record<string, unknown> {
  const cooldown = config.reward.cooldown;
  return {
    title: config.reward.title,
    cost: config.reward.cost,
    prompt: REWARD_PROMPT,
    is_user_input_required: true,
    is_global_cooldown_enabled: cooldown > 0,
    ...(cooldown > 0 ? { global_cooldown_seconds: cooldown } : {}),
    should_redemptions_skip_request_queue: false,
    is_enabled: ttsRewardLive(config),
  };
}

/** A readable reason for a failed reward create/update. */
export function ttsRewardProblem(status: number, message: string | undefined): string {
  const text = message ?? '';
  if (status === 403) {
    return /affiliate|partner/i.test(text)
      ? 'Channel points need Twitch Affiliate or Partner.'
      : 'Reconnect the broadcaster on the Overview page to let the bot manage rewards.';
  }
  if (status === 401) return 'Reconnect the broadcaster on the Overview page.';
  if (/duplicate/i.test(text))
    return 'The channel already has a reward with that title. Pick another title.';
  if (status === 0) return 'Twitch didn’t answer, try again.';
  return `Twitch refused the reward${text ? `: ${text}` : '.'}`;
}

/** Clip length when the WAV header can't tell (22050 Hz mono 16-bit). */
export function estimateWavMs(bytes: number): number {
  return Math.round((Math.max(0, bytes - 44) / (22_050 * 2)) * 1000);
}

/** Voice ids the Piper container has; anything else (Polly voices too) becomes the fallback. */
export function ttsVoice(voice: string): TwitchTtsVoice {
  return ttsPiperVoice(voice);
}

/**
 * Polly for a Polly voice when an AWS key is set (with the monthly limit to
 * check against), else Piper: the voice itself, or TTS_FALLBACK_VOICE with the
 * reason for a Polly voice without a key.
 */
export function ttsVoicePlan(
  voice: string,
  creds: { monthlyCharLimit: number } | null,
): TtsVoicePlan {
  const info = ttsVoiceInfo(voice);
  if (info?.provider !== 'polly' || !info.pollyId)
    return { provider: 'piper', voice: ttsPiperVoice(voice) };
  if (!creds || creds.monthlyCharLimit <= 0)
    return { provider: 'piper', voice: TTS_FALLBACK_VOICE, fallback: TTS_POLLY_NO_KEY };
  return {
    provider: 'polly',
    voice: info.id,
    pollyId: info.pollyId,
    limit: creds.monthlyCharLimit,
  };
}

/**
 * Reserves `chars` of this month's Polly characters before a call: INCRBY the
 * month's key (EXPIRE on its first increment). Over `limit` → given straight
 * back and null (use Piper). Release the reservation when AWS refuses the
 * call (see `pollyErrorUnbilled`).
 * Throws when Redis does (no counter, no Polly).
 */
export async function reservePollyChars(
  store: TtsUsageStore,
  chars: number,
  limit: number,
  date: Date = new Date(),
  guild?: PollyGuildShare,
): Promise<PollyReservation | null> {
  return (await reservePollyShare(store, chars, limit, date, guild)).reservation;
}

/** One channel's share of the month's Polly characters (see pollyGuildMonthlyCharLimit). */
export interface PollyGuildShare {
  guildId: string;
  limit: number;
}

/**
 * One server's share of the month's Polly characters, counted next to the
 * instance-wide counter. The dashboard's voice previews count under it too
 * (apps/web/lib/twitch-tts.ts makes the same key).
 */
export function ttsPollyGuildUsageKey(guildId: string, date: Date = new Date()): string {
  return `${ttsPollyUsageKey(date)}:guild:${guildId}`;
}

/**
 * How much of the month's Polly characters one channel may use
 * (AWS_POLLY_GUILD_MONTHLY_CHAR_LIMIT), so one busy channel can't use up
 * every other channel's Polly voices. Unset means the whole monthly limit, as
 * before; never more than that. The dashboard reads the same variable.
 */
export function pollyGuildMonthlyCharLimit(
  monthlyLimit: number,
  source: Readonly<Record<string, string | undefined>> = process.env,
): number {
  const raw = source.AWS_POLLY_GUILD_MONTHLY_CHAR_LIMIT?.trim().replace(/[_,]/g, '');
  if (!raw || !/^\d+$/.test(raw)) return monthlyLimit;
  return Math.min(Number(raw), monthlyLimit);
}

/**
 * `reservePollyChars`, also saying which limit refused: the instance's month
 * or the channel's share of it. Reserves on both or neither.
 */
export async function reservePollyShare(
  store: TtsUsageStore,
  chars: number,
  limit: number,
  date: Date = new Date(),
  guild?: PollyGuildShare,
): Promise<{ reservation: PollyReservation | null; refused?: 'month' | 'guild' }> {
  const count = Math.max(0, Math.trunc(chars));
  const keys = [
    { key: ttsPollyUsageKey(date), limit, refused: 'month' as const },
    ...(guild?.guildId
      ? [
          {
            key: ttsPollyGuildUsageKey(guild.guildId, date),
            limit: guild.limit,
            refused: 'guild' as const,
          },
        ]
      : []),
  ];
  const held: string[] = [];
  const giveBack = () =>
    Promise.all(held.splice(0).map((key) => store.decrby(key, count).catch(() => undefined)));
  try {
    for (const entry of keys) {
      const total = await store.incrby(entry.key, count);
      held.push(entry.key);
      if (total === count) {
        await store.expire(entry.key, TTS_POLLY_USAGE_TTL_SECONDS).catch(() => undefined);
      }
      if (total > entry.limit) {
        await giveBack();
        return { reservation: null, refused: entry.refused };
      }
    }
  } catch (err) {
    await giveBack();
    throw err;
  }
  let released = false;
  const release = async () => {
    if (released) return;
    released = true;
    await giveBack();
  };
  return { reservation: { chars: count, release } };
}

/** Whether the AWS key is due another check (none yet, or the last is 10 minutes old). */
export function ttsPollyCheckDue(last: { checkedAt: number } | null, now: number): boolean {
  if (!last) return true;
  return now - last.checkedAt >= TTS_POLLY_CHECK_EVERY_MS || now < last.checkedAt;
}

/** The dashboard's reason Polly isn't configured. */
export function ttsPollyOffReason(limit: number): string {
  return limit <= 0
    ? 'Turned off (AWS_POLLY_MONTHLY_CHAR_LIMIT is 0 or not a whole number)'
    : TTS_POLLY_NO_KEY;
}

/** What a failed Polly call is logged and shown as: plain words and the AWS error type. */
export function pollyFallbackFor(err: unknown): PollyFallback {
  const reason = describePollyError(err);
  return err instanceof PollyError
    ? { reason, code: err.code, ...(err.status ? { status: err.status } : {}) }
    : { reason };
}

/** At most `max` holders at once; the rest wait their turn, in order. */
export class TtsSlots {
  private running = 0;
  private readonly queue: (() => void)[] = [];

  constructor(private readonly max: number) {}

  get active(): number {
    return this.running;
  }

  get waiting(): number {
    return this.queue.length;
  }

  /** Waits for a slot; the returned function frees it (only the first call counts). */
  async acquire(): Promise<() => void> {
    if (this.running < this.max) this.running++;
    else await new Promise<void>((resolve) => this.queue.push(resolve));
    let held = true;
    return () => {
      if (!held) return;
      held = false;
      // Hand the slot straight to the next in line, so `running` stays put.
      const next = this.queue.shift();
      if (next) next();
      else this.running--;
    };
  }
}

const SOURCE_LABEL: Record<TtsSource, string> = {
  command: '!tts',
  reward: 'Reward',
  bits: 'Cheer',
  resub: 'Resub',
  test: 'Dashboard test',
  web: 'Website',
};

function quote(text: string): string {
  return `“${text.length > 200 ? `${text.slice(0, 200)}…` : text}”`;
}

// ── Service ─────────────────────────────────────────────────────────────────

export class TwitchTts {
  private readonly url = env.TTS_URL?.replace(/\/+$/, '') ?? null;
  /** Synthesis runs one at a time; this is the tail of that line. */
  private engineTail: Promise<unknown> = Promise.resolve();
  private engineWaiting = 0;
  /** Synthesis requests waiting per guild (ENGINE_GUILD_MAX_WAITING). */
  private readonly engineWaitingByGuild = new Map<string, number>();
  /** Aborted on shutdown, so waiting and running syntheses refund at once. */
  private readonly abort = new AbortController();
  /** Amazon Polly calls running (TTS_POLLY_MAX_IN_FLIGHT). */
  private readonly pollySlots = new TtsSlots(TTS_POLLY_MAX_IN_FLIGHT);
  /** Whether the AWS key last worked (a DescribeVoices check or a real call). */
  private pollyHealth: { ok: boolean; error?: string; checkedAt: number } | null = null;
  private pollyWarnedAt = 0;
  private pollyWarnSuppressed = 0;
  private settling: Promise<void> | null = null;
  private checkingEngine: Promise<void> | null = null;
  private lastEngineCheck = 0;
  private lastPrune = 0;
  private ticks = 0;
  private stopping = false;
  /** Enqueues and commands still running (shutdown waits for them). */
  private readonly inFlight = new Set<Promise<unknown>>();
  /** Messages per guild being made but not yet in the queue (they count towards maxQueue). */
  private readonly making = new Map<string, number>();
  /** "guild:user" with a message being made (the one-message-per-viewer rule). */
  private readonly makingFor = new Set<string>();
  /** Rows whose redemption update failed for a passing reason: tries so far, next try. */
  private readonly redemptionRetry = new Map<string, { tries: number; next: number }>();
  /** "guild:status" redemption failures already logged. */
  private readonly redemptionWarned = new Set<string>();

  constructor(private readonly rt: ChatRuntime) {}

  private get logger() {
    return this.rt.ctx.logger;
  }

  private get redis() {
    return this.rt.ctx.redis;
  }

  get isStopping(): boolean {
    return this.stopping;
  }

  /** Run TTS work so shutdown can wait for it (refunds included). */
  guard<T>(work: () => Promise<T>): Promise<T> {
    const running = work();
    this.inFlight.add(running);
    void running.finally(() => this.inFlight.delete(running)).catch(() => undefined);
    return running;
  }

  // ── Engine ────────────────────────────────────────────────────────────────

  /**
   * Speech for the text (`guildId` caps one channel's share of the waiting
   * line). Piper voices run one at a time; Polly voices run up to
   * TTS_POLLY_MAX_IN_FLIGHT at once and fall back to Piper's
   * TTS_FALLBACK_VOICE whenever Polly can't be used, so a message is never
   * lost just because AWS failed.
   */
  async synthesize(text: string, voice: string, speed: number, guildId = ''): Promise<TtsSpeech> {
    const plan = ttsVoicePlan(voice, pollyCredentials());
    if (plan.provider === 'piper' && !this.url)
      throw new TtsUnavailable('Text to speech isn’t set up on this bot (no TTS_URL).');
    if (this.stopping) throw new TtsUnavailable(RESTARTING);
    const release = this.holdEngine(guildId);
    try {
      let piperVoice = plan.voice;
      let fallback: PollyFallback | undefined;
      if (plan.provider === 'polly') {
        const result = await this.callPolly(text, plan, speed, guildId);
        if (Buffer.isBuffer(result)) return { audio: result, voice: plan.voice };
        fallback = result;
        piperVoice = TTS_FALLBACK_VOICE;
      } else if (plan.fallback) {
        fallback = { reason: plan.fallback };
      }
      if (fallback) this.warnPolly(voice, fallback);
      if (!this.url) throw new TtsUnavailable();
      const audio = await this.queueEngine(text, piperVoice, speed);
      return { audio, voice: piperVoice, ...(fallback ? { fallback: fallback.reason } : {}) };
    } finally {
      release();
    }
  }

  /**
   * A place in the engine's waiting line (TtsBusy when it, or this channel's
   * share of it, is full). Call the returned function once done.
   */
  private holdEngine(guildId: string): () => void {
    const forGuild = this.engineWaitingByGuild.get(guildId) ?? 0;
    if (this.engineWaiting > ENGINE_MAX_WAITING || forGuild >= ENGINE_GUILD_MAX_WAITING)
      throw new TtsBusy();
    this.engineWaiting++;
    this.engineWaitingByGuild.set(guildId, forGuild + 1);
    return () => {
      this.engineWaiting--;
      const left = (this.engineWaitingByGuild.get(guildId) ?? 1) - 1;
      if (left > 0) this.engineWaitingByGuild.set(guildId, left);
      else this.engineWaitingByGuild.delete(guildId);
    };
  }

  /**
   * A message read aloud. Usually that's the settings' voice reading
   * "<name> says: <text>". A message in a language that voice can't read
   * (`language`, from ttsTextLanguage; with an AWS key set) is read by an
   * Amazon Polly voice for that language instead, after the settings' voice
   * says "<name> says:". The name goes first, so nothing is spent on Polly
   * for a message the engine then turns away. When the language voice can't
   * be used (over the monthly limit, AWS failing) the settings' voice reads
   * it all, as it would without the feature; the name is never left off.
   */
  async speakMessage(message: {
    name: string;
    /** Read when the name cleans to nothing (the login). */
    login: string;
    text: string;
    voice: string;
    speed: number;
    announceName: boolean;
    language: TwitchTtsLanguage | null;
    guildId: string;
  }): Promise<TtsSpeech> {
    const { name, login, text, voice, speed, announceName, language, guildId } = message;
    const whole = () =>
      this.synthesize(ttsSpokenText(name, text, announceName, login), voice, speed, guildId);
    const creds = language ? pollyCredentials() : null;
    if (!language || !creds || creds.monthlyCharLimit <= 0) return whole();
    if (this.stopping) throw new TtsUnavailable(RESTARTING);

    const intro = announceName
      ? await this.synthesize(ttsSpokenText(name, '', true, login).trimEnd(), voice, speed, guildId)
      : null;
    const languageVoice = ttsLanguageVoice(language, voice);
    const release = this.holdEngine(guildId);
    let read: Buffer | PollyFallback;
    try {
      read = await this.callPolly(
        text,
        {
          provider: 'polly',
          voice: ttsVoiceInfo(voice)?.id ?? TTS_FALLBACK_VOICE,
          pollyId: languageVoice,
          limit: creds.monthlyCharLimit,
        },
        speed,
        guildId,
      );
    } finally {
      release();
    }
    if (!Buffer.isBuffer(read)) {
      this.warnPolly(languageVoice, read);
      const speech = await whole();
      return { ...speech, fallback: speech.fallback ?? read.reason };
    }
    const extra = { language, languageVoice };
    if (!intro)
      return { audio: read, voice: ttsVoiceInfo(voice)?.id ?? TTS_FALLBACK_VOICE, ...extra };
    const audio = joinWavs([intro.audio, read]);
    if (audio) return { ...intro, audio, ...extra };
    this.logger.warn({ voice: intro.voice }, 'Twitch TTS: couldn’t join the name to the message');
    return whole();
  }

  /** Piper, one request at a time. */
  private queueEngine(text: string, voice: string, speed: number): Promise<Buffer> {
    const run = this.engineTail.then(() => {
      // Shutting down: don't start on it, so the refund happens while the DB is still there.
      if (this.stopping) throw new TtsUnavailable(RESTARTING);
      return this.callEngine(text, voice, speed);
    });
    this.engineTail = run.catch(() => undefined);
    return run;
  }

  /**
   * Amazon Polly within the monthly character limit: the WAV, or why it
   * couldn't be used (the caller falls back to Piper). Throws only when
   * shutting down.
   */
  private async callPolly(
    text: string,
    plan: Extract<TtsVoicePlan, { provider: 'polly' }>,
    speed: number,
    guildId: string,
  ): Promise<Buffer | PollyFallback> {
    const free = await this.pollySlots.acquire();
    try {
      if (this.stopping) throw new TtsUnavailable(RESTARTING);
      let reserved: Awaited<ReturnType<typeof reservePollyShare>>;
      try {
        reserved = await reservePollyShare(
          this.redis,
          pollyUsageChars(text),
          plan.limit,
          new Date(),
          guildId ? { guildId, limit: pollyGuildMonthlyCharLimit(plan.limit) } : undefined,
        );
      } catch {
        return { reason: TTS_POLLY_NO_COUNTER };
      }
      const { reservation } = reserved;
      if (!reservation) {
        return {
          reason: reserved.refused === 'guild' ? TTS_POLLY_GUILD_OVER_LIMIT : TTS_POLLY_OVER_LIMIT,
        };
      }
      try {
        const audio = await pollySynthesize({
          text,
          voiceId: plan.pollyId,
          speed,
          signal: AbortSignal.any([
            this.abort.signal,
            AbortSignal.timeout(ttsEngineTimeoutMs(text.length)),
          ]),
        });
        this.pollyHealth = { ok: true, checkedAt: Date.now() };
        return audio;
      } catch (err) {
        // Only a call AWS refused (or never got) is surely free; keep the rest counted.
        if (pollyErrorUnbilled(err)) await reservation.release();
        if (this.stopping) throw new TtsUnavailable(RESTARTING);
        const fallback = pollyFallbackFor(err);
        // A refused key shows on the dashboard straight away; passing trouble doesn't.
        if (err instanceof PollyError && fallback.reason.startsWith('AWS rejected'))
          this.pollyHealth = { ok: false, error: fallback.reason, checkedAt: Date.now() };
        return fallback;
      }
    } finally {
      free();
    }
  }

  /** Logs a Polly fallback at most once a minute: plain reason and AWS error type only. */
  private warnPolly(voice: string, fallback: PollyFallback): void {
    const now = Date.now();
    if (now - this.pollyWarnedAt < POLLY_WARN_EVERY_MS) {
      this.pollyWarnSuppressed++;
      return;
    }
    const suppressed = this.pollyWarnSuppressed;
    this.pollyWarnedAt = now;
    this.pollyWarnSuppressed = 0;
    this.logger.warn(
      {
        voice,
        reason: fallback.reason,
        ...(fallback.code ? { code: fallback.code } : {}),
        ...(fallback.status ? { status: fallback.status } : {}),
        ...(suppressed > 0 ? { suppressed } : {}),
      },
      'Twitch TTS: Amazon Polly unavailable, used the built-in voice',
    );
  }

  private async callEngine(text: string, voice: string, speed: number): Promise<Buffer> {
    let res: Response;
    try {
      res = await fetch(`${this.url}/synthesize`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text,
          voice: ttsVoice(voice),
          length_scale: ttsLengthScale(speed),
        }),
        signal: AbortSignal.any([
          this.abort.signal,
          AbortSignal.timeout(ttsEngineTimeoutMs(text.length)),
        ]),
      });
    } catch (err) {
      if (this.stopping) throw new TtsUnavailable(RESTARTING);
      this.logger.warn({ err }, 'Twitch TTS engine unreachable');
      throw new TtsUnavailable();
    }
    if (!res.ok) {
      await res.arrayBuffer().catch(() => undefined);
      throw new Error(`Voice engine answered HTTP ${res.status}`);
    }
    // Piper sends no proper Content-Type: any 2xx body is the WAV.
    const audio = Buffer.from(await res.arrayBuffer());
    if (audio.length < 44 || audio.toString('ascii', 0, 4) !== 'RIFF')
      throw new Error('Voice engine sent something that isn’t a WAV');
    return audio;
  }

  /**
   * GET /voices (Piper) and the Polly status → TTS_ENGINE_KEY, for the
   * dashboard's status line. The AWS key itself is checked at most every
   * TTS_POLLY_CHECK_EVERY_MS.
   */
  async checkEngine(): Promise<void> {
    if (this.checkingEngine) return this.checkingEngine;
    this.lastEngineCheck = Date.now();
    this.checkingEngine = (async () => {
      const [piper, polly] = await Promise.all([this.checkPiper(), this.checkPolly()]);
      const status: TtsEngineStatus = { ...piper, polly };
      await this.redis
        .set(TTS_ENGINE_KEY, JSON.stringify(status), 'EX', 180)
        .catch(() => undefined);
    })().finally(() => {
      this.checkingEngine = null;
    });
    return this.checkingEngine;
  }

  private async checkPiper(): Promise<Omit<TtsEngineStatus, 'polly'>> {
    if (!this.url)
      return { ok: false, voices: [], checkedAt: Date.now(), error: 'TTS_URL is not set.' };
    try {
      const res = await fetch(`${this.url}/voices`, {
        signal: AbortSignal.timeout(HEALTH_TIMEOUT_MS),
      });
      if (!res.ok)
        return { ok: false, voices: [], checkedAt: Date.now(), error: `HTTP ${res.status}` };
      const body = (await res.json().catch(() => null)) as unknown;
      const voices =
        body && typeof body === 'object' && !Array.isArray(body)
          ? Object.keys(body)
          : Array.isArray(body)
            ? body.filter((v): v is string => typeof v === 'string')
            : [];
      return { ok: true, voices, checkedAt: Date.now() };
    } catch (err) {
      return {
        ok: false,
        voices: [],
        checkedAt: Date.now(),
        error: err instanceof Error && err.name === 'TimeoutError' ? 'Timed out' : 'Not reachable',
      };
    }
  }

  private async checkPolly(): Promise<NonNullable<TtsEngineStatus['polly']>> {
    const creds = pollyCredentials();
    const limit = creds?.monthlyCharLimit ?? pollyMonthlyCharLimit();
    const monthChars = await this.redis
      .get(ttsPollyUsageKey())
      .then((raw) => Math.max(0, Number(raw) || 0))
      .catch(() => 0);
    if (!creds) {
      return {
        configured: false,
        ok: false,
        monthChars,
        limit: Math.max(0, limit),
        error: ttsPollyOffReason(limit),
        checkedAt: Date.now(),
      };
    }
    if (ttsPollyCheckDue(this.pollyHealth, Date.now())) {
      try {
        await pollyDescribeVoices({
          signal: AbortSignal.any([this.abort.signal, AbortSignal.timeout(HEALTH_TIMEOUT_MS)]),
        });
        this.pollyHealth = { ok: true, checkedAt: Date.now() };
      } catch (err) {
        this.pollyHealth = { ok: false, error: describePollyError(err), checkedAt: Date.now() };
      }
    }
    const health = this.pollyHealth ?? { ok: false, checkedAt: Date.now() };
    return {
      configured: true,
      ok: health.ok,
      monthChars,
      limit,
      ...(health.error ? { error: health.error } : {}),
      checkedAt: health.checkedAt,
    };
  }

  // ── Queue ─────────────────────────────────────────────────────────────────

  /**
   * Clean, check, synthesize and queue a message. Whatever was paid (points
   * in `cost`, or the redemption) is handed back on every refusal.
   */
  enqueue(state: ChannelState, input: TtsEnqueueInput): Promise<TtsEnqueueResult> {
    return this.guard(() => this.runEnqueue(state, input));
  }

  private async runEnqueue(
    initial: ChannelState,
    input: TtsEnqueueInput,
  ): Promise<TtsEnqueueResult> {
    let state = initial;
    let config = state.config.tts;
    let release: () => void = () => undefined;
    // What this request holds in `makingFor` / `making`, given back when it ends.
    let trackedUser: string | null = null;
    let trackedGuild: string | null = null;
    const reject = async (reason: string, log = true): Promise<TtsEnqueueResult> => {
      release();
      const refunded = await this.refund(state, input, reason);
      if (log) {
        await this.writeLog(state, {
          action: 'rejected',
          detail: `${SOURCE_LABEL[input.source]}: ${reason} ${quote(input.text)}`,
          user: input.user,
          data: { source: input.source, reason, cost: input.cost ?? 0, refunded },
        });
      }
      return { ok: false, reason, refunded };
    };

    try {
      if (this.stopping) return await reject(RESTARTING, false);
      if (!config.enabled) return await reject('Text to speech is off.', false);
      if (config.liveOnly && !state.live && !input.bypassLive)
        return await reject('Text to speech only works while the stream is live.', false);
      const test = input.source === 'test';
      const login = input.user.login.toLowerCase();
      if (!test && (config.blockedUsers.includes(login) || this.rt.points.ignored(state, login)))
        return await reject('Text to speech isn’t available to this account.', false);

      // Cheers and resubs are paid for and can't be refunded: they start the
      // cooldown but are never refused by it.
      const paid = input.source === 'bits' || input.source === 'resub';
      if (!test && !input.exempt) {
        const cooldown = reserveTtsCooldown(
          state.cooldowns,
          input.user.id,
          config.userCooldown,
          Date.now(),
          paid,
        );
        if ('wait' in cooldown)
          return await reject(`Text to speech is on cooldown for ${cooldown.wait}s.`, false);
        release = cooldown.release;
      }
      // One message per viewer, counting one still being made (rows only exist after synthesis).
      const guildId = state.guildId;
      if (!test && !paid && input.user.id) {
        const userKey = `${guildId}:${input.user.id}`;
        if (this.makingFor.has(userKey))
          return await reject('You already have a message waiting to be read.', false);
        this.makingFor.add(userKey);
        trackedUser = userKey;
        if ((await countActive(guildId, input.user.id)) > 0)
          return await reject('You already have a message waiting to be read.', false);
      }
      // Messages still being made count too, so a burst can't all pass this check.
      const active = await countActive(guildId);
      if (active + (this.making.get(guildId) ?? 0) >= config.maxQueue)
        return await reject('The text to speech queue is full, try again soon.');
      this.making.set(guildId, (this.making.get(guildId) ?? 0) + 1);
      trackedGuild = guildId;

      const lookalikes = { ...TWITCH_DEFAULT_LOOKALIKES, ...(state.blocked.lookalikes ?? {}) };
      const cleaned = cleanTtsText(input.text, {
        maxChars: config.maxChars,
        blockedWords: config.blockedWords,
        lookalikes,
      });
      if (!cleaned.ok) return await reject(cleaned.reason);
      if (findBlockedTerm(state.blocked, cleaned.text))
        return await reject('That message has a blocked word.');
      // A message in Chinese, Japanese, … is read by a voice for that language,
      // cut to about as long to say as the same number of English characters.
      // Only with an AWS key: without one the settings' voice reads it all, uncut.
      const language =
        config.otherLanguages && (pollyCredentials()?.monthlyCharLimit ?? 0) > 0
          ? ttsTextLanguage(cleaned.text)
          : null;
      const text = language
        ? ttsLanguageText(cleaned.text, language, config.maxChars)
        : cleaned.text;

      // The name is read out and captioned too: a blocked one becomes "Someone".
      const shownName = input.user.name || input.user.login;
      const speaker = cleanTtsName(input.user.name) || cleanTtsName(input.user.login);
      const nameBlocked = [speaker, shownName].some(
        (name) =>
          name !== '' &&
          (hasBlockedWord(name, config.blockedWords, lookalikes) ||
            findBlockedTerm(state.blocked, name) !== null),
      );
      const userName = nameBlocked ? HIDDEN_NAME : shownName;

      // A website message reads in the voice the viewer picked, while it's still allowed.
      const voice =
        input.voice && (ttsWebVoices(config) as string[]).includes(input.voice) ? input.voice : config.voice;

      let speech: TtsSpeech;
      try {
        speech = await this.speakMessage({
          name: nameBlocked ? HIDDEN_NAME : input.user.name,
          login: nameBlocked ? '' : input.user.login,
          text,
          voice,
          speed: config.speed,
          announceName: config.announceName,
          language,
          guildId: state.guildId,
        });
      } catch (err) {
        if (err instanceof TtsUnavailable || err instanceof TtsBusy)
          return await reject(err.message);
        if (this.stopping) return await reject(RESTARTING);
        this.logger.warn({ err, channel: state.login }, 'Twitch TTS synthesis failed');
        return await reject('The voice engine couldn’t read that.');
      }
      const { audio } = speech;

      // Settings may have changed while the voice was being made.
      state = this.rt.channelState(state.broadcasterId) ?? state;
      config = state.config.tts;
      if (!config.enabled) return await reject('Text to speech is off.', false);
      const durationMs = wavDurationMs(audio) ?? estimateWavMs(audio.length);
      if (durationMs <= 0) return await reject('The voice engine couldn’t read that.');
      if (durationMs > config.maxSeconds * 1000) return await reject('Too long to read out.');
      if ((await countActive(state.guildId)) >= config.maxQueue)
        return await reject('The text to speech queue is full, try again soon.');

      // Audio first, so the overlay never leases a row without it.
      const id = randomUUID();
      await this.redis.set(ttsAudioKey(id), audio, 'EX', AUDIO_TTL_SECONDS);
      const status = config.requireApproval ? 'pending' : 'queued';
      let row: { id: string; createdAt: Date };
      try {
        row = await createTtsMessage({
          id,
          guildId: state.guildId,
          source: input.source,
          status,
          userId: input.user.id,
          userLogin: login,
          userName,
          text,
          voice: speech.voice,
          durationMs,
          cost: Math.max(0, input.cost ?? 0),
          redemptionId: input.redemption?.id ?? null,
          rewardId: input.redemption?.rewardId ?? null,
        }, input.web?.requestId);
      } catch (err) {
        await this.redis.del(ttsAudioKey(id)).catch(() => undefined);
        // Refunded (or queued by another bot) while it was being made: nothing to give back here.
        if (err instanceof TtsWebRequestGone) return await reject('Already handled.', false);
        throw err;
      }

      // From here on the row owns the refund (settlement), so nothing below may throw.
      const position = await queuePosition(state.guildId, row.createdAt).catch(() => 1);
      await this.writeLog(state, {
        action: status === 'pending' ? 'pending' : 'queued',
        detail: `${SOURCE_LABEL[input.source]}: ${quote(text)}`,
        user: input.user,
        data: {
          id,
          source: input.source,
          cost: input.cost ?? 0,
          durationMs,
          voice: speech.voice,
          ...(speech.fallback ? { fallback: speech.fallback } : {}),
          ...(speech.language
            ? { language: speech.language, languageVoice: speech.languageVoice }
            : {}),
        },
      });
      return { ok: true, id, position: Math.max(1, position), status };
    } catch (err) {
      this.logger.warn({ err, channel: state.login }, 'Twitch TTS enqueue failed');
      return reject('Something went wrong, try again.', false);
    } finally {
      if (trackedUser) this.makingFor.delete(trackedUser);
      if (trackedGuild) {
        const left = (this.making.get(trackedGuild) ?? 1) - 1;
        if (left > 0) this.making.set(trackedGuild, left);
        else this.making.delete(trackedGuild);
      }
    }
  }

  /** Hand back what a refused message cost. True when something went back. */
  private async refund(state: ChannelState, input: TtsEnqueueInput, reason: string): Promise<boolean> {
    let refunded = false;
    const cost = Math.max(0, input.cost ?? 0);
    if (input.web) {
      // Through the request row: once, whoever gets there first (the outbox's stale sweep too).
      try {
        const back = await refundTtsWebRequest({
          id: input.web.requestId,
          reason: 'refused',
          detail: reason,
          pointsMax: TWITCH_POINTS_MAX,
        });
        return back !== null && back.refunded > 0;
      } catch (err) {
        // The request stays unchecked: the outbox tries it again, or refunds it as not processed.
        this.logger.warn({ err, channel: state.login }, 'Twitch TTS website refund failed');
        return false;
      }
    }
    if (cost > 0) {
      try {
        await grantPoints(state.guildId, input.user, cost);
        refunded = true;
      } catch (err) {
        this.logger.warn({ err, channel: state.login }, 'Twitch TTS points refund failed');
      }
    }
    if (input.redemption) {
      refunded = (await this.cancelNow(state, input.redemption)) || refunded;
    }
    return refunded;
  }

  /**
   * Cancel (refund) a redemption that has no row to retry from later: a few
   * quick tries when Twitch fails for a passing reason. True when it worked.
   */
  private async cancelNow(
    state: ChannelState,
    redemption: { id: string; rewardId: string },
  ): Promise<boolean> {
    for (let tries = 1; ; tries++) {
      const outcome = await this.updateRedemption(state, redemption, 'CANCELED');
      if (outcome !== 'retry' || tries >= REDEMPTION_TRIES_NOW || this.stopping)
        return outcome === 'done';
      await new Promise((resolve) => setTimeout(resolve, 1000 * tries));
    }
  }

  /**
   * Cancel a redemption of the bot-made reward that came in while TTS or the
   * reward trigger was off, so the viewer gets the points back.
   */
  cancelRedemption(
    state: ChannelState,
    redemption: { id: string; rewardId: string },
  ): Promise<boolean> {
    return this.guard(() => this.cancelNow(state, redemption));
  }

  /**
   * Fulfil or cancel (refund) a channel point redemption. Only rewards the
   * bot created can be updated: 403/404 (manual reward, already handled)
   * are expected and logged once per channel. 'retry' when it may work later.
   */
  private async updateRedemption(
    state: ChannelState,
    redemption: { id: string; rewardId: string },
    status: 'FULFILLED' | 'CANCELED',
  ): Promise<'done' | 'final' | 'retry'> {
    try {
      const helix = await this.rt.broadcasterHelix(state);
      if (!helix) return 'retry';
      const res = await helix.request('PATCH', '/channel_points/custom_rewards/redemptions', {
        query: {
          broadcaster_id: state.broadcasterId,
          reward_id: redemption.rewardId,
          id: redemption.id,
        },
        body: { status },
      });
      const outcome = ttsRedemptionOutcome(res.status);
      if (outcome !== 'final') return outcome;
      const key = `${state.guildId}:${res.status}`;
      if (!this.redemptionWarned.has(key)) {
        if (this.redemptionWarned.size > 1000) this.redemptionWarned.clear();
        this.redemptionWarned.add(key);
        this.logger.info(
          { channel: state.login, status: res.status, message: res.message },
          'Twitch TTS redemption update refused (manual reward or already handled)',
        );
      }
      return 'final';
    } catch (err) {
      this.logger.warn({ err, channel: state.login }, 'Twitch TTS redemption update failed');
      return 'retry';
    }
  }

  /**
   * After a settings change, turn the bot-made reward off on Twitch when TTS
   * or its reward trigger was switched off (and back on again), so viewers
   * can't spend points on something that won't be read.
   */
  async followRewardSwitch(before: TtsConfig, state: ChannelState): Promise<void> {
    const enabled = ttsRewardSwitch(before, state.config.tts);
    const rewardId = state.config.tts.reward.rewardId;
    if (enabled === null || !rewardId) return;
    try {
      const helix = await this.rt.broadcasterHelix(state);
      if (!helix) return;
      const res = await helix.request('PATCH', '/channel_points/custom_rewards', {
        query: { broadcaster_id: state.broadcasterId, id: rewardId },
        body: { is_enabled: enabled },
      });
      if (res.status >= 200 && res.status < 300) {
        await this.writeLog(state, {
          action: 'reward',
          detail: `${enabled ? 'Enabled' : 'Disabled'} the “${state.config.tts.reward.title}” reward on Twitch`,
        });
        return;
      }
      this.logger.info(
        { channel: state.login, status: res.status, message: res.message },
        'Twitch TTS reward switch refused',
      );
    } catch (err) {
      this.logger.warn({ err, channel: state.login }, 'Twitch TTS reward switch failed');
    }
  }

  // ── Settlement loop ───────────────────────────────────────────────────────

  /** Every few seconds: expire, recover leases, settle, check the engine. */
  async tick(states: ChannelState[]): Promise<void> {
    if (this.settling || this.stopping) return;
    this.ticks++;
    this.settling = (async () => {
      const byGuild = new Map<string, ChannelState>();
      for (const state of states) byGuild.set(state.guildId, state);
      for (const state of byGuild.values()) {
        if (!state.config.tts.enabled && this.ticks % IDLE_TICK_EVERY !== 0) continue;
        try {
          await this.maintain(state);
        } catch (err) {
          this.logger.warn({ err, channel: state.login }, 'Twitch TTS upkeep failed');
        }
      }
      try {
        await this.settleRows(byGuild);
      } catch (err) {
        this.logger.warn({ err }, 'Twitch TTS settlement failed');
      }
      if (Date.now() - this.lastPrune >= PRUNE_EVERY_MS) {
        this.lastPrune = Date.now();
        await pruneTtsMessages(new Date(Date.now() - KEEP_MS)).catch((err: unknown) =>
          this.logger.warn({ err }, 'Twitch TTS prune failed'),
        );
        await pruneTtsWebRequests(new Date(Date.now() - KEEP_MS)).catch((err: unknown) =>
          this.logger.warn({ err }, 'Twitch TTS website prune failed'),
        );
      }
    })().finally(() => {
      this.settling = null;
    });
    await this.settling;
    if (states.length > 0 && Date.now() - this.lastEngineCheck >= HEALTH_EVERY_MS) {
      void this.checkEngine().catch(() => undefined);
    }
  }

  private async maintain(state: ChannelState): Promise<void> {
    const now = new Date();
    const cutoff = new Date(now.getTime() - state.config.tts.maxAgeMinutes * 60_000);
    await expireOld(state.guildId, cutoff);
    await recoverLeases(state.guildId, now, TTS_MAX_ATTEMPTS);
  }

  private async settleRows(byGuild: Map<string, ChannelState>): Promise<void> {
    const now = Date.now();
    const waiting = [...this.redemptionRetry].filter(([, r]) => r.next > now).map(([id]) => id);
    const rows = await unsettledRows([...byGuild.keys()], SETTLE_BATCH, waiting);
    for (const row of rows) {
      const plan = ttsSettlement(row);
      const state = byGuild.get(row.guildId);
      if (!plan || !state) continue;
      // Exactly one settler per row, and the refund commits with the claim,
      // so nothing is ever refunded twice or lost half way.
      try {
        const claimed = await claimSettlement(row.id, {
          guildId: row.guildId,
          viewer: {
            id: row.userId,
            login: row.userLogin,
            // A blocked name was stored as "Someone": don't make that the viewer's name.
            name: row.userName === HIDDEN_NAME ? row.userLogin : row.userName,
          },
          points: plan.refund,
        });
        if (!claimed) continue;
      } catch (err) {
        this.logger.warn({ err, channel: state.login }, 'Twitch TTS refund failed');
        continue;
      }
      if (plan.redemption && row.redemptionId && row.rewardId) {
        const outcome = await this.updateRedemption(
          state,
          { id: row.redemptionId, rewardId: row.rewardId },
          plan.redemption,
        );
        // Twitch or the token failed for now: give the claim back (only when
        // no points went out with it) and try again later.
        const tries = (this.redemptionRetry.get(row.id)?.tries ?? 0) + 1;
        if (outcome === 'retry' && plan.refund === 0 && tries < REDEMPTION_TRIES) {
          try {
            await unclaimSettlement(row.id);
            if (this.redemptionRetry.size > 1000) this.redemptionRetry.clear();
            this.redemptionRetry.set(row.id, { tries, next: now + ttsRedemptionRetryMs(tries) });
            continue;
          } catch (err) {
            this.logger.warn({ err, channel: state.login }, 'Twitch TTS settlement retry failed');
          }
        } else if (outcome === 'retry') {
          this.logger.warn(
            { channel: state.login, id: row.id, tries },
            'Twitch TTS redemption update gave up',
          );
        }
      }
      this.redemptionRetry.delete(row.id);
      await this.redis.del(ttsAudioKey(row.id)).catch(() => undefined);
    }
  }

  // ── Mod controls ──────────────────────────────────────────────────────────

  /** !tts skip | pause | resume | clear, and the dashboard's buttons. */
  async control(state: ChannelState, action: TtsControl, actor: string): Promise<TtsCommandResult> {
    let message: string;
    let detail: string;
    switch (action) {
      case 'skip': {
        const count = await skipPlaying(state.guildId);
        if (count === 0) return { ok: false, message: 'Nothing is being read right now.' };
        message = 'Skipped the current message.';
        detail = 'Skipped the current message';
        break;
      }
      case 'clear': {
        const count = await clearWaiting(state.guildId);
        message =
          count === 0
            ? 'Nothing is waiting.'
            : `Cleared ${count} waiting message${count === 1 ? '' : 's'}.`;
        detail = `Cleared ${count} waiting message${count === 1 ? '' : 's'}`;
        break;
      }
      case 'pause':
        await this.redis.set(ttsPausedKey(state.guildId), '1');
        message = 'Text to speech is paused.';
        detail = 'Paused';
        break;
      case 'resume':
        await this.redis.del(ttsPausedKey(state.guildId));
        message = 'Text to speech is playing again.';
        detail = 'Resumed';
        break;
    }
    await this.writeLog(state, { action, detail, actor });
    return { ok: true, message };
  }

  // ── Reward management ─────────────────────────────────────────────────────

  /**
   * Create the TTS channel point reward on Twitch (or update the one the bot
   * made before). Rewards made this way can be refunded automatically.
   */
  async syncReward(state: ChannelState, actor?: string): Promise<TtsCommandResult> {
    const helix = await this.rt.broadcasterHelix(state);
    if (!helix) {
      return {
        ok: false,
        message: 'Connect the broadcaster on the Overview page to let the bot manage rewards.',
      };
    }
    const account = await helix.account();
    if (!account?.scopes.includes(REDEMPTIONS_SCOPE)) {
      return {
        ok: false,
        message: 'Reconnect the broadcaster on the Overview page to let the bot manage rewards.',
      };
    }
    // The saved settings, not the channel state: the button is often clicked
    // right after saving, before the bot's sync has picked the change up.
    this.rt.ctx.config.invalidate(state.guildId, 'TWITCH_CHAT');
    const config = (await this.rt.ctx.config.getConfig(state.guildId, 'TWITCH_CHAT')).tts;
    const body = ttsRewardBody(config);
    const existing = config.reward.rewardId;
    if (existing) {
      const res = await helix.request<{ data: { id: string }[] }>(
        'PATCH',
        '/channel_points/custom_rewards',
        { query: { broadcaster_id: state.broadcasterId, id: existing }, body },
      );
      if (res.status >= 200 && res.status < 300) {
        await this.writeLog(state, {
          action: 'reward',
          detail: `Updated the “${config.reward.title}” reward`,
          actor,
        });
        return { ok: true, message: 'Updated the reward on Twitch.', rewardId: existing };
      }
      // Deleted on Twitch since: make a new one below.
      if (res.status !== 404)
        return { ok: false, message: ttsRewardProblem(res.status, res.message) };
    }
    const res = await helix.request<{ data: { id: string }[] }>(
      'POST',
      '/channel_points/custom_rewards',
      { query: { broadcaster_id: state.broadcasterId }, body },
    );
    const rewardId = res.data?.data[0]?.id;
    if (res.status < 200 || res.status >= 300 || !rewardId)
      return { ok: false, message: ttsRewardProblem(res.status, res.message) };
    await this.writeLog(state, {
      action: 'reward',
      detail: `Created the “${config.reward.title}” reward`,
      actor,
      data: { rewardId },
    });
    return { ok: true, message: 'Created the reward on Twitch.', rewardId };
  }

  // ── Logging & shutdown ────────────────────────────────────────────────────

  private async writeLog(
    state: ChannelState,
    entry: {
      action: string;
      detail: string;
      user?: ViewerRef;
      actor?: string;
      data?: Record<string, string | number | boolean>;
    },
  ): Promise<void> {
    await this.rt
      .log(state, {
        kind: 'tts',
        action: entry.action,
        detail: entry.detail,
        userLogin: entry.user?.login || null,
        userId: entry.user?.id || null,
        actor: entry.actor ?? 'bot',
        data: entry.data,
      })
      .catch(() => undefined);
  }

  /** Stop taking messages and let running work (and its refunds) finish. */
  async shutdown(timeoutMs = SHUTDOWN_TIMEOUT_MS): Promise<void> {
    this.stopping = true;
    // Syntheses waiting or running would outlast the timeout: refuse (and refund) them now.
    this.abort.abort();
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, timeoutMs);
    });
    await Promise.race([
      Promise.allSettled([...this.inFlight, this.settling ?? Promise.resolve()]),
      timeout,
    ]);
    if (timer) clearTimeout(timer);
  }
}
