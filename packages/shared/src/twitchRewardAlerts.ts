/**
 * Reward alerts: an on-screen card, like Twitch's own channel points
 * redemptions, each time a viewer redeems one of the bot's Rewards (from chat
 * or the viewer site). The bot pushes one alert per successful redeem into a
 * short Redis list; the OBS overlay (/overlay/rewards/<key>) polls for them
 * and shows them one at a time. The dashboard's "Send test alert" pushes too.
 *
 * This file is the contract between them: keys, the alert's shape, and the
 * one place its text is cut down and checked, so the overlay only ever gets
 * short plain text, a colour it can trust and an image it's allowed to load.
 * Nothing here imports the config schema (it imports this).
 */
import { BONK_PUSH_LUA, bonkSoundPath, type BonkRedis } from './twitchBonk';

// ── Limits and defaults ─────────────────────────────────────────────────────

/** Twitch's own purple, the colour a reward gets until it's given one. */
export const REWARD_ALERT_DEFAULT_COLOR = '#9147FF';
/** A colour the overlay can use as is: "#" and six hex digits. */
export const REWARD_ALERT_COLOR = /^#[0-9a-fA-F]{6}$/;
/** Same as a reward's name. */
export const REWARD_ALERT_TITLE_MAX = 45;
/** Same as a redemption's text. */
export const REWARD_ALERT_INPUT_MAX = 200;
/** Twitch display names are at most 25 characters. */
export const REWARD_ALERT_NAME_MAX = 25;
/** What points are called ("Ribbits"). */
export const REWARD_ALERT_CURRENCY_MAX = 30;
/** How long one alert stays up, in seconds. */
export const REWARD_ALERT_SECONDS_MIN = 3;
export const REWARD_ALERT_SECONDS_MAX = 20;
export const REWARD_ALERT_SECONDS_DEFAULT = 6;
/** The alerts' volume, in percent (0 = silent). */
export const REWARD_ALERT_VOLUME_DEFAULT = 60;
/** A reward's sound setting for "no sound" ('' is the built-in chime). */
export const REWARD_ALERT_NO_SOUND = 'none';
/** One reward's own volume, in percent, on top of the alerts' volume. */
export const REWARD_ALERT_SOUND_VOLUME_DEFAULT = 100;
/** An uploaded sound is stopped after this long (a jingle, not a song). */
export const REWARD_ALERT_SOUND_MAX_MS = 30_000;

// ── The alert ───────────────────────────────────────────────────────────────

/** Where the redeem came from ("test": the dashboard's button). */
export type RewardAlertSource = 'chat' | 'web' | 'test';

export interface TwitchRewardAlertBody {
  type: 'reward';
  /** The redemption's id (a test gets a made-up one); the overlay skips repeats. */
  id: string;
  source: RewardAlertSource;
  /** Who redeemed it (display name). */
  viewer: string;
  /** The reward's name. */
  reward: string;
  /** What it actually cost them after role pricing (0 = free). */
  cost: number;
  /** What points are called here. */
  currency: string;
  /** What they typed, or null (none, switched off, or caught by blocked terms). */
  input: string | null;
  /** The reward's colour, "#RRGGBB". */
  color: string;
  /** The reward's icon as a path on the dashboard (/media/<id>.<ext>), or null for the default. */
  icon: string | null;
  /** What it plays: '' the built-in chime, 'none' nothing, or an upload's path (/media/<id>.<ext>). */
  sound: string;
  /** The reward's own volume, 0 to 100, on top of the overlay's. */
  soundVolume: number;
  /**
   * Tests only: the overlay settings as edited on the dashboard (saved or
   * not), used for this alert in place of the saved ones, so a test shows
   * what the streamer is looking at. Real redeems never carry them.
   */
  settings?: RewardAlertOverlaySettings;
}

/** The overlay settings one alert is shown with. */
export interface RewardAlertOverlaySettings {
  /** Seconds on screen, REWARD_ALERT_SECONDS_MIN to _MAX. */
  seconds: number;
  /** The volume of every reward's sound, 0 to 100. */
  volume: number;
  /** "Show what viewers typed". */
  showInput: boolean;
}

/** Settings kept in range whatever they were; missing or broken values get the defaults. */
export function rewardAlertOverlaySettings(value: unknown): RewardAlertOverlaySettings {
  const raw = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  const seconds = typeof raw.seconds === 'number' ? raw.seconds : Number.NaN;
  const volume = typeof raw.volume === 'number' ? raw.volume : Number.NaN;
  return {
    seconds: Number.isFinite(seconds)
      ? Math.min(REWARD_ALERT_SECONDS_MAX, Math.max(REWARD_ALERT_SECONDS_MIN, Math.round(seconds)))
      : REWARD_ALERT_SECONDS_DEFAULT,
    volume: Number.isFinite(volume)
      ? Math.min(100, Math.max(0, Math.round(volume)))
      : REWARD_ALERT_VOLUME_DEFAULT,
    showInput: raw.showInput !== false,
  };
}

