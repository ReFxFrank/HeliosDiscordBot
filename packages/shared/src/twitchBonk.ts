/**
 * Bonk: viewers throw things at the streamer's VTube Studio model. The bot (and
 * the dashboard's test buttons) push events into a short Redis list; the OBS
 * overlay (/overlay/bonk/<key>) polls for them, animates the throws and makes
 * the model flinch through the VTube Studio API on the streamer's own PC.
 *
 * This file is the contract between the three: keys, event shapes and the
 * item helpers. Nothing here imports the config schema (it imports this).
 */

import {
  DECK_EVENT_MAX_AGE_MS,
  parseDeckObsStatus,
  type DeckObsStatus,
  type TwitchBonkDeckEvent,
} from './twitchDeck';

// ── Items and sounds ────────────────────────────────────────────────────────

/** Items drawn for the overlay, served from /bonk/<id>.svg. */
export const TWITCH_BONK_BUILTIN_ITEMS = [
  { id: 'hammer', name: 'Squeaky hammer', sound: 'squeak' },
  { id: 'pillow', name: 'Pillow', sound: 'thud' },
  { id: 'duck', name: 'Rubber duck', sound: 'squeak' },
  { id: 'frog', name: 'Frog', sound: 'boing' },
  { id: 'boot', name: 'Boot', sound: 'bonk' },
  { id: 'fish', name: 'Fish', sound: 'splat' },
  { id: 'tomato', name: 'Tomato', sound: 'splat' },
  { id: 'lilypad', name: 'Lily pad', sound: 'thud' },
  { id: 'baguette', name: 'Baguette', sound: 'bonk' },
  { id: 'newspaper', name: 'Rolled newspaper', sound: 'thud' },
] as const;
export type TwitchBonkBuiltinItem = (typeof TWITCH_BONK_BUILTIN_ITEMS)[number]['id'];

/** Sounds the overlay makes itself (Web Audio), so there are no sound files to host. */
export const TWITCH_BONK_SOUNDS = [
  'bonk',
  'thud',
  'squeak',
  'boing',
  'splat',
  'ribbit',
  'none',
] as const;
export type TwitchBonkSound = (typeof TWITCH_BONK_SOUNDS)[number];

export const TWITCH_BONK_SOUND_LABELS: Record<TwitchBonkSound, string> = {
  bonk: 'Bonk',
  thud: 'Thud',
  squeak: 'Squeak',
  boing: 'Boing',
  splat: 'Splat',
  ribbit: 'Ribbit',
  none: 'No sound',
};

/** Most sounds a channel can upload for Bonk. */
export const TWITCH_BONK_MAX_SOUNDS = 20;

const SOUND_PATH = /^\/media\/[a-z0-9]{20,40}\.(mp3|ogg|wav)$/;
const CUSTOM_SOUND = /^custom:[a-z0-9-]{1,40}$/;

/**
 * Which sound a hit makes:
 * - a built-in sound ("bonk", "thud", … or "none"),
 * - "default": the channel's default hit sound (bonk.defaultSound),
 * - "random": one of the channel's uploaded sounds, picked at random,
 * - "custom:<id>": one uploaded sound (an entry in bonk.sounds).
 */
export type TwitchBonkSoundRef = TwitchBonkSound | 'default' | 'random' | `custom:${string}`;

/** Whether a value has the shape of a sound choice (custom ids are checked against the list separately). */
export function isBonkSoundRef(value: unknown): value is TwitchBonkSoundRef {
  if (typeof value !== 'string') return false;
  return (
    (TWITCH_BONK_SOUNDS as readonly string[]).includes(value) ||
    value === 'default' ||
    value === 'random' ||
    CUSTOM_SOUND.test(value)
  );
}

/** The uploaded sound's id from "custom:<id>", or null. */
export function bonkCustomSoundId(ref: string): string | null {
  return CUSTOM_SOUND.test(ref) ? ref.slice('custom:'.length) : null;
}

/**
 * Where an uploaded sound is served on the dashboard, or null when it isn't a
 * sound uploaded here (its /media/<id>.mp3|ogg|wav address, with or without the host).
 */
export function bonkSoundPath(url: string): string | null {
  let path = url.trim();
  if (/^https?:\/\//i.test(path)) {
    try {
      path = new URL(path).pathname;
    } catch {
      return null;
    }
  }
  return SOUND_PATH.test(path) ? path : null;
}

