/**
 * Frog Deck: a stream deck on the dashboard (and, for mods, on the viewer
 * site). Its buttons switch OBS scenes, mute the mic, start or end the
 * stream, show or hide a source, play or pause a media source, play VTube
 * Studio hotkeys and expressions, or say something in chat.
 *
 * Presses ride the Bonk overlay that already runs in the streamer's OBS: the
 * dashboard pushes an event onto the overlay's event list (twitchBonk.ts),
 * the overlay carries it out on her PC (VTube Studio's API for the model,
 * OBS's own WebSocket server for OBS, or Streamlabs Desktop's Remote Control
 * API when she streams with Streamlabs) and reports what it sees in its
 * heartbeat. The OBS WebSocket password and the Streamlabs API token never
 * reach the server: they live in the overlay link's #fragment, which browsers
 * don't send. Everything below says "OBS" for both apps (the commands, the
 * status), since the buttons work the same way in either.
 *
 * This file is the contract between the dashboard, the overlay and the
 * config schema: the button choices, the OBS commands an event carries and
 * the OBS part of the overlay's status. No imports, no zod.
 */

// ── Buttons ─────────────────────────────────────────────────────────────────

/** Most buttons on a deck. */
export const TWITCH_DECK_BUTTONS_MAX = 32;
/** Longest button label. */
export const TWITCH_DECK_LABEL_MAX = 24;
/** Longest "say in chat" message. */
export const TWITCH_DECK_SAY_MAX = 300;
export const TWITCH_DECK_COLUMNS_MIN = 3;
export const TWITCH_DECK_COLUMNS_MAX = 6;

/** The built-in icons a button can show (lucide icons, by these keys). */
export const TWITCH_DECK_ICONS = [
  'radio',
  'power',
  'mic',
  'mic-off',
  'video',
  'video-off',
  'camera',
  'clapperboard',
  'monitor',
  'eye',
  'eye-off',
  'music',
  'play',
  'pause',
  'skip',
  'volume',
  'volume-off',
  'refresh',
  'folder',
  'star',
  'heart',
  'heart-crack',
  'sparkles',
  'smile',
  'laugh',
  'frown',
  'angry',
  'party',
  'moon',
  'coffee',
  'clock',
  'megaphone',
  'message',
  'gift',
  'zap',
  'gamepad',
  'leaf',
  'flower',
  'rain',
  'ghost',
] as const;
export type TwitchDeckIcon = (typeof TWITCH_DECK_ICONS)[number];

export const isDeckIcon = (value: unknown): value is TwitchDeckIcon =>
  typeof value === 'string' && (TWITCH_DECK_ICONS as readonly string[]).includes(value);

/** Longest emoji a button may use instead of an icon (a family emoji is 11 code units). */
export const TWITCH_DECK_EMOJI_MAX = 16;
// Emoji_Component covers the joiner (ZWJ), VS16, the keycap mark, skin tones and tags.
const EMOJI_CHARS = /^[\p{Extended_Pictographic}\p{Emoji_Component}]+$/u;
const EMOJI_PICTURE = /[\p{Extended_Pictographic}\p{Regional_Indicator}]/u;

/** One emoji (or a short run of them), and nothing else: no letters or plain digits. */
export function isDeckEmoji(value: unknown): value is string {
  if (typeof value !== 'string' || !value || value.length > TWITCH_DECK_EMOJI_MAX) return false;
  return EMOJI_CHARS.test(value) && EMOJI_PICTURE.test(value);
}

/** The deck's own colours; a button can also use any "#rrggbb". */
export const TWITCH_DECK_COLORS = ['pink', 'green', 'cream'] as const;
export type TwitchDeckColor = (typeof TWITCH_DECK_COLORS)[number];
export const DECK_HEX_COLOR = /^#[0-9a-f]{6}$/;

export const isDeckColor = (value: unknown): value is string =>
  typeof value === 'string' &&
  ((TWITCH_DECK_COLORS as readonly string[]).includes(value) || DECK_HEX_COLOR.test(value));

/** The deck's own colours: face, the darker bottom edge, and the text. */
export const DECK_SWATCHES: Record<TwitchDeckColor, { face: string; edge: string; ink: string }> = {
  pink: { face: '#f4b9c4', edge: '#c9848f', ink: '#4a2c24' },
  green: { face: '#a9cf8f', edge: '#6f9e5d', ink: '#2f3f22' },
  cream: { face: '#fbf1de', edge: '#d8c29d', ink: '#4a2c24' },
};