export type TwitchRewardAlert = TwitchRewardAlertBody & {
  /** Increasing per channel; overlays ask for alerts after the last one they saw. */
  seq: number;
  /** When it was pushed (ms). */
  at: number;
};

const ICON_PATH = /^\/media\/[a-z0-9]{20,40}\.(png|jpg|gif|webp)$/;

/**
 * Where a reward's icon is served on the dashboard, or null when it isn't an
 * image uploaded here (its /media/<id>.<ext> address, with or without the
 * host). Anything else would be blocked by the overlay's Content-Security-Policy,
 * so the schema refuses it too.
 */
export function rewardIconPath(icon: string): string | null {
  let path = icon.trim();
  if (!path) return null;
  if (/^https?:\/\//i.test(path)) {
    try {
      path = new URL(path).pathname;
    } catch {
      return null;
    }
  }
  return ICON_PATH.test(path) ? path : null;
}

/**
 * A reward's sound as the overlay plays it: 'none', an uploaded sound's path,
 * or '' (the built-in chime) for anything else.
 */
export function rewardAlertSound(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.trim() === REWARD_ALERT_NO_SOUND
    ? REWARD_ALERT_NO_SOUND
    : (bonkSoundPath(value) ?? '');
}

/** A reward's own volume kept in range; missing or broken values get the default. */
export function rewardAlertSoundVolume(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.min(100, Math.max(0, Math.round(value)))
    : REWARD_ALERT_SOUND_VOLUME_DEFAULT;
}

/** Control characters, zero-width and direction marks (built from code points, as in cleanRewardInput). */
const INVISIBLE = new RegExp(
  `[${(
    [
      [0x00, 0x1f],
      [0x7f, 0x9f],
      [0x200b, 0x200f],
      [0x2028, 0x202e],
      [0x2060, 0x206f],
      [0xfeff, 0xfeff],
    ] as const
  )
    .map(([from, to]) => `${String.fromCharCode(from)}-${String.fromCharCode(to)}`)
    .join('')}]`,
  'g',
);

/** The colour as "#RRGGBB" (upper case), or Twitch purple when it isn't one. */
export function rewardAlertColor(value: unknown): string {
  return typeof value === 'string' && REWARD_ALERT_COLOR.test(value.trim())
    ? value.trim().toUpperCase()
    : REWARD_ALERT_DEFAULT_COLOR;
}

/**
 * Text cut down for the card: control and zero-width characters removed,
 * runs of spaces and line breaks made one space, and at most `max`
 * characters (counted as characters, so emoji aren't split), ending in "…"
 * when it was cut.
 */
export function rewardAlertText(value: unknown, max: number): string {
  if (typeof value !== 'string') return '';
  const clean = value.replace(INVISIBLE, ' ').replace(/\s+/g, ' ').trim();
  const chars = Array.from(clean);
  if (chars.length <= max) return clean;
  return `${chars
    .slice(0, Math.max(0, max - 1))
    .join('')
    .trimEnd()}…`;
}

/** What buildRewardAlert needs. */
export interface RewardAlertInput {
  id: string;
  source: RewardAlertSource;
  viewer: string;
  reward: {
    title: string;
    color?: string;
    icon?: string;
    sound?: string;
    soundVolume?: number;
    /** Whether the reward takes text ("none" = never shown). */
    input?: 'none' | 'optional' | 'required';
  };
  cost: number;
  currency: string;
  input: string | null;
  /** The overlay's "Show what viewers typed" setting. */
  showInput: boolean;
  /** The text hit a blocked term: the alert still shows, without it. */
  inputBlocked?: boolean;
}

/**
 * The alert for a redeem, ready to push. Every piece of text is cut to its
 * limit, the colour and icon are checked, and the viewer's text is left out
 * when the reward takes none, the setting is off or it was blocked.
 */