/** Bit gem tiers thrown for cheers (largest first), served from /bonk/bits-<tier>.svg. */
export const TWITCH_BONK_BIT_TIERS = [10000, 5000, 1000, 100, 1] as const;

/** Most custom items a channel can list. */
export const TWITCH_BONK_MAX_ITEMS = 40;
/** Most items one bonk can throw (a barrage, a gift bomb, a big raid). */
export const TWITCH_BONK_MAX_COUNT = 100;
/** Most channel point rewards that can bonk. */
export const TWITCH_BONK_MAX_REWARDS = 10;

const BUILTIN_PREFIX = 'builtin:';
const MEDIA_PATH = /^\/media\/[a-z0-9]{20,40}\.(png|jpg|gif|webp)$/;

/**
 * Where an item's image is served on the dashboard, or null when it isn't one
 * the overlay may load: a built-in item ("builtin:frog") or an image uploaded
 * to this dashboard (its /media/<id>.<ext> address, with or without the host).
 * Anything else would be blocked by the overlay's Content-Security-Policy.
 */
export function bonkImagePath(image: string): string | null {
  const value = image.trim();
  if (value.startsWith(BUILTIN_PREFIX)) {
    const id = value.slice(BUILTIN_PREFIX.length);
    return TWITCH_BONK_BUILTIN_ITEMS.some((item) => item.id === id) ? `/bonk/${id}.svg` : null;
  }
  let path = value;
  if (/^https?:\/\//i.test(value)) {
    try {
      path = new URL(value).pathname;
    } catch {
      return null;
    }
  }
  return MEDIA_PATH.test(path) ? path : null;
}

export const bonkBuiltinImage = (id: TwitchBonkBuiltinItem) => `${BUILTIN_PREFIX}${id}`;

/**
 * Bit gems for a cheer: the biggest tiers first, at most `max` gems, each
 * worth at least `perItem` bits. 1,250 bits with perItem 100 → 1000, 100, 100;
 * small cheers still throw one gem.
 */
export function bonkBitGems(bits: number, perItem: number, max: number): number[] {
  const total = Math.max(0, Math.floor(bits));
  const step = Math.max(1, Math.floor(perItem));
  const limit = Math.max(0, Math.floor(max));
  if (total <= 0 || limit <= 0) return [];
  // Each gem is worth one of the tiers, but never less than perItem bits.
  const units = [...new Set([...TWITCH_BONK_BIT_TIERS.filter((tier) => tier >= step), step])].sort(
    (a, b) => b - a,
  );
  const gems: number[] = [];
  let left = total;
  for (const unit of units) {
    while (left >= unit && gems.length < limit) {
      gems.push(bonkGemTier(unit));
      left -= unit;
    }
  }
  if (gems.length === 0) gems.push(bonkGemTier(total));
  return gems;
}

/** The gem picture for this many bits (the tier it falls in). */
export function bonkGemTier(bits: number): number {
  return TWITCH_BONK_BIT_TIERS.find((tier) => bits >= tier) ?? 1;
}

// ── Events ──────────────────────────────────────────────────────────────────

/** What set a bonk off. */
export const TWITCH_BONK_SOURCES = [
  'command',
  'barrage',
  'reward',
  'bits',
  'sub',
  'giftsub',
  'follow',
  'raid',
  'test',
] as const;
export type TwitchBonkSource = (typeof TWITCH_BONK_SOURCES)[number];

export type TwitchBonkKind = 'single' | 'barrage';

/** Throw items at the model. */
export interface TwitchBonkThrow {
  type: 'bonk';
  /** "single" throws all `count` items at once-ish; "barrage" one after another. */
  kind: TwitchBonkKind;
  count: number;
  source: TwitchBonkSource;
  /** Who it's from (display name), for the dashboard. */
  by: string;
  /** Bit gems to throw instead of items (a cheer). */
  gems?: number[];
  /** Throw this channel's emotes instead of items (a raid; filled in by the overlay API). */
  raiderId?: string;
}

/** Dashboard calibration steps, carried out by the overlay. */
export interface TwitchBonkCalibrate {
  type: 'calibrate';
  step: 'start' | 'next' | 'cancel';
}

/** Settings changed: the overlay reloads them now instead of on its next refresh. */
export interface TwitchBonkReload {
  type: 'reload';
}

/**
 * Play one sound on the overlay, nothing thrown: a viewer's !ribbit check-in
 * (or the dashboard's test button). Plays even while Bonk itself is off, since
 * check-ins are their own feature that only borrows the overlay.
 */