function hexToRgb(hex: string): [number, number, number] {
  const value = parseInt(hex.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

const toHex = (rgb: [number, number, number]) =>
  `#${rgb
    .map((part) =>
      Math.max(0, Math.min(255, Math.round(part)))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;

/**
 * How a button of this colour looks (the web deck and the Frog Deck device):
 * a custom "#rrggbb" gets its own darker edge and a readable text colour.
 * Anything that isn't a deck colour is drawn pink.
 */
export function deckButtonColors(color: string): { face: string; edge: string; ink: string } {
  if (color === 'pink' || color === 'green' || color === 'cream') return DECK_SWATCHES[color];
  const hex = DECK_HEX_COLOR.test(color) ? color : DECK_SWATCHES.pink.face;
  const rgb = hexToRgb(hex);
  const edge = toHex([rgb[0] * 0.72, rgb[1] * 0.72, rgb[2] * 0.72]);
  // Relative luminance (sRGB), to pick dark or light text.
  const channel = (value: number) => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const luminance = 0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2]);
  return { face: hex, edge, ink: luminance > 0.36 ? '#2b1a15' : '#fffaf0' };
}

// ── Devices (the physical Frog Deck; see twitchDeckDevice.ts) ───────────────

/** Most Frog Deck devices a channel can link. */
export const TWITCH_DECK_DEVICES_MAX = 8;
/** Longest device name ("Desk deck"). */
export const TWITCH_DECK_DEVICE_NAME_MAX = 24;
/**
 * 'streamer': every button, like the dashboard deck. 'mods': only buttons
 * marked "Mods can press", and only while the mods' deck is switched on.
 */
export const DECK_DEVICE_KINDS = ['streamer', 'mods'] as const;
export type DeckDeviceKind = (typeof DECK_DEVICE_KINDS)[number];
/** A device's id: 10 random lowercase letters and digits (no dashes, so the key splits cleanly). */
export const DECK_DEVICE_ID = /^[a-z0-9]{10}$/;
/** A device's nonce: random base64url, rotated by "New link" (the old key stops working). */
export const DECK_DEVICE_NONCE = /^[A-Za-z0-9_-]{16,64}$/;

// ── OBS commands ────────────────────────────────────────────────────────────

export const DECK_MUTE_MODES = ['toggle', 'mute', 'unmute'] as const;
export type DeckMuteMode = (typeof DECK_MUTE_MODES)[number];
export const DECK_STREAM_MODES = ['start', 'stop'] as const;
export type DeckStreamMode = (typeof DECK_STREAM_MODES)[number];
export const DECK_SOURCE_MODES = ['toggle', 'show', 'hide'] as const;
export type DeckSourceMode = (typeof DECK_SOURCE_MODES)[number];
export const DECK_MEDIA_MODES = ['toggle', 'play', 'pause', 'restart', 'stop'] as const;
export type DeckMediaMode = (typeof DECK_MEDIA_MODES)[number];

/** Longest OBS scene, input or source name carried (OBS itself has no limit). */
export const DECK_OBS_NAME_MAX = 100;

/** What the overlay asks OBS to do. */
export type DeckObsCommand =
  | { type: 'scene'; scene: string }
  | { type: 'mute'; input: string; mode: DeckMuteMode }
  | { type: 'stream'; mode: DeckStreamMode }
  | { type: 'source'; scene: string; source: string; mode: DeckSourceMode }
  | { type: 'media'; input: string; mode: DeckMediaMode };

export const DECK_OBS_COMMAND_TYPES = ['scene', 'mute', 'stream', 'source', 'media'] as const;

/**
 * Carry out one OBS command. `id` names this press, so the overlay's answer
 * (in its heartbeat) can be matched to the button that sent it. Only overlay
 * copies whose link has OBS set up act on it.
 */
export interface TwitchBonkDeckEvent {
  type: 'deck';
  id: string;
  obs: DeckObsCommand;
  /** Who pressed it (display name), for the overlay's debug chip. */
  by: string;
}

/**
 * Deck events older than this are never delivered (the poll drops them), so
 * an End Stream pressed while the overlay was closed or reconnecting can't go
 * off minutes later. Stricter than other events' 20 seconds.
 */
export const DECK_EVENT_MAX_AGE_MS = 10_000;

/** A press id (a random UUID, or the dev preview's). */
export const DECK_PRESS_ID = /^[a-z0-9-]{8,40}$/;

/**
 * An OBS press is carried out by one open copy of the overlay only: the copy
 * claims the press id first (SET NX on this key), so a second copy with the
 * OBS link (a duplicated browser source, the link opened in a tab) can't run
 * a toggle again and undo it. Kept a little longer than a deck event lives.
 */
export const bonkDeckClaimKey = (guildId: string, pressId: string) =>
  `twitchbonk:deckclaim:${guildId}:${pressId}`;
export const BONK_DECK_CLAIM_TTL_SECONDS = 60;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** An OBS name, trimmed and checked; null when it's empty or too long. */
function obsName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const name = value.trim();
  return name && name.length <= DECK_OBS_NAME_MAX ? name : null;
}

function oneOf<T extends string>(value: unknown, list: readonly T[], fallback: T): T {
  return typeof value === 'string' && (list as readonly string[]).includes(value)
    ? (value as T)
    : fallback;
}

/** An event's OBS command, read defensively (the overlay); null when it isn't one. */
export function readDeckObsCommand(value: unknown): DeckObsCommand | null {
  if (!isRecord(value)) return null;
  switch (value.type) {
    case 'scene': {
      const scene = obsName(value.scene);
      return scene ? { type: 'scene', scene } : null;
    }
    case 'mute': {
      const input = obsName(value.input);
      return input
        ? { type: 'mute', input, mode: oneOf(value.mode, DECK_MUTE_MODES, 'toggle') }
        : null;
    }
    case 'stream':
      return value.mode === 'start' || value.mode === 'stop'
        ? { type: 'stream', mode: value.mode }
        : null;
    case 'source': {
      const scene = obsName(value.scene);
      const source = obsName(value.source);
      return scene && source
        ? { type: 'source', scene, source, mode: oneOf(value.mode, DECK_SOURCE_MODES, 'toggle') }
        : null;
    }
    case 'media': {
      const input = obsName(value.input);
      return input
        ? { type: 'media', input, mode: oneOf(value.mode, DECK_MEDIA_MODES, 'toggle') }
        : null;
    }
    default:
      return null;
  }
}

// ── OBS status (in the overlay's heartbeat) ─────────────────────────────────

export const DECK_OBS_STATES = [
  /** The overlay's link has no OBS part (#obs=…): OBS control is off. */
  'off',
  'connecting',
  'connected',
  /** OBS turned the password down. */
  'auth-failed',
  /** OBS isn't running, or its WebSocket server is off or on another port. */
  'unreachable',
] as const;
export type DeckObsState = (typeof DECK_OBS_STATES)[number];

/**
 * The streaming app the overlay talks to. Streamlabs Desktop is built on OBS
 * but has no OBS WebSocket server; the overlay uses its Remote Control API
 * instead, and the deck only needs to know which name to show.
 */
export const DECK_APPS = ['obs', 'streamlabs'] as const;
export type DeckApp = (typeof DECK_APPS)[number];

/** The app's name as the deck shows it. */
export const deckAppName = (app: DeckApp): string => (app === 'streamlabs' ? 'Streamlabs' : 'OBS');

export const DECK_MEDIA_STATES = ['playing', 'paused', 'stopped', 'ended', 'other'] as const;
export type DeckMediaState = (typeof DECK_MEDIA_STATES)[number];

export interface DeckObsInput {
  name: string;
  muted: boolean;
}
export interface DeckObsMedia {
  name: string;
  state: DeckMediaState;
}
/** A source in a scene, and whether it shows. */
export interface DeckObsItem {
  scene: string;
  source: string;
  id: number;
  enabled: boolean;
}
/** What happened to one press (newest last). */
export interface DeckObsResult {
  id: string;
  ok: boolean;
  message: string;
}

/** What the overlay reports about OBS. */
export interface DeckObsStatus {
  /**
   * Which app this is (OBS or Streamlabs Desktop). Missing when the link has
   * neither part (state "off") and from overlays from before Streamlabs,
   * which only spoke to OBS.
   */
  app?: DeckApp;
  state: DeckObsState;
  /** The program scene. */
  scene: string | null;
  /** In OBS's order (top first). */
  scenes: string[];
  /** Sources that have audio, with their mute state. */
  inputs: DeckObsInput[];
  /** Media sources (video or sound files). */
  media: DeckObsMedia[];
  items: DeckObsItem[];
  streaming: boolean;
  results: DeckObsResult[];
  /** Some lists were cut to fit the heartbeat. */
  truncated?: boolean;
}

export const DECK_OBS_SCENES_MAX = 60;
export const DECK_OBS_INPUTS_MAX = 60;
export const DECK_OBS_MEDIA_MAX = 30;
export const DECK_OBS_ITEMS_MAX = 200;
export const DECK_OBS_RESULTS_MAX = 8;
export const DECK_OBS_MESSAGE_MAX = 200;
/** Most bytes of JSON the OBS part of a heartbeat may take. */
export const DECK_OBS_REPORT_BYTES = 16_000;

export const emptyDeckObsStatus = (state: DeckObsState = 'off'): DeckObsStatus => ({
  state,
  scene: null,
  scenes: [],
  inputs: [],
  media: [],
  items: [],
  streaming: false,
  results: [],
});

function list<T>(value: unknown, max: number, read: (entry: unknown) => T | null): T[] {
  if (!Array.isArray(value)) return [];
  const out: T[] = [];
  for (const entry of value) {
    if (out.length >= max) break;
    const item = read(entry);
    if (item !== null) out.push(item);
  }
  return out;
}

/**
 * The OBS part of a heartbeat or a poll, cleaned: a known state, names cut to
 * size and lists to their caps. Null when it isn't one (an overlay from
 * before the deck).
 */
export function parseDeckObsStatus(value: unknown): DeckObsStatus | null {
  if (!isRecord(value)) return null;
  if (
    typeof value.state !== 'string' ||
    !(DECK_OBS_STATES as readonly string[]).includes(value.state)
  ) {
    return null;
  }
  const state = value.state as DeckObsState;
  const scenes = list(value.scenes, DECK_OBS_SCENES_MAX, obsName);
  const inputs = list(value.inputs, DECK_OBS_INPUTS_MAX, (entry) => {
    if (!isRecord(entry)) return null;
    const name = obsName(entry.name);
    return name ? { name, muted: entry.muted === true } : null;
  });
  const media = list(value.media, DECK_OBS_MEDIA_MAX, (entry) => {
    if (!isRecord(entry)) return null;
    const name = obsName(entry.name);
    return name ? { name, state: oneOf(entry.state, DECK_MEDIA_STATES, 'other') } : null;
  });
  const items = list(value.items, DECK_OBS_ITEMS_MAX, (entry) => {
    if (!isRecord(entry)) return null;
    const scene = obsName(entry.scene);
    const source = obsName(entry.source);
    const id = entry.id;
    if (!scene || !source || typeof id !== 'number' || !Number.isSafeInteger(id) || id < 0)
      return null;
    return { scene, source, id, enabled: entry.enabled === true };
  });
  const results = list(value.results, DECK_OBS_RESULTS_MAX, (entry) => {
    if (!isRecord(entry) || typeof entry.id !== 'string' || !DECK_PRESS_ID.test(entry.id))
      return null;
    const message =
      typeof entry.message === 'string' ? entry.message.trim().slice(0, DECK_OBS_MESSAGE_MAX) : '';
    return { id: entry.id, ok: entry.ok === true, message };
  });
  const connected = state === 'connected';
  const app = oneOf<DeckApp | ''>(value.app, DECK_APPS, '');
  return {
    ...(app ? { app } : {}),
    state,
    // Only a connected OBS has a current scene and lists worth showing.
    scene: connected ? obsName(value.scene) : null,
    scenes: connected ? scenes : [],
    inputs: connected ? inputs : [],
    media: connected ? media : [],
    items: connected ? items : [],
    streaming: connected && value.streaming === true,
    results,
    ...(value.truncated === true ? { truncated: true } : {}),
  };
}

const jsonBytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;

/**
 * The OBS part as the overlay reports it: capped, and cut further (sources in
 * scenes first, then media, inputs and scenes) until its JSON fits in
 * `maxBytes`, so a big scene collection can't push the heartbeat past the
 * API's body limit.
 */
export function deckObsForReport(
  status: DeckObsStatus,
  maxBytes: number = DECK_OBS_REPORT_BYTES,
): DeckObsStatus {
  const capped = parseDeckObsStatus(status) ?? emptyDeckObsStatus();
  let truncated =
    capped.truncated === true ||
    status.scenes.length > capped.scenes.length ||
    status.inputs.length > capped.inputs.length ||
    status.media.length > capped.media.length ||
    status.items.length > capped.items.length;
  const out: DeckObsStatus = { ...capped };
  const shrink = (key: 'items' | 'media' | 'inputs' | 'scenes') => {
    while (out[key].length > 0 && jsonBytes(out) > maxBytes) {
      out[key] = out[key].slice(0, Math.floor(out[key].length / 2)) as never;
      truncated = true;
    }
  };
  shrink('items');
  shrink('media');
  shrink('inputs');
  shrink('scenes');
  if (truncated) out.truncated = true;
  else delete out.truncated;
  return out;
}

// ── The overlay link's OBS part ─────────────────────────────────────────────

/** OBS WebSocket's default port. */
export const OBS_DEFAULT_PORT = 4455;

/**
 * The fragment that turns on OBS control in the Bonk overlay link:
 * "#obs=<password>" (empty for OBS without a password), with "&obsport=" when
 * the port isn't 4455. Browsers never send a fragment to the server, so the
 * password stays between the streamer's dashboard tab, her clipboard and OBS.
 */
export function deckObsLinkHash(password: string, port: number = OBS_DEFAULT_PORT): string {
  const safePort = Number.isInteger(port) && port >= 1 && port <= 65535 ? port : OBS_DEFAULT_PORT;
  return `#obs=${encodeURIComponent(password)}${safePort === OBS_DEFAULT_PORT ? '' : `&obsport=${safePort}`}`;
}

/** The OBS part of an overlay link's fragment, or null when OBS control isn't set up. */
export function readDeckObsHash(hash: string): { password: string; port: number } | null {
  const text = hash.startsWith('#') ? hash.slice(1) : hash;
  if (!text) return null;
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(text);
  } catch {
    return null;
  }
  const password = params.get('obs');
  if (password === null) return null;
  const rawPort = params.get('obsport');
  const port = rawPort === null ? OBS_DEFAULT_PORT : Number(rawPort);
  return {
    password,
    port: Number.isInteger(port) && port >= 1 && port <= 65535 ? port : OBS_DEFAULT_PORT,
  };
}

