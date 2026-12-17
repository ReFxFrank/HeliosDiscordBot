import { z } from 'zod';
import {
  DECK_APPS,
  DECK_DEVICE_KINDS,
  DECK_OBS_MESSAGE_MAX,
  DECK_OBS_NAME_MAX,
  DECK_OBS_RESULTS_MAX,
  DECK_PRESS_ID,
  TWITCH_DECK_BUTTONS_MAX,
  TWITCH_DECK_COLUMNS_MAX,
  TWITCH_DECK_COLUMNS_MIN,
  TWITCH_DECK_DEVICES_MAX,
  TWITCH_DECK_DEVICE_NAME_MAX,
  TWITCH_DECK_EMOJI_MAX,
  TWITCH_DECK_ICONS,
  TWITCH_DECK_LABEL_MAX,
  deckButtonColors,
  isDeckIcon,
  type DeckDeviceKind,
} from './twitchDeck';
import {
  deckActionNeedsConfirm,
  type TwitchDeckButton,
  type TwitchDeckConfig,
  type TwitchDeckDevice,
} from './config/twitchChat';

/**
 * The Frog Deck device: a Wi-Fi touchscreen (an ESP32 "Cheap Yellow
 * Display") that shows the channel's Frog Deck and presses its buttons. It
 * only ever talks to our server, exactly like the website: a press goes
 * through runDeckPress, then the Bonk overlay in her streaming app does it.
 *
 * This file is the contract between the server's /api/deck-device/<key>
 * endpoints, the dashboard's Devices card and the firmware
 * (firmware/frog-deck). The full protocol, with examples, is
 * docs/plans/FROG-DECK-DEVICE-API.md. The device config itself
 * (twitchDeckDeviceSchema, `deck.devices`) lives with the deck's schema in
 * config/twitchChat.ts.
 *
 * Everything sent to a device is small (an ESP32 has ~100 KB of free heap)
 * and its text is printable ASCII (`deckDeviceText`), except a button's
 * `emoji`, which firmware may ignore.
 */

// ── Links and keys ──────────────────────────────────────────────────────────

/** The endpoints live under <origin>/api/deck-device/<key>/<endpoint>. */
export const DECK_DEVICE_API_PATH = '/api/deck-device';
export const DECK_DEVICE_ENDPOINTS = ['hello', 'deck', 'status', 'press'] as const;
export type DeckDeviceEndpoint = (typeof DECK_DEVICE_ENDPOINTS)[number];

/** The HMAC purpose (domain) of a device token, next to the overlay links' purposes. */
export const DECK_DEVICE_LINK_PURPOSE = 'deck-device';
/** Characters of base64url HMAC in a key (as overlay links). */
export const DECK_DEVICE_TOKEN_LENGTH = 32;

/**
 * A device key: "<guildId>-<deviceId>-<token>". The device id has no dashes
 * and the token is a fixed 32 characters, so the key splits unambiguously even
 * though base64url tokens may contain "-".
 */
export const DECK_DEVICE_KEY = /^(\d{17,20})-([a-z0-9]{10})-([A-Za-z0-9_-]{32})$/;

export interface DeckDeviceKeyParts {
  guildId: string;
  deviceId: string;
  token: string;
}

/** A key's parts, or null when it isn't shaped like one (checked before anything is read). */
export function parseDeckDeviceKey(key: unknown): DeckDeviceKeyParts | null {
  if (typeof key !== 'string') return null;
  const match = DECK_DEVICE_KEY.exec(key);
  if (!match?.[1] || !match[2] || !match[3]) return null;
  return { guildId: match[1], deviceId: match[2], token: match[3] };
}

/**
 * What the server HMACs (SHA-256, with the overlay links' secret,
 * `overlayLinkSecret()`) to make a device's token; the token is the digest in
 * base64url, cut to DECK_DEVICE_TOKEN_LENGTH. Changing the nonce changes the
 * token, so the old key stops working.
 */
export const deckDeviceTokenMessage = (guildId: string, deviceId: string, nonce: string): string =>
  `${DECK_DEVICE_LINK_PURPOSE}:${guildId}:${deviceId}:${nonce}`;