export interface TwitchBonkSoundEvent {
  type: 'sound';
  /** "default" means the channel's default hit sound (bonk.defaultSound). */
  sound: TwitchBonkSoundRef;
  /** 0–100, used instead of the overlay's Bonk volume. */
  volume: number;
  source: 'checkin' | 'test';
  /** Who it's from (display name), for the dashboard. */
  by: string;
}

// ── Model actions (VTube Studio hotkeys) ─────────────────────────────────────

/**
 * What a model action does in VTube Studio: play an animation, switch an
 * expression, or anything else a hotkey can do (just pressed).
 */
export const TWITCH_MODEL_ACTION_KINDS = ['animation', 'expression', 'other'] as const;
export type TwitchModelActionKind = (typeof TWITCH_MODEL_ACTION_KINDS)[number];

/**
 * How an expression action switches the expression:
 * - "toggle": press the hotkey (on if it was off, off if it was on),
 * - "on" / "off": always switch it on, or always off,
 * - "timed": switch it on, then back off after `seconds` (a newer trigger
 *   restarts the clock).
 */
export const TWITCH_MODEL_EXPRESSION_MODES = ['toggle', 'on', 'off', 'timed'] as const;
export type TwitchModelExpressionMode = (typeof TWITCH_MODEL_EXPRESSION_MODES)[number];

/** What set a model action off. */
export const TWITCH_MODEL_ACTION_SOURCES = [
  'command',
  'reward',
  'bits',
  'sub',
  'giftsub',
  'follow',
  'raid',
  'test',
  'dashboard',
] as const;
export type TwitchModelActionSource = (typeof TWITCH_MODEL_ACTION_SOURCES)[number];

/** Which VTube Studio hotkey to press: found by id first, then by its name. */
export interface TwitchModelHotkeyRef {
  /** VTube Studio's hotkey id (32 hex characters), or '' to go by the name alone. */
  id: string;
  name: string;
}

/**
 * Press a hotkey on the streamer's VTube Studio model. The overlay finds the
 * hotkey by id, then by its exact name, then by its name ignoring case, so it
 * still works after the model is imported again (which gives hotkeys new ids).
 * Played even while Bonk throwing is off: model actions only borrow the overlay.
 */
export interface TwitchBonkHotkeyEvent {
  type: 'hotkey';
  hotkey: TwitchModelHotkeyRef;
  kind: TwitchModelActionKind;
  /** Only for expressions. */
  expression?: { mode: TwitchModelExpressionMode; seconds: number };
  /**
   * Seconds an animation (or other hotkey) takes: the overlay plays one action
   * at a time and waits this long before the next. Missing on old events (5).
   */
  length?: number;
  source: TwitchModelActionSource;
  /** Who it's from (display name), for the dashboard. */
  by: string;
}

/**
 * The event for one model action. The expression part is only sent for
 * expressions, so an animation can't be "switched off after 30 seconds".
 */
export function bonkHotkeyEvent(
  action: {
    hotkey: TwitchModelHotkeyRef;
    kind: TwitchModelActionKind;
    expression: { mode: TwitchModelExpressionMode; seconds: number };
    length?: number;
  },
  source: TwitchModelActionSource,
  by: string,
): TwitchBonkHotkeyEvent {
  return {
    type: 'hotkey',
    hotkey: { id: action.hotkey.id, name: action.hotkey.name },
    kind: action.kind,
    length: action.length ?? TWITCH_MODEL_DEFAULT_LENGTH,
    ...(action.kind === 'expression'
      ? { expression: { mode: action.expression.mode, seconds: action.expression.seconds } }
      : {}),
    source,
    by,
  };
}

/** Seconds assumed for an animation or other hotkey whose length isn't known. */
export const TWITCH_MODEL_DEFAULT_LENGTH = 5;

/**
 * How long the Type-H4 model's animations run (seconds, from their
 * .motion3.json), by hotkey name. They play once and fade back to idle.
 */
export const TWITCH_MODEL_KNOWN_LENGTHS: Readonly<Record<string, number>> = {
  'Anim Gift': 4.5,
  'Anim Head Pat': 5,
  'Anim Shake': 8,
  'Anim Bit Drop': 9,
  'Anim Squeeze': 4,
  'Anim Lemon Licking': 9,
};

/** Seconds an INTERACT expression stays on before it switches itself off. */
export const TWITCH_MODEL_INTERACT_SECONDS = 3;
/** Seconds any other expression stays on by default. */
export const TWITCH_MODEL_EXPRESSION_SECONDS = 15;