export function buildRewardAlert(input: RewardAlertInput): TwitchRewardAlertBody {
  const text =
    input.showInput && !input.inputBlocked && input.reward.input !== 'none'
      ? rewardAlertText(input.input, REWARD_ALERT_INPUT_MAX)
      : '';
  const cost = Number.isFinite(input.cost) ? Math.max(0, Math.trunc(input.cost)) : 0;
  return {
    type: 'reward',
    id: rewardAlertText(input.id, 64) || 'alert',
    source: input.source,
    viewer: rewardAlertText(input.viewer, REWARD_ALERT_NAME_MAX) || 'Someone',
    reward: rewardAlertText(input.reward.title, REWARD_ALERT_TITLE_MAX) || 'a reward',
    cost,
    currency: rewardAlertText(input.currency, REWARD_ALERT_CURRENCY_MAX) || 'points',
    input: text || null,
    color: rewardAlertColor(input.reward.color),
    icon: rewardIconPath(input.reward.icon ?? ''),
    sound: rewardAlertSound(input.reward.sound),
    soundVolume: rewardAlertSoundVolume(input.reward.soundVolume),
  };
}

const SOURCES: readonly RewardAlertSource[] = ['chat', 'web', 'test'];

/**
 * An alert read back from Redis, checked again on the way out (so the overlay
 * can render it as is), or null when it isn't one.
 */
export function readRewardAlert(value: unknown): TwitchRewardAlert | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  if (raw.type !== 'reward' || typeof raw.seq !== 'number' || typeof raw.at !== 'number')
    return null;
  if (typeof raw.id !== 'string' || !raw.id) return null;
  const source = SOURCES.includes(raw.source as RewardAlertSource)
    ? (raw.source as RewardAlertSource)
    : 'chat';
  const body = buildRewardAlert({
    id: raw.id,
    source,
    viewer: typeof raw.viewer === 'string' ? raw.viewer : '',
    reward: {
      title: typeof raw.reward === 'string' ? raw.reward : '',
      color: typeof raw.color === 'string' ? raw.color : undefined,
      icon: typeof raw.icon === 'string' ? raw.icon : undefined,
      sound: typeof raw.sound === 'string' ? raw.sound : undefined,
      soundVolume: typeof raw.soundVolume === 'number' ? raw.soundVolume : undefined,
    },
    cost: typeof raw.cost === 'number' ? raw.cost : 0,
    currency: typeof raw.currency === 'string' ? raw.currency : '',
    input: typeof raw.input === 'string' ? raw.input : null,
    showInput: true,
  });
  // Only a test may bring its own settings.
  const settings =
    source === 'test' && raw.settings && typeof raw.settings === 'object'
      ? rewardAlertOverlaySettings(raw.settings)
      : undefined;
  return settings
    ? { ...body, settings, seq: raw.seq, at: raw.at }
    : { ...body, seq: raw.seq, at: raw.at };
}

// ── Redis ───────────────────────────────────────────────────────────────────

/** Alerts older than this are skipped (the overlay was closed or reconnecting). */
export const REWARD_ALERT_MAX_AGE_MS = 60_000;
/** Alerts kept per channel. */
export const REWARD_ALERTS_KEPT = 50;

export const rewardAlertsKey = (guildId: string) => `twitchrewards:alerts:${guildId}`;
export const rewardAlertsSeqKey = (guildId: string) => `twitchrewards:alertseq:${guildId}`;
/** The overlay's heartbeat ('1'), refreshed on every poll. */
export const rewardAlertsOverlayKey = (guildId: string) => `twitchrewards:overlay:${guildId}`;
/** Seconds the heartbeat lasts. */
export const REWARD_ALERTS_OVERLAY_TTL_SECONDS = 30;

/**
 * Push an alert for the channel's overlays. Returns its sequence number.
 * Same atomic push as Bonk's (the next number and the append together, so
 * two pushers can't land out of order), on the alerts' own keys.
 */
export async function pushRewardAlert(
  redis: BonkRedis,
  guildId: string,
  alert: TwitchRewardAlertBody,
  now = Date.now(),
): Promise<number> {
  const body = JSON.stringify({ at: now, ...alert });
  const seq = await redis.eval(
    BONK_PUSH_LUA,
    2,
    rewardAlertsKey(guildId),
    rewardAlertsSeqKey(guildId),
    body,
    REWARD_ALERTS_KEPT,
    600,
  );
  return Number(seq);
}

/** The alerts after `after` that are still fresh, oldest first. */
export function rewardAlertsAfter(
  raw: readonly string[],
  after: number,
  now = Date.now(),
): TwitchRewardAlert[] {
  const alerts: TwitchRewardAlert[] = [];
  for (const line of raw) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    const alert = readRewardAlert(parsed);
    if (!alert) continue;
    if (alert.seq <= after || now - alert.at > REWARD_ALERT_MAX_AGE_MS) continue;
    alerts.push(alert);
  }
  return alerts.sort((a, b) => a.seq - b.seq);
}