/** The key as one link segment. */
export const deckDeviceKey = (guildId: string, deviceId: string, token: string): string =>
  `${guildId}-${deviceId}-${token}`;

/** The device link the dashboard shows once (Copy): "<origin>/api/deck-device/<key>". */
export const deckDeviceLink = (origin: string, key: string): string =>
  `${origin.replace(/\/+$/, '')}${DECK_DEVICE_API_PATH}/${key}`;

const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])$|\.localhost$/;

/**
 * A pasted device link, read the way the firmware's setup page reads it:
 * https (http only for a local dev server), no query, hash or credentials,
 * the path /api/deck-device/<key> (a trailing slash is fine). Null when it
 * isn't one.
 */
export function parseDeckDeviceLink(
  link: unknown,
): (DeckDeviceKeyParts & { origin: string; key: string }) | null {
  if (typeof link !== 'string') return null;
  let url: URL;
  try {
    url = new URL(link.trim());
  } catch {
    return null;
  }
  const secure =
    url.protocol === 'https:' || (url.protocol === 'http:' && LOCAL_HOST.test(url.hostname));
  if (!secure || url.search || url.hash || url.username || url.password) return null;
  const prefix = `${DECK_DEVICE_API_PATH}/`;
  if (!url.pathname.startsWith(prefix)) return null;
  const key = url.pathname.slice(prefix.length).replace(/\/$/, '');
  const parts = parseDeckDeviceKey(key);
  return parts ? { origin: url.origin, key, ...parts } : null;
}

/** A link with its token hidden but its last 4 characters ("…/api/deck-device/…wxyz"), for showing it again later. */
export function maskDeckDeviceLink(link: string): string {
  const parsed = parseDeckDeviceLink(link);
  if (!parsed) return '';
  return `${parsed.origin}${DECK_DEVICE_API_PATH}/…${parsed.token.slice(-4)}`;
}

// ── Device list helpers (server and dashboard) ──────────────────────────────

/** A device as the dashboard shows it: never the nonce. */
export type TwitchDeckDevicePublic = Omit<TwitchDeckDevice, 'nonce'>;

export const deckDevicesPublic = (devices: readonly TwitchDeckDevice[]): TwitchDeckDevicePublic[] =>
  devices.map(({ id, name, kind, createdAt }) => ({ id, name, kind, createdAt }));

/**
 * The deck to save from the editor, with the stored device list kept: devices
 * are only changed by the device actions, so a stale tab can't bring back a
 * removed device (or drop the others).
 */