/** A known animation's length by hotkey name (ignoring case), or the default. */
export function modelHotkeyLength(name: string): number {
  const wanted = name.trim().toLowerCase();
  for (const [known, length] of Object.entries(TWITCH_MODEL_KNOWN_LENGTHS)) {
    if (known.toLowerCase() === wanted) return length;
  }
  return TWITCH_MODEL_DEFAULT_LENGTH;
}

/**
 * Sensible action settings for a hotkey from the live list: animations get
 * their known length, plain expressions switch off after 15 s, and INTERACT
 * expressions (squeeze and friends) after 3 s so they never stay on.
 */
export function modelActionDefaultsForHotkey(hotkey: { name: string; type: string }): {
  kind: TwitchModelActionKind;
  length: number;
  expression: { mode: TwitchModelExpressionMode; seconds: number };
} {
  const kind: TwitchModelActionKind =
    hotkey.type === 'TriggerAnimation'
      ? 'animation'
      : hotkey.type === 'ToggleExpression'
        ? 'expression'
        : 'other';
  const interact = /^interact/i.test(hotkey.name.trim());
  return {
    kind,
    length: modelHotkeyLength(hotkey.name),
    expression: {
      mode: 'timed',
      seconds: interact ? TWITCH_MODEL_INTERACT_SECONDS : TWITCH_MODEL_EXPRESSION_SECONDS,
    },
  };
}

/** One hotkey of the model loaded in VTube Studio, as the overlay reports it. */
export interface TwitchBonkModelHotkey {
  id: string;
  name: string;
  /** VTube Studio's action type ("TriggerAnimation", "ToggleExpression", …). */
  type: string;
  /** The animation or expression file it uses ('' when none). */
  file: string;
}

/** Most hotkeys a heartbeat carries. */
export const BONK_HOTKEYS_MAX = 200;
/** Longest hotkey name kept (longer ones are cut). */
export const BONK_HOTKEY_NAME_MAX = 64;

/**
 * Find a hotkey in the model's list: by id, then by exact name, then by name
 * ignoring case and spaces at the ends. Null when the model has no such hotkey.
 */
export function findBonkHotkey<T extends { id: string; name: string }>(
  hotkeys: readonly T[],
  ref: TwitchModelHotkeyRef,
): T | null {
  if (ref.id) {
    const byId = hotkeys.find((hotkey) => hotkey.id === ref.id);
    if (byId) return byId;
  }
  const name = ref.name.trim();
  if (!name) return null;
  const exact = hotkeys.find((hotkey) => hotkey.name === name);
  if (exact) return exact;
  const folded = name.toLowerCase();
  return hotkeys.find((hotkey) => hotkey.name.trim().toLowerCase() === folded) ?? null;
}

/**
 * A model's hotkey list from a heartbeat (or the overlay's report), cleaned:
 * entries without a string id and name are dropped, ids, names and files are
 * cut to a sensible length and the list to `max` (BONK_HOTKEYS_MAX unless
 * told otherwise: the overlay's own working list can pass Infinity, so it can
 * still press a hotkey past the reported cut). Null when it isn't a list at
 * all (an overlay that doesn't report hotkeys).
 */
export function parseBonkHotkeyList(
  value: unknown,
  max: number = BONK_HOTKEYS_MAX,
): TwitchBonkModelHotkey[] | null {
  if (!Array.isArray(value)) return null;
  const hotkeys: TwitchBonkModelHotkey[] = [];
  for (const entry of value) {
    if (hotkeys.length >= max) break;
    if (!entry || typeof entry !== 'object') continue;
    const { id, name, type, file } = entry as Record<string, unknown>;
    if (typeof id !== 'string' || typeof name !== 'string') continue;
    const cleanId = id.trim().slice(0, 64);
    if (!cleanId) continue;
    hotkeys.push({
      id: cleanId,
      name: name.trim().slice(0, BONK_HOTKEY_NAME_MAX),
      type: typeof type === 'string' ? type.trim().slice(0, 40) : '',
      file: typeof file === 'string' ? file.trim().slice(0, 200) : '',
    });
  }
  return hotkeys;
}

/** Switch every expression off and clear anything waiting (the dashboard's Reset model). */
export interface TwitchBonkModelResetEvent {
  type: 'model-reset';
  by: string;
}

export type TwitchBonkEventBody =
  | TwitchBonkThrow
  | TwitchBonkCalibrate
  | TwitchBonkReload
  | TwitchBonkSoundEvent
  | TwitchBonkHotkeyEvent
  | TwitchBonkModelResetEvent
  | TwitchBonkDeckEvent;
