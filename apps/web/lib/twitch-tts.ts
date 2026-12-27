import {
  TTS_POLLY_USAGE_TTL_SECONDS,
  TTS_POLLY_USD_PER_MILLION_CHARS,
  ttsVoiceInfo,
  type TtsEngineStatus,
  type TtsSource,
  type TtsStatus,
  type TwitchTtsVoice,
} from '@refx/shared';

/**
 * Text to speech helpers shared by the OBS overlay, its API and the dashboard
 * page. Pure (no database, Redis or Node imports), so client components can
 * use them too.
 */

/** How often an idle overlay asks for the next message. */
export const TTS_OVERLAY_POLL_MS = 2000;
/** How often a playing overlay checks it wasn't skipped (and keeps its lease). */
export const TTS_STATE_POLL_MS = 1500;
/** How often the dashboard queue refreshes itself. */
export const TTS_QUEUE_REFRESH_MS = 5000;
/** Waits between tries of a lost "done" call (so a played message isn't read twice). */
export const TTS_DONE_RETRY_MS = [500, 1000, 2000] as const;

export interface TtsOverlayOptions {
  /** Show the name and message on screen while it's read out. */
  caption: boolean;
  /** Caption font size in pixels. */
  size: number;
  color: string;
  position: 'top' | 'bottom';
  align: 'left' | 'center' | 'right';
}

type Search = Record<string, string | string[] | undefined>;

function one(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** A CSS colour from a link: rgb/rrggbb (with or without #) or a plain colour name. */
export function ttsOverlayColour(value: string | undefined, fallback: string): string {
  const v = value?.trim();
  if (!v) return fallback;
  if (/^[0-9a-f]{3}([0-9a-f]{3})?$/i.test(v)) return `#${v}`;
  if (/^#[0-9a-f]{3}([0-9a-f]{3})?$/i.test(v) || /^[a-z]{3,20}$/i.test(v)) return v;
  return fallback;
}

/**
 * The overlay link's style options:
 * ?caption=0 hides the caption, &size=12–96 (default 32), &color=ffffff,
 * &position=top|bottom (default bottom), &align=left|center|right (default center).
 */
export function parseTtsOverlayOptions(search: Search): TtsOverlayOptions {
  const caption = (one(search.caption) ?? '').trim().toLowerCase();
  const rawSize = Number(one(search.size));
  const size =
    Number.isFinite(rawSize) && rawSize > 0 ? Math.round(Math.min(Math.max(rawSize, 12), 96)) : 32;
  const position = one(search.position);
  const align = one(search.align);
  return {
    caption: !['0', 'false', 'off', 'no', 'hide'].includes(caption),
    size,
    color: ttsOverlayColour(one(search.color), '#ffffff'),
    position: position === 'top' ? 'top' : 'bottom',
    align: align === 'left' || align === 'right' ? align : 'center',
  };
}

/**
 * Message ids: the bot picks a UUID (so the audio can be stored before the
 * row exists); a Prisma cuid default also passes. Lower-case letters, digits
 * and hyphens only.
 */
export function isTtsMessageId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z0-9][a-z0-9-]{19,39}$/.test(value);
}

export type TtsOverlayRequest =
  | { action: 'next' }
  | { action: 'started'; id: string }
  | { action: 'state'; id: string }
  | { action: 'release'; id: string }
  | { action: 'done'; id: string; result: 'played' | 'error' };

/** The stream pet's command as it's saved: " !Say" is "say" (the schema does the same). */
export const cleanPetCommand = (typed: string): string =>
  typed.trim().toLowerCase().replace(/^!+/, '');

/** The overlay API's JSON body, or null when it isn't one of the known calls. */
export function parseTtsOverlayRequest(body: unknown): TtsOverlayRequest | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const { action, id, result } = body as Record<string, unknown>;
  if (action === 'next') return { action };
  if (!isTtsMessageId(id)) return null;
  if (action === 'started' || action === 'state' || action === 'release') return { action, id };
  if (action === 'done' && (result === 'played' || result === 'error')) {
    return { action, id, result };
  }
  return null;
}

/**
 * When the overlay cuts a clip off no matter what: a little after its length,
 * never past the channel's longest allowed clip.
 */
export function ttsHardStopMs(durationMs: number, maxSeconds: number): number {
  const cap = Math.max(1, Number.isFinite(maxSeconds) ? maxSeconds : 30) * 1000;
  const length = Number.isFinite(durationMs) && durationMs > 0 ? durationMs : cap;
  return Math.min(length + 2000, cap);
}