export function deckKeepDevices<D extends Omit<TwitchDeckConfig, 'devices'>>(
  next: D,
  stored: Pick<TwitchDeckConfig, 'devices'> | null | undefined,
): D & Pick<TwitchDeckConfig, 'devices'> {
  return { ...next, devices: stored?.devices ?? [] };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/**
 * A whole Twitch config (or anything shaped like one) with the devices'
 * nonces taken out, for audit logs and anything else that stores or shows
 * config. Returns a copy; anything without `deck.devices` comes back as is.
 */
export function withoutDeckDeviceNonces<T>(config: T): T {
  if (!isRecord(config) || !isRecord(config.deck) || !Array.isArray(config.deck.devices)) {
    return config;
  }
  const devices = config.deck.devices.map((device: unknown) => {
    if (!isRecord(device)) return device;
    const { nonce: _nonce, ...rest } = device;
    return rest;
  });
  return { ...config, deck: { ...config.deck, devices } } as T;
}

// ── Which buttons a device shows and may press ─────────────────────────────

/**
 * The buttons a device of this kind shows: every button for the streamer's;
 * for a mods' device, the buttons marked "Mods can press", and none (`off`)
 * while "Let mods use the deck" is switched off.
 */
export function deckButtonsForDevice<B extends Pick<TwitchDeckButton, 'mods'>>(
  deck: { modsEnabled: boolean; buttons: readonly B[] },
  kind: DeckDeviceKind,
): { off: boolean; buttons: B[] } {
  if (kind === 'streamer') return { off: false, buttons: [...deck.buttons] };
  if (!deck.modsEnabled) return { off: true, buttons: [] };
  return { off: false, buttons: deck.buttons.filter((button) => button.mods) };
}

/** What a device is told when a press can't go out (all ASCII). */
export const DECK_DEVICE_MESSAGES = {
  off: "The mods' deck is switched off.",
  forbidden: 'Only the streamer can press that one.',
  gone: "That button isn't on the deck any more.",
  rate_limited: "That's a lot of presses. Wait a few seconds.",
  invalid: "That button can't be pressed.",
  error: 'Something went wrong. Try again in a moment.',
} as const;

/**
 * The saved button a device's press names, or why it can't be pressed. Only
 * the id comes from the device; what the button does is always read from the
 * saved deck.
 */
export function deckDevicePressTarget<B extends Pick<TwitchDeckButton, 'id' | 'mods'>>(
  deck: { modsEnabled: boolean; buttons: readonly B[] },
  kind: DeckDeviceKind,
  buttonId: string,
):
  | { ok: true; button: B }
  | { ok: false; reason: 'unavailable' | 'gone' | 'forbidden'; message: string } {
  if (kind === 'mods' && !deck.modsEnabled) {
    return { ok: false, reason: 'unavailable', message: DECK_DEVICE_MESSAGES.off };
  }
  const button = deck.buttons.find((entry) => entry.id === buttonId);
  if (!button) return { ok: false, reason: 'gone', message: DECK_DEVICE_MESSAGES.gone };
  if (kind === 'mods' && !button.mods) {
    return { ok: false, reason: 'forbidden', message: DECK_DEVICE_MESSAGES.forbidden };
  }
  return { ok: true, button };
}

/** The log's actor for a device press ("device:Desk deck"). */
export const deckDeviceActor = (name: string): string => `device:${name}`;
/** Who pressed, for the overlay's debug chip ("Desk deck (device)"). */
export const deckDeviceBy = (name: string): string => `${name} (device)`;

// ── Text and the deck's revision ────────────────────────────────────────────

const PUNCTUATION: Record<string, string> = {
  '‘': "'",
  '’': "'",
  '‚': "'",
  '‛': "'",
  '′': "'",
  '‹': "'",
  '›': "'",
  '“': '"',
  '”': '"',
  '„': '"',
  '″': '"',
  '«': '"',
  '»': '"',
  '…': '...',
  '‐': '-',
  '‑': '-',
  '‒': '-',
  '–': '-',
  '—': '-',
  '−': '-',
  '•': '*',
  '·': '*',
  '×': 'x',
  ß: 'ss',
  æ: 'ae',
  Æ: 'AE',
  œ: 'oe',
  Œ: 'OE',
  ø: 'o',
  Ø: 'O',
  ł: 'l',
  Ł: 'L',
  đ: 'd',
  Đ: 'D',
  ð: 'd',
  Ð: 'D',
  þ: 'th',
  Þ: 'Th',
};
const PUNCTUATION_CHARS = new RegExp(`[${Object.keys(PUNCTUATION).join('')}]`, 'g');

/**
 * Text for the device's screen: printable ASCII only (its fonts have nothing
 * else). Curly quotes, dashes and the ellipsis become their ASCII forms,
 * accents are dropped ("Café" → "Cafe"), anything else (emoji, other
 * scripts) is left out, whitespace is collapsed, and the result is cut to
 * `max` characters. May come back empty.
 */
export function deckDeviceText(value: string, max = DECK_OBS_MESSAGE_MAX): string {
  return value
    .replace(PUNCTUATION_CHARS, (char) => PUNCTUATION[char] ?? '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/\s+/g, ' ')
    .replace(/[^\x20-\x7e]/g, '')
    .replace(/ {2,}/g, ' ')
    .trim()
    .slice(0, max)
    .trim();
}

/** cyrb53: a fast 53-bit string hash (not cryptographic; only to spot changes). */
function cyrb53(text: string): number {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

/**
 * A deck's revision: 14 hex characters that change whenever what the device
 * draws changes (the same value always gives the same rev). The device
 * fetches the deck again when the status's rev differs from the one it has.
 */
export const deckDeviceRev = (value: unknown): string =>
  cyrb53(JSON.stringify(value) ?? '')
    .toString(16)
    .padStart(14, '0');

// ── Lit states ──────────────────────────────────────────────────────────────

/**
 * What a button shows from the live state, like the web deck's badge. Codes
 * in DECK_DEVICE_LIT_ON light the button up (a ring); muted and live use the
 * red ring (DECK_DEVICE_LIT_ALERT), the rest the green one. The others are a
 * badge only.
 */
export const DECK_DEVICE_LIT = [
  'on_air',
  'muted',
  'unmuted',
  'live',
  'offline',
  'shown',
  'hidden',
  'playing',
  'paused',
] as const;
export type DeckDeviceLit = (typeof DECK_DEVICE_LIT)[number];
export const DECK_DEVICE_LIT_ON: readonly DeckDeviceLit[] = [
  'on_air',
  'muted',
  'live',
  'shown',
  'playing',
];
export const DECK_DEVICE_LIT_ALERT: readonly DeckDeviceLit[] = ['muted', 'live'];
/** The badge word the device draws for each code (the web deck's words). */
export const DECK_DEVICE_LIT_WORDS: Record<DeckDeviceLit, string> = {
  on_air: 'On air',
  muted: 'Muted',
  unmuted: 'On',
  live: 'Live',
  offline: 'Offline',
  shown: 'Shown',
  hidden: 'Hidden',
  playing: 'Playing',
  paused: 'Paused',
};

/**
 * The code for a web deck badge (`deckButtonState(button, live).badge` in
 * apps/web/lib/frog-deck.ts), or null when the button has none.
 */
export function deckDeviceLitFromBadge(badge: string | null): DeckDeviceLit | null {
  if (!badge) return null;
  for (const code of DECK_DEVICE_LIT) if (DECK_DEVICE_LIT_WORDS[code] === badge) return code;
  return null;
}

// ── Timings, limits, storage ────────────────────────────────────────────────

/** How often the device polls, and what it waits for (milliseconds). */
export const DECK_DEVICE_TIMING = {
  /** status, while the screen is on. */
  statusMs: 2_000,
  /** status, while the backlight is dimmed. */
  dimmedStatusMs: 10_000,
  /** deck, also fetched at once when a status's rev differs. */
  deckMs: 30_000,
  /** Go Live / End Stream stay armed this long after the first tap. */
  armMs: 3_000,
  /** How long the device waits for the overlay's answer to a press. */
  answerWaitMs: 8_000,
  /** Backlight dims after this long without a touch. */
  dimAfterMs: 600_000,
  /** Backoff after a failed request: doubles from min to max. */
  backoffMinMs: 2_000,
  backoffMaxMs: 60_000,
  /** After a 404 (link revoked or removed), hello again this often. (A switched-off mods' deck is a 200 with `off: true`.) */
  goneRetryMs: 60_000,
} as const;

/** Biggest request body an endpoint reads (bytes); bigger is a 400. */
export const DECK_DEVICE_BODY_MAX = 1_024;

/** A rate-limit window: `limit` requests per `seconds`. */
export interface DeckDeviceLimit {
  limit: number;
  seconds: number;
}

/**
 * One device's steady calls a minute with its screen on: status every
 * statusMs, deck every deckMs, and one more for a hello or a press.
 */
const DECK_DEVICE_STEADY_PER_MINUTE =
  60_000 / DECK_DEVICE_TIMING.statusMs + 60_000 / DECK_DEVICE_TIMING.deckMs + 1;

/**
 * Per IP (hashed), every device endpoint together, checked before the key:
 * room for every device a deck can have (TWITCH_DECK_DEVICES_MAX) behind one
 * home router polling all day, with room for presses and catching up after
 * a dropout (half as much again a minute, a quarter an hour). Not room for
 * guessing keys, which are a 32-character HMAC anyway. With 8 devices: 396 a
 * minute and 19,800 an hour (their steady load is 264 and 15,840).
 */
export const DECK_DEVICE_IP_LIMITS: readonly DeckDeviceLimit[] = [
  { limit: Math.ceil(TWITCH_DECK_DEVICES_MAX * DECK_DEVICE_STEADY_PER_MINUTE * 1.5), seconds: 60 },
  {
    limit: Math.ceil(TWITCH_DECK_DEVICES_MAX * DECK_DEVICE_STEADY_PER_MINUTE * 60 * 1.25),
    seconds: 3_600,
  },
];

/** Per device and endpoint, checked once the key is good. */
export const DECK_DEVICE_LIMITS: Record<DeckDeviceEndpoint, readonly DeckDeviceLimit[]> = {
  hello: [{ limit: 6, seconds: 60 }],
  deck: [{ limit: 12, seconds: 60 }],
  // Every 2 s is 30 a minute.
  status: [{ limit: 45, seconds: 60 }],
  press: [
    { limit: 30, seconds: 60 },
    { limit: 600, seconds: 3_600 },
  ],
};

/**
 * runDeckPress's per-channel bucket for a device press: each device has its
 * own (the same DECK_PRESS_LIMIT as the dashboard's and the mods'), so a busy
 * mods' device can't use up the streamer's presses.
 */
export const deckDevicePressBucket = (deviceId: string): string => `device:${deviceId}`;

/** Redis: when the device last called (epoch ms as a string), refreshed on every good call. */
export const deckDeviceSeenKey = (guildId: string, deviceId: string): string =>
  `frogdeck:device:seen:${guildId}:${deviceId}`;
/** Redis: what its last hello said (JSON, deckDeviceInfoSchema). */
export const deckDeviceInfoKey = (guildId: string, deviceId: string): string =>
  `frogdeck:device:info:${guildId}:${deviceId}`;
/** Both keys expire after this long without a call. */
export const DECK_DEVICE_SEEN_TTL_SECONDS = 30 * 24 * 3_600;

/** The display drivers the firmware supports (CYD boards ship with either). */
export const DECK_DEVICE_DRIVERS = ['st7789', 'ili9341'] as const;
export type DeckDeviceDriver = (typeof DECK_DEVICE_DRIVERS)[number];

/** A firmware version: "1.0.0", optionally with a "-beta.1"-style suffix. */
export const DECK_DEVICE_FIRMWARE_VERSION =
  /^\d{1,3}\.\d{1,3}\.\d{1,3}(?:[-+][0-9A-Za-z.-]{1,20})?$/;

export const deckDeviceInfoSchema = z.object({
  fw: z.string().regex(DECK_DEVICE_FIRMWARE_VERSION),
  driver: z.enum(DECK_DEVICE_DRIVERS),
  /** Epoch ms of the hello. */
  at: z.number().int().nonnegative(),
});
export type DeckDeviceInfo = z.infer<typeof deckDeviceInfoSchema>;

/** A stored hello, or null when missing or not one. */
export function readDeckDeviceInfo(raw: string | null | undefined): DeckDeviceInfo | null {
  if (!raw) return null;
  try {
    const parsed = deckDeviceInfoSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/** The web installer's files (apps/web/public/firmware/frog-deck/). */
export const DECK_DEVICE_FIRMWARE_DIR = '/firmware/frog-deck';
export const DECK_DEVICE_FIRMWARE_MANIFEST = `${DECK_DEVICE_FIRMWARE_DIR}/manifest.json`;
/** The setup Wi-Fi the device opens: "FrogDeck-" and the last 4 hex digits of its MAC. */
export const DECK_DEVICE_AP_PREFIX = 'FrogDeck-';

// ── Requests ────────────────────────────────────────────────────────────────

const BUTTON_ID = /^[a-z0-9-]{1,40}$/;

/** POST …/hello: at boot, after setup and after a 404 (see DECK_DEVICE_TIMING.goneRetryMs). */
export const deckDeviceHelloRequestSchema = z.object({
  fw: z.string().trim().regex(DECK_DEVICE_FIRMWARE_VERSION),
  driver: z.enum(DECK_DEVICE_DRIVERS),
});
export type DeckDeviceHelloRequest = z.infer<typeof deckDeviceHelloRequestSchema>;

/** POST …/deck: an empty object. */
export const deckDeviceDeckRequestSchema = z.object({});
export type DeckDeviceDeckRequest = z.infer<typeof deckDeviceDeckRequestSchema>;

/**
 * POST …/status. `ids`: the press ids this device is still waiting on (each
 * press's `pressId`, for up to DECK_DEVICE_TIMING.answerWaitMs); only answers
 * to these come back, as on the mods' deck.
 */
export const deckDeviceStatusRequestSchema = z.object({
  ids: z.array(z.string().regex(DECK_PRESS_ID)).max(DECK_OBS_RESULTS_MAX).default([]),
});
export type DeckDeviceStatusRequest = z.infer<typeof deckDeviceStatusRequestSchema>;

/** POST …/press: a saved button's id; `confirm` on the second tap of Go Live / End Stream. */
export const deckDevicePressRequestSchema = z.object({
  buttonId: z.string().regex(BUTTON_ID),
  confirm: z.boolean().default(false),
});
export type DeckDevicePressRequest = z.infer<typeof deckDevicePressRequestSchema>;

// ── Responses ───────────────────────────────────────────────────────────────

const deviceText = (max: number) => z.string().max(max);
const hex = z.string().regex(/^#[0-9a-f]{6}$/);

export const deckDeviceHelloResponseSchema = z.object({
  ok: z.literal(true),
  /** The device's name ("Desk deck"), ASCII. */
  name: deviceText(TWITCH_DECK_DEVICE_NAME_MAX),
  kind: z.enum(DECK_DEVICE_KINDS),
  /** The Twitch channel (login), or null when none is set. */
  channel: z.string().max(25).nullable(),
  /** How often to poll (ms); the firmware clamps status to ≥ 1000 and deck to ≥ 10000. */
  poll: z.object({
    status: z.number().int().positive(),
    deck: z.number().int().positive(),
  }),
});
export type DeckDeviceHelloResponse = z.infer<typeof deckDeviceHelloResponseSchema>;

export const deckDeviceButtonSchema = z.object({
  id: z.string().regex(BUTTON_ID),
  /** ASCII, up to TWITCH_DECK_LABEL_MAX. */
  label: deviceText(TWITCH_DECK_LABEL_MAX).min(1),
  /** One of TWITCH_DECK_ICONS, or null when the button shows an emoji. */
  icon: z.enum(TWITCH_DECK_ICONS).nullable(),
  /** The button's emoji (UTF-8), or null. Firmware may skip it and show the label alone. */
  emoji: z.string().max(TWITCH_DECK_EMOJI_MAX).nullable(),
  /** "#rrggbb" face, darker bottom edge and text colour (deckButtonColors). */
  color: hex,
  edge: hex,
  ink: hex,
  /** Go Live / End Stream: arm on the first tap, send with confirm on the second. */
  confirm: z.boolean(),
});
export type DeckDeviceButton = z.infer<typeof deckDeviceButtonSchema>;

export const deckDeviceDeckResponseSchema = z.object({
  rev: z.string().regex(/^[0-9a-f]{14}$/),
  name: deviceText(TWITCH_DECK_DEVICE_NAME_MAX),
  kind: z.enum(DECK_DEVICE_KINDS),
  columns: z.number().int().min(TWITCH_DECK_COLUMNS_MIN).max(TWITCH_DECK_COLUMNS_MAX),
  /** A mods' device while the mods' deck is switched off: no buttons. */
  off: z.literal(true).optional(),
  buttons: z.array(deckDeviceButtonSchema).max(TWITCH_DECK_BUTTONS_MAX),
});
export type DeckDeviceDeckResponse = z.infer<typeof deckDeviceDeckResponseSchema>;

const tone = z.enum(['good', 'warn', 'bad']);
/** A status pill: its dot colour and short words (ASCII). */
const pill = z.object({ tone, text: deviceText(40) });

export const deckDeviceStatusResponseSchema = z.object({
  /** The deck's rev now: fetch …/deck when it differs from the one drawn. */
  rev: z.string().regex(/^[0-9a-f]{14}$/),
  off: z.literal(true).optional(),
  /** The Bonk overlay is open in her streaming app (its heartbeat is fresh). */
  overlay: z.boolean(),
  /** Which streaming app the overlay drives, or null when neither is set up. */
  app: z.enum(DECK_APPS).nullable(),
  /** The overlay is connected to that app. */
  connected: z.boolean(),
  /** The app's pill (deckObsLabel) and VTube Studio's (deckVtsLabel). */
  obs: pill,
  vts: pill,
  /** Streaming right now. */
  live: z.boolean(),
  /** The program scene when one of this device's buttons switches to it, else null (ASCII). */
  scene: deviceText(DECK_OBS_NAME_MAX).nullable(),
  /** By button id, for this device's buttons that have a state. */
  lit: z.record(z.string().regex(BUTTON_ID), z.enum(DECK_DEVICE_LIT)),
  /** The overlay's answers to the press ids in the request. */
  answers: z
    .array(
      z.object({
        pressId: z.string().regex(DECK_PRESS_ID),
        ok: z.boolean(),
        message: deviceText(DECK_OBS_MESSAGE_MAX),
      }),
    )
    .max(DECK_OBS_RESULTS_MAX),
});
export type DeckDeviceStatusResponse = z.infer<typeof deckDeviceStatusResponseSchema>;

/** Why a press didn't go out (the web deck's DeckPressReason). */
export const DECK_DEVICE_PRESS_REASONS = [
  'confirm',
  'rate_limited',
  'unavailable',
  'signin',
  'forbidden',
  'unchecked',
  'gone',
  'invalid',
  'error',
] as const;
export type DeckDevicePressReason = (typeof DECK_DEVICE_PRESS_REASONS)[number];

export const deckDevicePressResponseSchema = z.object({
  ok: z.boolean(),
  /** The toast (ASCII). */
  message: deviceText(DECK_OBS_MESSAGE_MAX),
  /** OBS / Streamlabs presses: send it in status's `ids` to get the overlay's answer. */
  pressId: z.string().regex(DECK_PRESS_ID).optional(),
  /** Sent, but something to know (the overlay is closed…): an amber toast, not a green one. */
  warn: z.literal(true).optional(),
  /** A stream button pressed without `confirm`: tap again. */
  needsConfirm: z.literal(true).optional(),
  reason: z.enum(DECK_DEVICE_PRESS_REASONS).optional(),
});
export type DeckDevicePressResponse = z.infer<typeof deckDevicePressResponseSchema>;

/** The body of a 400 or 429 (a 404 has no body). */
export const deckDeviceErrorSchema = z.object({
  ok: z.literal(false),
  reason: z.enum(['invalid', 'rate_limited']),
  message: deviceText(DECK_OBS_MESSAGE_MAX),
});
export type DeckDeviceError = z.infer<typeof deckDeviceErrorSchema>;

// ── Building the deck response ──────────────────────────────────────────────

/**
 * The deck as a device of this kind draws it, with its rev. The server's
 * …/deck answers this, and …/status sends its `rev`.
 */
export function deckDeviceDeck(
  deck: Pick<TwitchDeckConfig, 'columns' | 'modsEnabled' | 'buttons'>,
  device: Pick<TwitchDeckDevice, 'name' | 'kind'>,
): DeckDeviceDeckResponse {
  const { off, buttons } = deckButtonsForDevice(deck, device.kind);
  const body = {
    name: deckDeviceText(device.name, TWITCH_DECK_DEVICE_NAME_MAX) || 'Frog Deck',
    kind: device.kind,
    columns: deck.columns,
    ...(off ? { off: true as const } : {}),
    buttons: buttons.map((button, index): DeckDeviceButton => {
      const colors = deckButtonColors(button.color);
      const icon = isDeckIcon(button.icon) ? button.icon : null;
      return {
        id: button.id,
        label: deckDeviceText(button.label, TWITCH_DECK_LABEL_MAX) || `Button ${index + 1}`,
        icon,
        emoji: icon ? null : button.icon,
        color: colors.face,
        edge: colors.edge,
        ink: colors.ink,
        confirm: deckActionNeedsConfirm(button.action),
      };
    }),
  };
  return { rev: deckDeviceRev(body), ...body };
}