export type TwitchBonkEvent = TwitchBonkEventBody & {
  /** Increasing per channel; overlays ask for events after the last one they saw. */
  seq: number;
  /** When it was pushed (ms). */
  at: number;
};

/** Events older than this are skipped by the overlay (it was closed, or reconnecting). */
export const BONK_EVENT_MAX_AGE_MS = 20_000;
/** Events kept per channel. */
export const BONK_EVENTS_KEPT = 50;

export const bonkEventsKey = (guildId: string) => `twitchbonk:events:${guildId}`;
export const bonkSeqKey = (guildId: string) => `twitchbonk:seq:${guildId}`;
/** The overlay's heartbeat: a TwitchBonkOverlayStatus, for 30 seconds. */
export const bonkOverlayKey = (guildId: string) => `twitchbonk:overlay:${guildId}`;
/** Seconds the heartbeat lasts. */
export const BONK_OVERLAY_TTL_SECONDS = 30;
/**
 * A paid !bonk needs a heartbeat at least this fresh: an overlay that closed
 * or reloaded stops counting quickly (the overlay polls every second; this
 * leaves room for one slow poll).
 */
export const BONK_OVERLAY_FRESH_MS = 10_000;
/**
 * Set by the dashboard while a calibration it started is running: the overlay
 * API only saves a calibration while it exists (a leaked overlay link can't
 * overwrite them), and removes it once saved.
 */
export const bonkCalibratingKey = (guildId: string) => `twitchbonk:calibrating:${guildId}`;
/** How long a started calibration may take (the overlay gives up after 5 minutes). */
export const BONK_CALIBRATING_TTL_SECONDS = 6 * 60;

/**
 * Push one event atomically: take the next sequence number and append the
 * event with it (so two pushers can't land out of order), keep the last
 * BONK_EVENTS_KEPT, and let an idle channel's list expire.
 * KEYS: events, seq. ARGV: event JSON object (no seq), kept, ttl seconds.
 */
export const BONK_PUSH_LUA = `
local seq = redis.call('INCR', KEYS[2])
local body = ARGV[1]
local event = '{"seq":' .. seq .. ',' .. string.sub(body, 2)
redis.call('RPUSH', KEYS[1], event)
redis.call('LTRIM', KEYS[1], -tonumber(ARGV[2]), -1)
redis.call('EXPIRE', KEYS[1], tonumber(ARGV[3]))
redis.call('EXPIRE', KEYS[2], 7 * 86400)
return seq
`;

/** The part of a Redis client pushBonkEvent needs (ioredis fits). */
export interface BonkRedis {
  eval(script: string, numKeys: number, ...args: (string | number)[]): Promise<unknown>;
}

/** Push an event for the channel's overlays. Returns its sequence number. */
export async function pushBonkEvent(
  redis: BonkRedis,
  guildId: string,
  event: TwitchBonkEventBody,
  now = Date.now(),
): Promise<number> {
  const body = JSON.stringify({ at: now, ...event });
  const seq = await redis.eval(
    BONK_PUSH_LUA,
    2,
    bonkEventsKey(guildId),
    bonkSeqKey(guildId),
    body,
    BONK_EVENTS_KEPT,
    600,
  );
  return Number(seq);
}

/** Read the events after `after` that are still fresh, oldest first. */
export function bonkEventsAfter(
  raw: readonly string[],
  after: number,
  now = Date.now(),
): TwitchBonkEvent[] {
  const events: TwitchBonkEvent[] = [];
  for (const line of raw) {
    let event: TwitchBonkEvent;
    try {
      event = JSON.parse(line) as TwitchBonkEvent;
    } catch {
      continue;
    }
    if (!event || typeof event.seq !== 'number' || typeof event.at !== 'number') continue;
    if (event.seq <= after || now - event.at > BONK_EVENT_MAX_AGE_MS) continue;
    // Frog Deck presses (End Stream…) go stale sooner: a late one must never go off.
    if (event.type === 'deck' && now - event.at > DECK_EVENT_MAX_AGE_MS) continue;
    events.push(event);
  }
  return events.sort((a, b) => a.seq - b.seq);
}

// ── Overlay status ──────────────────────────────────────────────────────────