export const TTS_STATUS_LABELS: Record<TtsStatus, string> = {
  pending: 'Needs approval',
  queued: 'Queued',
  playing: 'Playing',
  played: 'Played',
  skipped: 'Skipped',
  rejected: 'Rejected',
  expired: 'Expired',
  failed: 'Failed',
};

export const TTS_SOURCE_LABELS: Record<TtsSource, string> = {
  command: '!tts',
  reward: 'Channel points',
  bits: 'Bits',
  resub: 'Resub',
  test: 'Test',
  web: 'Website',
};

export function ttsStatusLabel(status: string): string {
  return TTS_STATUS_LABELS[status as TtsStatus] ?? status;
}

export function ttsSourceLabel(source: string): string {
  return TTS_SOURCE_LABELS[source as TtsSource] ?? source;
}

/** "just now", "42s ago", "5m ago", "3h ago", "2d ago". */
export function ttsAgo(from: Date, now: Date): string {
  const seconds = Math.max(0, Math.floor((now.getTime() - from.getTime()) / 1000));
  if (seconds < 5) return 'just now';
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)}h ago`;
  return `${Math.floor(seconds / 86_400)}d ago`;
}

type PollyStatus = NonNullable<TtsEngineStatus['polly']>;

/** A count from the status: a whole number ≥ 0, else 0. */
const count = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;

/** The Amazon Polly part of the engine status, or undefined when missing or unreadable. */
function parsePollyStatus(value: unknown): PollyStatus | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const data = value as Record<string, unknown>;
  if (typeof data.configured !== 'boolean' || typeof data.ok !== 'boolean') return undefined;
  return {
    configured: data.configured,
    ok: data.ok,
    monthChars: count(data.monthChars),
    limit: count(data.limit),
    checkedAt: count(data.checkedAt),
    ...(typeof data.error === 'string' ? { error: data.error } : {}),
  };
}

/** What the bot stored under TTS_ENGINE_KEY, or null when missing or unreadable. */
export function parseTtsEngineStatus(raw: string | null | undefined): TtsEngineStatus | null {
  if (!raw) return null;
  try {
    const data = JSON.parse(raw) as Partial<TtsEngineStatus> | null;
    if (!data || typeof data !== 'object' || typeof data.ok !== 'boolean') return null;
    const polly = parsePollyStatus(data.polly);
    return {
      ok: data.ok,
      voices: Array.isArray(data.voices)
        ? data.voices.filter((v): v is string => typeof v === 'string')
        : [],
      checkedAt: typeof data.checkedAt === 'number' ? data.checkedAt : 0,
      ...(typeof data.error === 'string' ? { error: data.error } : {}),
      ...(polly ? { polly } : {}),
    };
  } catch {
    return null;
  }
}

/** What the dashboard shows about the Amazon Polly voices. */
export interface TtsPollyInfo {
  /** An AWS key is set (and the monthly limit isn't 0). */
  configured: boolean;
  /** The key last worked; null when the bot hasn't checked it. */
  ok: boolean | null;
  /** Characters used this month (UTC). */
  monthChars: number;
  /** Monthly character limit. */
  limit: number;
  /**
   * Why the key didn't work, in plain words (never the key). When not
   * configured, set only when Polly is turned off (a limit of 0), not when the
   * key is simply missing.
   */
  error?: string;
}

/** Why Polly is off when this web server's own limit is 0 (no report from the bot). */
export const TTS_POLLY_TURNED_OFF =
  'Turned off (AWS_POLLY_MONTHLY_CHAR_LIMIT is 0 or not a whole number)';

/**
 * The Polly info for the dashboard. The bot's report wins (it's the one reading
 * live messages); without one, `local` is what this web server knows from its
 * own environment. `usedChars` is the live counter from Redis, when it was read.
 */
export function ttsPollyInfo(
  engine: TtsEngineStatus | null,
  local: { configured: boolean; limit: number },
  usedChars: number | null,
): TtsPollyInfo {
  const polly = engine?.polly;
  const monthChars = usedChars ?? polly?.monthChars ?? 0;
  if (!polly) {
    return {
      configured: local.configured,
      ok: null,
      monthChars,
      limit: local.limit,
      ...(!local.configured && local.limit <= 0 ? { error: TTS_POLLY_TURNED_OFF } : {}),
    };
  }
  // Not configured: the bot reports a limit of 0 when Polly is turned off, and
  // its error then says so (rather than "needs an AWS key").
  const error = polly.configured
    ? polly.ok
      ? undefined
      : polly.error
    : polly.limit <= 0
      ? polly.error || TTS_POLLY_TURNED_OFF
      : undefined;
  return {
    configured: polly.configured,
    ok: polly.configured ? polly.ok : null,
    monthChars,
    limit: polly.limit || local.limit,
    ...(error ? { error } : {}),
  };
}

/** "12,345 of 1,000,000 characters this month (about $0.05)". */
export function ttsPollyUsageText(monthChars: number, limit: number): string {
  const used = Math.max(0, Math.floor(monthChars));
  const dollars = (used / 1_000_000) * TTS_POLLY_USD_PER_MILLION_CHARS;
  return `${used.toLocaleString('en-US')} of ${Math.max(0, limit).toLocaleString('en-US')} characters this month (about $${dollars.toFixed(2)})`;
}

/**
 * The note shown when a Polly preview fell back to the built-in voice:
 * "Brian isn’t available (AWS rejected the key), you heard the built-in voice instead."
 */
export function ttsFallbackNote(voice: string, reason: string | null): string {
  const name = ttsVoiceInfo(voice)?.pollyId ?? 'That voice';
  const why = reason?.trim();
  // "No AWS key is set" → "no AWS key is set"; "AWS rejected…" and "Amazon Polly…" stay as they are.
  const plain = why && /^No /.test(why) ? `no ${why.slice(3)}` : why;
  return `${name} isn’t available${plain ? ` (${plain})` : ''}, you heard the built-in voice instead.`;
}

/** The Redis calls the Polly character counter needs (ioredis has them). */
export interface PollyUsageStore {
  incrby(key: string, increment: number): Promise<number>;
  decrby(key: string, decrement: number): Promise<number>;
  expire(key: string, seconds: number): Promise<number>;
}

/**
 * Reserves `chars` Amazon Polly characters on this month's counter (the same
 * key the bot uses). Returns false, with nothing reserved, when that would go
 * over `limit`. Give the characters back with `releasePollyChars` if the call
 * then fails. Throws when Redis can't be reached.
 */
export async function reservePollyChars(
  store: PollyUsageStore,
  key: string,
  chars: number,
  limit: number,
): Promise<boolean> {
  if (chars <= 0) return true;
  const total = await store.incrby(key, chars);
  // Once INCRBY landed, a failing EXPIRE or DECRBY mustn't hide the result: the
  // caller couldn't tell it reserved anything and would never give it back.
  if (total === chars) await store.expire(key, TTS_POLLY_USAGE_TTL_SECONDS).catch(() => undefined);
  if (total > limit) {
    await store.decrby(key, chars).catch(() => undefined);
    return false;
  }
  return true;
}

/** One monthly Polly character counter and its limit. */
export interface PollyBudget {
  key: string;
  limit: number;
}

/**
 * Reserves `chars` on every budget at once (the instance's month, the
 * server's share, its previews). Returns the index of the first budget that
 * would go over, with nothing reserved anywhere, or null when all were
 * reserved. Throws when Redis can't be reached, after giving back what it
 * already took.
 */
export async function reservePollyBudgets(
  store: PollyUsageStore,
  budgets: readonly PollyBudget[],
  chars: number,
): Promise<number | null> {
  if (chars <= 0) return null;
  const taken: string[] = [];
  const giveBack = () =>
    Promise.all(taken.map((key) => store.decrby(key, chars).catch(() => undefined)));
  try {
    for (const [index, budget] of budgets.entries()) {
      if (!(await reservePollyChars(store, budget.key, chars, budget.limit))) {
        await giveBack();
        return index;
      }
      taken.push(budget.key);
    }
  } catch (err) {
    await giveBack();
    throw err;
  }
  return null;
}

/** Gives back characters reserved by `reservePollyBudgets` on every budget. */
export async function releasePollyBudgets(
  store: PollyUsageStore,
  budgets: readonly PollyBudget[],
  chars: number,
): Promise<void> {
  await Promise.all(budgets.map((budget) => releasePollyChars(store, budget.key, chars)));
}

/**
 * One server's share of the month's Polly characters, counted next to the
 * instance-wide counter (`monthKey` is ttsPollyUsageKey's key). The bot
 * counts live messages under the same key.
 */
export function ttsPollyGuildUsageKey(monthKey: string, guildId: string): string {
  return `${monthKey}:guild:${guildId}`;
}

/** One server's voice previews this month, kept apart so previews can't eat a stream's budget. */
export function ttsPollyPreviewUsageKey(monthKey: string, guildId: string): string {
  return `${monthKey}:preview:${guildId}`;
}

type Env = Readonly<Record<string, string | undefined>>;

function envWhole(raw: string | undefined): number | null {
  const value = raw?.trim().replace(/[_,]/g, '');
  return value && /^\d+$/.test(value) ? Math.min(Number(value), Number.MAX_SAFE_INTEGER) : null;
}

/**
 * How much of the month's Polly characters one server may use
 * (AWS_POLLY_GUILD_MONTHLY_CHAR_LIMIT). Unset means the whole monthly limit,
 * as before; it's never more than that. The bot reads the same variable.
 */
export function pollyGuildMonthlyCharLimit(monthlyLimit: number, env: Env): number {
  const share = envWhole(env.AWS_POLLY_GUILD_MONTHLY_CHAR_LIMIT);
  return share === null ? monthlyLimit : Math.min(share, monthlyLimit);
}

/** Characters one server's voice previews may use a month (AWS_POLLY_PREVIEW_MONTHLY_CHAR_LIMIT, default 20,000). */
export function pollyPreviewMonthlyCharLimit(env: Env): number {
  return envWhole(env.AWS_POLLY_PREVIEW_MONTHLY_CHAR_LIMIT) ?? 20_000;
}

/** Gives back characters reserved by `reservePollyChars` (the call failed). */
export async function releasePollyChars(
  store: PollyUsageStore,
  key: string,
  chars: number,
): Promise<void> {
  if (chars > 0) await store.decrby(key, chars);
}

/** What a voice preview says. Fixed text, so a preview can't be used as free TTS. */
export function ttsPreviewText(announceName: boolean): string {
  const line = 'Hi chat! This is how text to speech sounds on stream.';
  return announceName ? `A viewer says: ${line}` : line;
}

export interface TtsPreviewRequest {
  voice: TwitchTtsVoice;
  /** 0.7–1.5, two decimals. */
  speed: number;
  announceName: boolean;
}

/**
 * Voice preview query (?voice=&speed=&name=1), or null when the voice is
 * unknown. Piper and Amazon Polly voices are both accepted.
 */
export function parseTtsPreviewRequest(search: URLSearchParams): TtsPreviewRequest | null {
  const voice = ttsVoiceInfo(search.get('voice') ?? '')?.id;
  if (!voice) return null;
  const raw = Number(search.get('speed') ?? 1);
  // The slider moves in 0.05 steps; rounding to them keeps the clip cache small.
  const speed = Number.isFinite(raw) ? Math.round(Math.min(1.5, Math.max(0.7, raw)) * 20) / 20 : 1;
  return { voice, speed, announceName: search.get('name') === '1' };
}

/**
 * The byte range a `Range: bytes=a-b` header asks for (inclusive), null when
 * there is no usable single range (send everything), or 'invalid' when it is
 * past the end (416).
 */
export function ttsByteRange(
  header: string | null,
  size: number,
): { start: number; end: number } | null | 'invalid' {
  const match = header?.trim().match(/^bytes=(\d*)-(\d*)$/);
  if (!match || (!match[1] && !match[2]) || size <= 0) return null;
  if (!match[1]) {
    // "bytes=-500": the last 500 bytes.
    const length = Math.min(Number(match[2]), size);
    return length > 0 ? { start: size - length, end: size - 1 } : 'invalid';
  }
  const start = Number(match[1]);
  const end = match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  if (start >= size || end < start) return 'invalid';
  return { start, end };
}

/** Piper's length_scale for a speed (same clamp as the bot). */
export function ttsPreviewLengthScale(speed: number): number {
  const scale = Math.min(1.43, Math.max(0.66, 1 / speed));
  return Math.round(scale * 1000) / 1000;
}

/** Set to '1' on a preview of a Polly voice that was read by the built-in voice instead. */
export const TTS_FALLBACK_HEADER = 'X-TTS-Fallback';
/** Why the fallback happened, URI-encoded plain words (never a key). */
export const TTS_FALLBACK_REASON_HEADER = 'X-TTS-Fallback-Reason';

/** The dashboard URL that plays a preview. */
export function ttsPreviewUrl(
  guildId: string,
  voice: string,
  speed: number,
  announceName: boolean,
): string {
  const query = new URLSearchParams({
    voice,
    speed: String(speed),
    name: announceName ? '1' : '0',
  });
  return `/api/servers/${encodeURIComponent(guildId)}/tts-preview?${query.toString()}`;
}