// ── The overlay link's Streamlabs part ──────────────────────────────────────

/** Streamlabs Desktop's Remote Control API port. */
export const STREAMLABS_DEFAULT_PORT = 59650;

/**
 * The fragment that turns on Streamlabs Desktop control in the Bonk overlay
 * link: "#slobs=<API token>", with "&slport=" when the port isn't 59650.
 * Like the OBS password it stays in the fragment, which browsers never send,
 * so the token never reaches the dashboard's server.
 */
export function deckStreamlabsLinkHash(
  token: string,
  port: number = STREAMLABS_DEFAULT_PORT,
): string {
  const safePort =
    Number.isInteger(port) && port >= 1 && port <= 65535 ? port : STREAMLABS_DEFAULT_PORT;
  return `#slobs=${encodeURIComponent(token)}${safePort === STREAMLABS_DEFAULT_PORT ? '' : `&slport=${safePort}`}`;
}

/**
 * The Streamlabs part of an overlay link's fragment, or null when Streamlabs
 * control isn't set up. An empty token is kept (Streamlabs will turn it down,
 * and the deck says so) rather than quietly switching control off.
 */
export function readDeckStreamlabsHash(hash: string): { token: string; port: number } | null {
  const text = hash.startsWith('#') ? hash.slice(1) : hash;
  if (!text) return null;
  let params: URLSearchParams;
  try {
    params = new URLSearchParams(text);
  } catch {
    return null;
  }
  const token = params.get('slobs');
  if (token === null) return null;
  const rawPort = params.get('slport');
  const port = rawPort === null ? STREAMLABS_DEFAULT_PORT : Number(rawPort);
  return {
    token: token.trim(),
    port: Number.isInteger(port) && port >= 1 && port <= 65535 ? port : STREAMLABS_DEFAULT_PORT,
  };
}
