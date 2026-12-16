/**
 * Twitch text-to-speech: Redis keys and timings shared by the bot (which
 * synthesizes and queues messages) and the web overlay (which plays them).
 */

/**
 * WAV bytes of a queued message; EX = the longest allowed maxAgeMinutes * 60 + 600,
 * so raising the setting later can't outlive the audio. Deleted at settlement.
 */
export const ttsAudioKey = (id: string) => `twitchtts:audio:${id}`;
/** '1' while TTS is paused for a server (no TTL). */
export const ttsPausedKey = (guildId: string) => `twitchtts:paused:${guildId}`;
/** Overlay heartbeat, refreshed on every overlay call (EX 30). */
export const ttsOverlayKey = (guildId: string) => `twitchtts:overlay:${guildId}`;
/** Voice engine health, written by the bot: JSON `TtsEngineStatus` (EX 180). */
export const TTS_ENGINE_KEY = 'twitchtts:engine';

/** What the bot stores under `TTS_ENGINE_KEY`. `ok`/`voices`/`error` are about Piper. */
export interface TtsEngineStatus {
  ok: boolean;
  voices: string[];
  checkedAt: number;
  error?: string;
  /** Amazon Polly (the classic stream voices); missing on statuses from older bots. */
  polly?: {
    /** An AWS key is set and the monthly limit isn't 0. */
    configured: boolean;
    /** The key last worked (checked at most every 10 minutes). */
    ok: boolean;
    /** Characters used this month (UTC), all servers on this instance. */
    monthChars: number;
    /** Monthly character limit (0 = Polly off). */
    limit: number;
    /** A plain message such as "AWS rejected the key" (never the key itself). */
    error?: string;
    checkedAt: number;
  };
}

/**
 * Amazon Polly characters used this month (UTC), shared by the bot and the
 * dashboard preview: INCRBY before each call, DECRBY when over the limit or
 * when the call fails. `twitchtts:polly:chars:YYYY-MM`.
 */
export function ttsPollyUsageKey(date: Date = new Date()): string {
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `twitchtts:polly:chars:${date.getUTCFullYear()}-${month}`;
}
/** TTL set on the usage key on its first increment (outlives the month). */
export const TTS_POLLY_USAGE_TTL_SECONDS = 40 * 24 * 60 * 60;
/** Amazon Polly standard voices: USD per million characters. */
export const TTS_POLLY_USD_PER_MILLION_CHARS = 4;

/** Extra time on top of a clip's length before a playing lease runs out. */
export const TTS_LEASE_GRACE_MS = 15_000;
/** Pause between two messages on the overlay. */
export const TTS_GAP_MS = 1_500;

export type TtsStatus =
  'pending' | 'queued' | 'playing' | 'played' | 'skipped' | 'rejected' | 'expired' | 'failed';
/** Statuses that count towards the queue limit. */
export const TTS_ACTIVE_STATUSES = ['pending', 'queued', 'playing'] as const;

/** Where a message came from; 'web' = the viewer site's TTS page. */
export type TtsSource = 'command' | 'reward' | 'bits' | 'resub' | 'test' | 'web';