export const BONK_VTS_STATES = [
  /** Trying to reach VTube Studio. */
  'connecting',
  /** Connected, waiting for the streamer to click Allow in VTube Studio. */
  'authorizing',
  'connected',
  /** The streamer clicked Deny in VTube Studio. */
  'denied',
  /** VTube Studio isn't running, or its API is off. */
  'offline',
] as const;
export type TwitchBonkVtsState = (typeof BONK_VTS_STATES)[number];

export type TwitchBonkCalibrationStep = 'idle' | 'step1' | 'step2' | 'saving' | 'done' | 'failed';

/** What the overlay reports on every poll (kept in Redis for the dashboard and the bot). */
export interface TwitchBonkOverlayStatus {
  at: number;
  vts: TwitchBonkVtsState;
  model: { id: string; name: string } | null;
  /** Calibrated for the loaded model. */
  calibrated: boolean;
  /**
   * The calibration step and message. `rev` goes up whenever the overlay
   * handles a step, so the dashboard can tell a repeated answer from no answer.
   */
  calibration: { step: TwitchBonkCalibrationStep; message: string | null; rev?: number };
  /** Which copy of the overlay sent this (a random id per page load). */
  instance?: string;
  /**
   * The loaded model’s hotkeys (for the dashboard’s Model page), at most
   * BONK_HOTKEYS_MAX. Missing from overlays that don’t report them yet.
   */
  hotkeys?: TwitchBonkModelHotkey[];
  /**
   * True when `hotkeys` is only part of the model's list (the overlay cut it
   * to fit the heartbeat, or it had more than BONK_HOTKEYS_MAX). A hotkey
   * missing from a cut list may still be on the model, so nobody should be
   * refused over it.
   */
  hotkeysTruncated?: boolean;
  /** Model actions waiting behind the one playing (the bot refuses new ones at the cap). */
  queued?: number;
  /**
   * OBS as the overlay sees it, for the Frog Deck (state "off" when its link
   * has no OBS part). Missing from overlays from before the deck.
   */
  obs?: DeckObsStatus;
}

/** Most model actions the overlay keeps waiting; more are dropped. */
export const BONK_ACTION_QUEUE_MAX = 12;

/** Whether a heartbeat's hotkey list says for sure the model has no such hotkey. */
export function bonkHotkeyMissing(
  status: Pick<TwitchBonkOverlayStatus, 'hotkeys' | 'hotkeysTruncated'>,
  ref: TwitchModelHotkeyRef,
): boolean {
  if (!status.hotkeys || status.hotkeysTruncated) return false;
  return !findBonkHotkey(status.hotkeys, ref);
}

export function parseBonkOverlayStatus(raw: string | null): TwitchBonkOverlayStatus | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<TwitchBonkOverlayStatus>;
    if (!value || typeof value.at !== 'number') return null;
    const vts = (BONK_VTS_STATES as readonly string[]).includes(value.vts ?? '')
      ? (value.vts as TwitchBonkVtsState)
      : 'offline';
    const model =
      value.model && typeof value.model.id === 'string' && typeof value.model.name === 'string'
        ? { id: value.model.id, name: value.model.name }
        : null;
    const step = value.calibration?.step;
    const hotkeys = parseBonkHotkeyList(value.hotkeys);
    const obs = parseDeckObsStatus(value.obs);
    // Cut here (too many entries) or already cut by the overlay.
    const truncated =
      hotkeys !== null &&
      (value.hotkeysTruncated === true ||
        (Array.isArray(value.hotkeys) && value.hotkeys.length > BONK_HOTKEYS_MAX));
    return {
      at: value.at,
      vts,
      model,
      calibrated: value.calibrated === true,
      calibration: {
        step:
          step && ['idle', 'step1', 'step2', 'saving', 'done', 'failed'].includes(step)
            ? step
            : 'idle',
        message:
          typeof value.calibration?.message === 'string'
            ? value.calibration.message.slice(0, 300)
            : null,
        ...(typeof value.calibration?.rev === 'number' && Number.isFinite(value.calibration.rev)
          ? { rev: value.calibration.rev }
          : {}),
      },
      ...(typeof value.instance === 'string' ? { instance: value.instance.slice(0, 64) } : {}),
      ...(hotkeys ? { hotkeys } : {}),
      ...(truncated ? { hotkeysTruncated: true } : {}),
      ...(typeof value.queued === 'number' && Number.isFinite(value.queued)
        ? { queued: Math.min(Math.max(Math.floor(value.queued), 0), 1000) }
        : {}),
      ...(obs ? { obs } : {}),
    };
  } catch {
    return null;
  }
}
