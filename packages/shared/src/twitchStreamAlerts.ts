/**
 * Stream Alerts and the Raid Party: on-screen alerts when the channel reaches
 * a follower, sub or bit goal (its own or one set on Twitch), optional alerts
 * for single follows, subs, gifts, cheers and raids, and a party with music,
 * pictures and on-screen lights when someone raids.
 *
 * The bot counts and pushes small events into a short Redis list; one OBS
 * browser source (/overlay/alerts/<key>) polls for them and plays them from
 * one queue. The dashboard's test buttons push too.
 *
 * This file is the contract between them: limits, option lists, Redis keys,
 * the event shapes, the template renderer and the pure helpers (milestones,
 * variant picking, strobe safety). No zod here and no runtime import of the
 * config schema (which imports this); the zod schemas and the event reader
 * live in ./config/twitchStreamAlerts.
 */
import type { RaidPartyConfig, StreamAlertDesign } from './config/twitchStreamAlerts';
import { BONK_PUSH_LUA, type BonkRedis } from './twitchBonk';
import { rewardAlertText } from './twitchRewardAlerts';

// ── Limits ──────────────────────────────────────────────────────────────────

/** Alerts (goal, Twitch goal and event alerts together) per server. */
export const STREAM_ALERTS_MAX = 40;
/** How long an alert stays up, in seconds ("until the video ends" is capped at max too). */
export const STREAM_ALERT_SECONDS = { min: 2, max: 60, default: 8 } as const;
export const STREAM_ALERT_TITLE_MAX = 120;
export const STREAM_ALERT_MESSAGE_MAX = 240;
/** An alert's name on the dashboard. */
export const STREAM_ALERT_NAME_MAX = 40;
/** A goal's target, and an event alert's minimum amount. */
export const STREAM_ALERT_TARGET_MAX = 10_000_000;
/** Colours the overlay can use as is: "#" and six hex digits. */
export const STREAM_ALERT_COLOR = /^#[0-9a-fA-F]{6}$/;
/** Extra effect colours per alert. */
export const STREAM_ALERT_EFFECT_COLORS_MAX = 6;
/** Alert ids (and party picture ids): what the dashboard makes, kept short and URL-safe. */
export const STREAM_ALERT_ID = /^[A-Za-z0-9_-]{1,40}$/;

export const RAID_PARTY = {
  secondsMin: 5,
  secondsMax: 300,
  secondsDefault: 30,
  tracksMax: 5,
  itemsMax: 12,
  /** Frogs dancing along the bottom: the raider and up to six friends. */
  frogsMax: 7,
  frogsDefault: 3,
  cooldownMin: 0,
  cooldownMax: 3600,
  cooldownDefault: 120,
  minViewersMax: 100_000,
  minViewersDefault: 1,
  fadeMsMax: 5000,
  startAtMax: 600,
  /** The overlay pushes the party event's "running" flag for duration + this. */
  runningGraceSeconds: 10,
  /** Music drops to this share of its volume while an alert's sound plays. */
  duckLevel: 0.3,
} as const;

// ── Photosensitivity (WCAG 2.3.1: no more than three flashes in any second) ─

export const STROBE_MIN_HZ = 0.5;
export const STROBE_MAX_HZ = 3;
export const STROBE_DEFAULT_HZ = 2;
/** At least this long between two flash onsets, whatever a config says (1000 / 3, rounded up). */
export const STROBE_MIN_GAP_MS = 334;
/** The strobe's strongest intensity, in percent. */
export const STROBE_MAX_INTENSITY = 60;
/** The strongest a full-screen strobe may be (never above STROBE_MAX_INTENSITY). */
export const STROBE_FULL_MAX_INTENSITY = 60;
/** A full-screen colour cycle never goes round faster than this. */
export const LIGHT_COLOR_CYCLE_MIN_MS = 2000;
/** Beams and spotlights turn at most this many times a second. */
export const LIGHT_MAX_ROTATIONS_PER_SECOND = 0.5;
/** Light layers at 100 % intensity are this opaque, so the stream stays visible. */
export const LIGHT_MAX_OPACITY = 0.6;
/** Confetti particles on screen at once. */
export const LIGHT_CONFETTI_MAX_PARTICLES = 300;

/** The words shown before strobe can be switched on (ticked each time, never stored). */
export const STROBE_WARNING =
  'Flashing lights can trigger seizures for some viewers. Strobe is limited to 3 flashes a second. Consider leaving it off.';

// ── Option lists ────────────────────────────────────────────────────────────

export const STREAM_ALERT_LAYOUTS = [
  'stack-image-top',
  'stack-image-bottom',
  'side-image-left',
  'side-image-right',
  'text-over-image',
  'image-only',
  'text-only',
] as const;
export type StreamAlertLayout = (typeof STREAM_ALERT_LAYOUTS)[number];

/** Fonts the overlay ships (self-hosted with next/font, so the CSP allows them). */
export const STREAM_ALERT_FONTS = [
  'fredoka',
  'bangers',
  'luckiest-guy',
  'press-start-2p',
  'bebas-neue',
  'nunito',
  'system',
] as const;
export type StreamAlertFont = (typeof STREAM_ALERT_FONTS)[number];
export const STREAM_ALERT_FONT_LABELS: Record<StreamAlertFont, string> = {
  fredoka: 'Fredoka',
  bangers: 'Bangers',
  'luckiest-guy': 'Luckiest Guy',
  'press-start-2p': 'Press Start 2P',
  'bebas-neue': 'Bebas Neue',
  nunito: 'Nunito',
  system: 'System',
};

/** How an alert comes in and goes out. */
export const STREAM_ALERT_ANIMATIONS = [
  'fade',
  'slide-up',
  'slide-down',
  'slide-left',
  'slide-right',
  'zoom',
  'pop',
  'bounce',
  'drop',
  'spin',
  'flip',
  'none',
] as const;
export type StreamAlertAnimation = (typeof STREAM_ALERT_ANIMATIONS)[number];

/** What an alert does while it's up. */
export const STREAM_ALERT_IDLE_ANIMATIONS = ['none', 'float', 'pulse', 'wiggle', 'shake'] as const;
export type StreamAlertIdleAnimation = (typeof STREAM_ALERT_IDLE_ANIMATIONS)[number];

export const STREAM_ALERT_EFFECTS = [
  'none',
  'confetti',
  'sparkles',
  'glow',
  'shake-screen',
] as const;
export type StreamAlertEffect = (typeof STREAM_ALERT_EFFECTS)[number];

export const STREAM_ALERT_BACKDROPS = ['none', 'card', 'pill', 'glass'] as const;
export type StreamAlertBackdrop = (typeof STREAM_ALERT_BACKDROPS)[number];

export const STREAM_ALERT_OUTLINES = ['none', 'thin', 'thick'] as const;
export type StreamAlertOutline = (typeof STREAM_ALERT_OUTLINES)[number];

export const STREAM_ALERT_ALIGNS = ['left', 'center', 'right'] as const;
export type StreamAlertAlign = (typeof STREAM_ALERT_ALIGNS)[number];

export const STREAM_ALERT_WEIGHTS = [400, 600, 800] as const;
export type StreamAlertWeight = (typeof STREAM_ALERT_WEIGHTS)[number];

/** "fixed": the set seconds. "media": until the video or sound ends (capped at the max seconds). */
export const STREAM_ALERT_DURATION_MODES = ['fixed', 'media'] as const;
export type StreamAlertDurationMode = (typeof STREAM_ALERT_DURATION_MODES)[number];

/** What a dashboard goal counts. */
export const STREAM_ALERT_METRICS = ['followers', 'subs', 'bits'] as const;
export type StreamAlertMetric = (typeof STREAM_ALERT_METRICS)[number];
export const STREAM_ALERT_METRIC_LABELS: Record<StreamAlertMetric, string> = {
  followers: 'followers',
  subs: 'subs',
  bits: 'bits',
};

/**
 * Where a dashboard goal counts from. "stream": this stream (starts again
 * every stream). "total": the channel's all-time number from Twitch (followers
 * and subs only). "since": from a moment the streamer picks.
 */
export const STREAM_GOAL_SCOPES = ['stream', 'total', 'since'] as const;
export type StreamGoalScope = (typeof STREAM_GOAL_SCOPES)[number];

/** "once": at the target. "every": at each multiple of it. */
export const STREAM_GOAL_MODES = ['once', 'every'] as const;
export type StreamGoalMode = (typeof STREAM_GOAL_MODES)[number];

/** How subs count toward a goal: one each, or Twitch's sub points (tier 1 = 1, 2 = 2, 3 = 6). */
export const STREAM_GOAL_SUB_UNITS = ['count', 'points'] as const;
export type StreamGoalSubUnit = (typeof STREAM_GOAL_SUB_UNITS)[number];

/** Events that can have their own alert. */
export const STREAM_ALERT_EVENTS = [
  'follow',
  'sub',
  'resub',
  'giftsub',
  'giftbomb',
  'bits',
  'raid',
] as const;
export type StreamAlertEventName = (typeof STREAM_ALERT_EVENTS)[number];
export const STREAM_ALERT_EVENT_LABELS: Record<StreamAlertEventName, string> = {
  follow: 'Follow',
  sub: 'New sub',
  resub: 'Resub',
  giftsub: 'Gift sub',
  giftbomb: 'Gift bomb',
  bits: 'Bits',
  raid: 'Raid',
};
/** What an event alert's minimum is measured in (none: follows have no amount). */
export const STREAM_ALERT_EVENT_AMOUNTS: Record<StreamAlertEventName, string | null> = {
  follow: null,
  sub: null,
  resub: 'months',
  giftsub: null,
  giftbomb: 'gifts',
  bits: 'bits',
  raid: 'viewers',
};

/**
 * Twitch Creator Goal types. EventSub's channel.goal.* calls the follower
 * goal "follow" and Helix's GET /goals calls it "follower", so both are known.
 * (Checked against dev.twitch.tv, December 2026.)
 */
export const TWITCH_GOAL_TYPES = [
  'follow',
  'follower',
  'subscription',
  'subscription_count',
  'new_subscription',
  'new_subscription_count',
  'new_bit',
  'new_cheerer',
] as const;
export type TwitchGoalType = (typeof TWITCH_GOAL_TYPES)[number];
export const TWITCH_GOAL_TYPE_LABELS: Record<TwitchGoalType, string> = {
  follow: 'Follower goal',
  follower: 'Follower goal',
  subscription: 'Sub points goal',
  subscription_count: 'Sub goal',
  new_subscription: 'New sub points goal',
  new_subscription_count: 'New sub goal',
  new_bit: 'Bits goal',
  new_cheerer: 'Cheerer goal',
};

/** Which of our metrics a Twitch goal type is, or null for a type we don't know. */
export function twitchGoalMetric(type: string): StreamAlertMetric | null {
  switch (type) {
    case 'follow':
    case 'follower':
      return 'followers';
    case 'subscription':
    case 'subscription_count':
    case 'new_subscription':
    case 'new_subscription_count':
      return 'subs';
    case 'new_bit':
    case 'new_cheerer':
      return 'bits';
    default:
      return null;
  }
}

/** The Twitch goal types of one metric (both follower spellings for followers). */
export function twitchGoalTypesForMetric(metric: StreamAlertMetric): TwitchGoalType[] {
  return TWITCH_GOAL_TYPES.filter((type) => twitchGoalMetric(type) === metric);
}

/** What a Raid Party picture does. */
export const RAID_PARTY_ITEM_ANIMATIONS = [
  'none',
  'bounce',
  'spin',
  'float',
  'pulse',
  'wiggle',
  'rain',
  'dvd',
  'orbit',
] as const;
export type RaidPartyItemAnimation = (typeof RAID_PARTY_ITEM_ANIMATIONS)[number];

/** Behind or in front of the lights. */
export const RAID_PARTY_ITEM_LAYERS = ['back', 'front'] as const;
export type RaidPartyItemLayer = (typeof RAID_PARTY_ITEM_LAYERS)[number];

export const RAID_PARTY_TRACK_PICKS = ['first', 'random'] as const;
export type RaidPartyTrackPick = (typeof RAID_PARTY_TRACK_PICKS)[number];

/** "wait": alerts are held until the party ends. "show": alerts play on top of it. */
export const RAID_PARTY_ALERT_MODES = ['wait', 'show'] as const;
export type RaidPartyAlertMode = (typeof RAID_PARTY_ALERT_MODES)[number];

/** On-screen lights. */
export const LIGHT_EFFECTS = [
  'colorCycle',
  'edgeGlow',
  'beams',
  'spotlights',
  'strobe',
  'confetti',
  'sparkles',
] as const;
export type LightEffect = (typeof LIGHT_EFFECTS)[number];
export const LIGHT_EFFECT_LABELS: Record<LightEffect, string> = {
  colorCycle: 'Colour wash',
  edgeGlow: 'Edge glow',
  beams: 'Disco beams',
  spotlights: 'Spotlights',
  strobe: 'Strobe',
  confetti: 'Confetti',
  sparkles: 'Sparkles',
};
/** Edge glow by default, so the face cam stays clear. */
export const LIGHT_EFFECTS_DEFAULT: readonly LightEffect[] = ['edgeGlow', 'beams', 'confetti'];

/** "edges": lights stay round the frame. "full": over the whole screen. */
export const LIGHT_COVERAGES = ['edges', 'full'] as const;
export type LightCoverage = (typeof LIGHT_COVERAGES)[number];

/** Palette presets ("rainbow" is its own value: a full hue cycle). */
export const LIGHT_PALETTES = {
  rainbow: {
    label: 'Rainbow',
    colors: ['#FF3B3B', '#FF9F1C', '#FFE14D', '#3DDC84', '#3BA9FF', '#9B5CFF'],
  },
  'frog-pond': { label: 'Frog Pond', colors: ['#5FCF86', '#A6F28B', '#2E8B57', '#F2E86D'] },
  neon: { label: 'Neon', colors: ['#FF2BD6', '#00F0FF', '#9147FF', '#39FF14'] },
  sunset: { label: 'Sunset', colors: ['#FF5E62', '#FF9966', '#FFC371', '#C86DD7'] },
  ice: { label: 'Ice', colors: ['#A0E9FF', '#CDF5FD', '#89CFF3', '#FFFFFF'] },
} as const satisfies Record<string, { label: string; colors: readonly string[] }>;
export type LightPaletteName = keyof typeof LIGHT_PALETTES;

/** A palette's colours: "rainbow" (or anything unusable) gives the rainbow preset. */
export function lightPaletteColors(
  palette: 'rainbow' | readonly string[] | null | undefined,
): string[] {
  if (Array.isArray(palette)) {
    const colors = palette.filter(
      (color): color is string => typeof color === 'string' && STREAM_ALERT_COLOR.test(color),
    );
    if (colors.length >= 2) return colors.map((color) => color.toUpperCase());
  }
  return [...LIGHT_PALETTES.rainbow.colors];
}

// ── Media paths ─────────────────────────────────────────────────────────────

const VISUAL_PATH = /^\/media\/[a-z0-9]{20,40}\.(png|jpg|gif|webp|webm)$/;
const SOUND_PATH = /^\/media\/[a-z0-9]{20,40}\.(mp3|ogg|wav)$/;

/** The path part of a /media/ address pasted with or without the host. */
function mediaPathOf(value: string): string | null {
  let path = value.trim();
  if (!path) return null;
  if (/^https?:\/\//i.test(path)) {
    try {
      path = new URL(path).pathname;
    } catch {
      return null;
    }
  }
  return path;
}

/**
 * A picture or video uploaded here (/media/<id>.png|jpg|gif|webp|webm), with
 * the host stripped, or null. Anything else would be blocked by the overlay's
 * Content-Security-Policy, so the schema refuses it too.
 */
export function streamAlertVisualPath(value: string): string | null {
  const path = mediaPathOf(value);
  return path && VISUAL_PATH.test(path) ? path : null;
}

/** A sound or music file uploaded here (/media/<id>.mp3|ogg|wav), with the host stripped, or null. */
export function streamAlertSoundPath(value: string): string | null {
  const path = mediaPathOf(value);
  return path && SOUND_PATH.test(path) ? path : null;
}

/** Whether a visual path is a video (played with <video>) rather than a picture. */
export function isStreamAlertVideo(path: string | null | undefined): boolean {
  return typeof path === 'string' && path.endsWith('.webm');
}

/** Raider avatars are only kept from Twitch's image host (already allowed by the CSP). */
export const STREAM_ALERT_AVATAR_PREFIX = 'https://static-cdn.jtvnw.net/';

/** The avatar URL when it's on Twitch's image host, else null. */
export function streamAlertAvatar(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const url = value.trim();
  if (!url.startsWith(STREAM_ALERT_AVATAR_PREFIX) || url.length > 300) return null;
  return /[\s"'()<>\\]/.test(url) ? null : url;
}

// ── Template variables ($(var), one pass) ───────────────────────────────────

export const STREAM_ALERT_VARS = [
  'goal',
  'metric',
  'count',
  'target',
  'next',
  'name',
  'amount',
  'recipient',
  'tier',
  'months',
  'streak',
  'message',
  'raider',
  'viewers',
] as const;
export type StreamAlertVarName = (typeof STREAM_ALERT_VARS)[number];
export type StreamAlertVars = Partial<Record<StreamAlertVarName, string | number>>;

/** What each kind of alert can say. */
export const STREAM_ALERT_VARS_BY_KIND: Record<
  'goal' | 'twitch-goal' | 'party' | StreamAlertEventName,
  readonly StreamAlertVarName[]
> = {
  goal: ['goal', 'metric', 'count', 'target', 'next', 'name', 'amount'],
  'twitch-goal': ['goal', 'count', 'target', 'metric'],
  follow: ['name'],
  sub: ['name', 'tier', 'months', 'streak'],
  resub: ['name', 'tier', 'months', 'streak'],
  giftsub: ['name', 'recipient', 'tier'],
  giftbomb: ['name', 'amount', 'tier'],
  bits: ['name', 'amount', 'message'],
  raid: ['raider', 'name', 'viewers'],
  party: ['raider', 'name', 'viewers'],
};

/** Longest value per variable (names as Twitch's 25, a cheer's message 200). */
const VAR_MAX: Record<StreamAlertVarName, number> = {
  goal: 120,
  metric: 12,
  count: 16,
  target: 16,
  next: 16,
  name: 25,
  amount: 16,
  recipient: 25,
  tier: 12,
  months: 8,
  streak: 8,
  message: 200,
  raider: 25,
  viewers: 12,
};

/**
 * Variables a live event may simply not have: a cheer or power-up with no
 * words, a resub with no streak shared, a goal that plays once (no next
 * milestone). With no value they show as nothing,
 * not as "$(message)" on stream. Every other variable without a value is
 * left as written, so a typo stays visible in the editor's preview.
 */
export const STREAM_ALERT_OPTIONAL_VARS: readonly StreamAlertVarName[] = [
  'message',
  'streak',
  'next',
];

function isVarName(name: string): name is StreamAlertVarName {
  return (STREAM_ALERT_VARS as readonly string[]).includes(name);
}

/**
 * One variable's value made safe for the overlay: numbers kept as whole
 * numbers, text stripped of control, zero-width and direction characters and
 * cut to the variable's limit. Null when there's nothing usable.
 */
export function streamAlertVar(name: StreamAlertVarName, value: unknown): string | number | null {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    return Math.max(-1e12, Math.min(1e12, Math.trunc(value)));
  }
  const text = rewardAlertText(value, VAR_MAX[name]);
  return text || null;
}

/** Every known variable in `raw`, cleaned (unknown names and unusable values are dropped). */
export function streamAlertVars(raw: unknown): StreamAlertVars {
  const vars: StreamAlertVars = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return vars;
  for (const [name, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!isVarName(name)) continue;
    const clean = streamAlertVar(name, value);
    if (clean !== null) vars[name] = clean;
  }
  return vars;
}

/** A piece of rendered alert text; `highlight` marks a variable's value. */
export interface StreamAlertSegment {
  text: string;
  highlight: boolean;
}

/** How numbers are shown in alert text ("1,000"). */
export function formatStreamAlertNumber(value: number): string {
  return Math.trunc(value).toLocaleString('en-US');
}

const TEMPLATE_VAR = /\$\(([a-zA-Z]+)\)/g;

/**
 * An alert's text with its variables filled in, as plain and highlighted
 * pieces. One pass over the template only, so a viewer's name or message that
 * itself contains "$(...)" is never expanded. An unknown variable, or one with
 * no value, is left as written, except the optional ones
 * (STREAM_ALERT_OPTIONAL_VARS), which show as nothing. The renderer shows
 * highlighted pieces in the design's highlight colour; React escapes them, so
 * text can't become HTML.
 */
export function renderStreamAlertTemplate(
  template: string,
  vars: StreamAlertVars | Readonly<Record<string, string | number>>,
): StreamAlertSegment[] {
  const segments: StreamAlertSegment[] = [];
  const push = (text: string, highlight: boolean): void => {
    if (!text) return;
    const last = segments[segments.length - 1];
    if (last && last.highlight === highlight && !highlight) last.text += text;
    else segments.push({ text, highlight });
  };
  let index = 0;
  for (const match of template.matchAll(TEMPLATE_VAR)) {
    const start = match.index ?? 0;
    push(template.slice(index, start), false);
    const name = (match[1] ?? '').toLowerCase();
    const value = isVarName(name) ? (vars as Record<string, unknown>)[name] : undefined;
    if (typeof value === 'number' && Number.isFinite(value)) {
      push(formatStreamAlertNumber(value), true);
    } else if (typeof value === 'string' && value) {
      push(value, true);
    } else if ((STREAM_ALERT_OPTIONAL_VARS as readonly string[]).includes(name)) {
      // Nothing to show: drop it.
    } else {
      push(match[0], false);
    }
    index = start + match[0].length;
  }
  push(template.slice(index), false);
  return segments;
}

/** The same, as one plain string (logs, screen readers, test assertions). */
export function streamAlertTemplateText(
  template: string,
  vars: StreamAlertVars | Readonly<Record<string, string | number>>,
): string {
  return renderStreamAlertTemplate(template, vars)
    .map((segment) => segment.text)
    .join('');
}

/** "Tier 1", "Tier 2", "Tier 3" or "Prime" from EventSub's tier ("1000"…) and Prime flag. */
export function streamAlertTierLabel(tier: unknown, isPrime = false): string {
  if (isPrime) return 'Prime';
  if (tier === '2000' || tier === 2000 || tier === 2) return 'Tier 2';
  if (tier === '3000' || tier === 3000 || tier === 3) return 'Tier 3';
  return 'Tier 1';
}

/** A sub's points, the way Twitch's own sub goals count them (Prime counts as tier 1). */
export function streamAlertSubPoints(tier: unknown, isPrime = false): number {
  if (isPrime) return 1;
  if (tier === '2000' || tier === 2000 || tier === 2) return 2;
  if (tier === '3000' || tier === 3000 || tier === 3) return 6;
  return 1;
}

// ── Goals and variants ──────────────────────────────────────────────────────

/** Most milestones crossedMilestones returns (the highest ones), so a huge gift bomb stays cheap. */
export const STREAM_GOAL_MILESTONES_MAX = 50;

/**
 * The milestones a count went past, lowest first: every m with old < m <= now.
 * "once": just the target. "every": each multiple of the target (only the
 * highest STREAM_GOAL_MILESTONES_MAX). Nothing when the count didn't go up or
 * the target isn't a positive whole number.
 */
export function crossedMilestones(
  old: number,
  now: number,
  target: number,
  mode: StreamGoalMode,
): number[] {
  if (!Number.isFinite(old) || !Number.isFinite(now) || !Number.isFinite(target)) return [];
  const step = Math.trunc(target);
  if (step < 1 || now <= old) return [];
  if (mode === 'once') return old < step && step <= now ? [step] : [];
  const first = (Math.floor(old / step) + 1) * step;
  const last = Math.floor(now / step) * step;
  if (first > last) return [];
  const count = Math.min(STREAM_GOAL_MILESTONES_MAX, (last - first) / step + 1);
  const milestones: number[] = [];
  for (let i = count - 1; i >= 0; i -= 1) milestones.push(last - i * step);
  return milestones;
}

/** The next milestone above `count` ("every" mode's $(next)), or null once a "once" goal is passed. */
export function nextMilestone(count: number, target: number, mode: StreamGoalMode): number | null {
  const step = Math.trunc(target);
  if (!Number.isFinite(count) || step < 1) return null;
  if (mode === 'once') return count < step ? step : null;
  return (Math.floor(count / step) + 1) * step;
}

/** The part of an alert pickEventAlert reads. */
export interface StreamAlertPickable {
  id: string;
  enabled: boolean;
  trigger: { type: string; event?: string; min?: number };
}

/**
 * Which event alert plays for an event: among the switched-on alerts for that
 * event, the one with the highest minimum the amount reaches. Ties go to the
 * one earlier in the list. Null when none fits.
 */
export function pickEventAlert<T extends StreamAlertPickable>(
  alerts: readonly T[],
  event: StreamAlertEventName,
  amount: number,
): T | null {
  const value = Number.isFinite(amount) ? amount : 0;
  let best: T | null = null;
  let bestMin = -1;
  for (const alert of alerts) {
    if (!alert.enabled || alert.trigger.type !== 'event' || alert.trigger.event !== event) continue;
    const min = alert.trigger.min ?? 0;
    if (min > value || min <= bestMin) continue;
    best = alert;
    bestMin = min;
  }
  return best;
}

/** Overlay queue priority: party 3 > goals 2 > subs, gifts, bits and raids 1 > follows 0. */
export const STREAM_ALERT_PARTY_PRIORITY = 3;
export type StreamAlertPriority = 0 | 1 | 2;

export function streamAlertPriority(
  trigger: StreamAlertTriggerType,
  event?: StreamAlertEventName,
): StreamAlertPriority {
  if (trigger === 'goal' || trigger === 'twitch-goal') return 2;
  return event === 'follow' ? 0 : 1;
}

// ── Lights safety ───────────────────────────────────────────────────────────

/** A strobe as the renderer may play it. */
export interface SafeStrobe {
  enabled: boolean;
  /** Flashes a second, STROBE_MIN_HZ to STROBE_MAX_HZ. */
  hz: number;
  /** Time between flash onsets, never under STROBE_MIN_GAP_MS. */
  periodMs: number;
  /** "#RRGGBB", toned down when it was a saturated red. */
  color: string;
  /** 0 to STROBE_MAX_INTENSITY. */
  intensity: number;
  /** The colour was a saturated red and was made paler (the dashboard says so). */
  redToned: boolean;
}

/**
 * Whether a colour is a saturated red in WCAG's sense (red makes up 80 % or
 * more of R + G + B), the kind of flash that is riskiest.
 */
export function isSaturatedRed(color: string): boolean {
  if (!STREAM_ALERT_COLOR.test(color)) return false;
  const r = parseInt(color.slice(1, 3), 16);
  const g = parseInt(color.slice(3, 5), 16);
  const b = parseInt(color.slice(5, 7), 16);
  const sum = r + g + b;
  return sum > 0 && r / sum >= 0.8;
}

function toneDownRed(color: string): string {
  const r = parseInt(color.slice(1, 3), 16);
  const g = parseInt(color.slice(3, 5), 16);
  const b = parseInt(color.slice(5, 7), 16);
  // Lift green and blue until red is under 80 % of the sum (at 0.15 × red it's about 77 %).
  const lift = Math.ceil(r * 0.15);
  const hex = (n: number) => Math.min(255, Math.max(0, n)).toString(16).padStart(2, '0');
  return `#${hex(r)}${hex(Math.max(g, lift))}${hex(Math.max(b, lift))}`.toUpperCase();
}

/**
 * The strobe kept safe whatever a config says (hand-edited or imported ones
 * too): at most STROBE_MAX_HZ, at least STROBE_MIN_GAP_MS between onsets,
 * intensity at most STROBE_MAX_INTENSITY, and no saturated red.
 */
export function safeStrobe(
  strobe:
    { enabled?: unknown; hz?: unknown; color?: unknown; intensity?: unknown } | null | undefined,
  coverage: LightCoverage = 'edges',
): SafeStrobe {
  const raw = strobe ?? {};
  const hzIn = typeof raw.hz === 'number' && Number.isFinite(raw.hz) ? raw.hz : STROBE_DEFAULT_HZ;
  const hz = Math.min(STROBE_MAX_HZ, Math.max(STROBE_MIN_HZ, hzIn));
  const periodMs = Math.max(STROBE_MIN_GAP_MS, Math.ceil(1000 / hz));
  const intensityIn =
    typeof raw.intensity === 'number' && Number.isFinite(raw.intensity) ? raw.intensity : 40;
  const cap = coverage === 'full' ? STROBE_FULL_MAX_INTENSITY : STROBE_MAX_INTENSITY;
  const intensity = Math.min(cap, Math.max(0, Math.round(intensityIn)));
  const colorIn =
    typeof raw.color === 'string' && STREAM_ALERT_COLOR.test(raw.color)
      ? raw.color.toUpperCase()
      : '#FFFFFF';
  const redToned = isSaturatedRed(colorIn);
  return {
    enabled: raw.enabled === true,
    hz,
    periodMs,
    color: redToned ? toneDownRed(colorIn) : colorIn,
    intensity,
    redToned,
  };
}

// ── Events ──────────────────────────────────────────────────────────────────

/** "live": from the bot. "test": a dashboard test (may carry its design). "manual": Start party now. */
export const STREAM_ALERT_SOURCES = ['live', 'test', 'manual'] as const;
export type StreamAlertSource = (typeof STREAM_ALERT_SOURCES)[number];

export const STREAM_ALERT_TRIGGER_TYPES = ['goal', 'twitch-goal', 'event'] as const;
export type StreamAlertTriggerType = (typeof STREAM_ALERT_TRIGGER_TYPES)[number];

export const STREAM_ALERT_CONTROLS = ['stop-party', 'skip', 'clear'] as const;
export type StreamAlertControl = (typeof STREAM_ALERT_CONTROLS)[number];

export interface StreamAlertRaider {
  /** Display name. */
  name: string;
  /** Login name ('' when unknown, e.g. a manual party). */
  login: string;
  /** Profile picture on static-cdn.jtvnw.net, or null. */
  avatar: string | null;
}

export interface StreamAlertAlertEvent {
  type: 'alert';
  /** Unique per event; the overlay skips repeats. */
  id: string;
  source: StreamAlertSource;
  /** The alert in settings to play (a test may name one that isn't saved yet). */
  alertId: string;
  trigger: StreamAlertTriggerType;
  /** Which event fired an event alert (sets the follow priority). */
  event?: StreamAlertEventName;
  priority: StreamAlertPriority;
  vars: StreamAlertVars;
  /** Tests only: the unsaved design from the editor. */
  design?: StreamAlertDesign;
}

export interface StreamAlertPartyEvent {
  type: 'party';
  id: string;
  source: StreamAlertSource;
  raider: StreamAlertRaider;
  viewers: number;
  /** Tests only: the unsaved party from the editor. */
  party?: RaidPartyConfig;
}

export interface StreamAlertControlEvent {
  type: 'control';
  id: string;
  action: StreamAlertControl;
}

export type StreamAlertEventBody =
  StreamAlertAlertEvent | StreamAlertPartyEvent | StreamAlertControlEvent;
export type StreamAlertEvent = StreamAlertEventBody & {
  /** Increasing per channel; the overlay asks for events after the last one it saw. */
  seq: number;
  /** When it was pushed (ms). */
  at: number;
};

// ── Overlay delivery ────────────────────────────────────────────────────────

/** Events kept per channel. */
export const STREAM_ALERTS_KEPT = 30;
/** Seconds the event list lives after the last push. */
export const STREAM_ALERTS_LIST_TTL_SECONDS = 600;
/** Alerts older than this are skipped (the overlay was closed or reconnecting). */
export const STREAM_ALERT_MAX_AGE_MS = 90_000;
/** Parties and controls go stale sooner: a party starting 30 s late looks broken. */
export const STREAM_ALERT_PARTY_MAX_AGE_MS = 30_000;
export const STREAM_ALERTS_POLL_MS = 1000;
/** Seconds the overlay's heartbeat lasts (refreshed on every poll). */
export const STREAM_ALERTS_OVERLAY_TTL_SECONDS = 30;
/** The browser source's size; designs are laid out on this canvas. */
export const STREAM_ALERTS_SOURCE_SIZE = { width: 1920, height: 1080 } as const;
/** Media paths sent to the overlay for preloading. */
export const STREAM_ALERTS_PRELOAD_MAX = 60;
/** The poll body's size cap. */
export const STREAM_ALERTS_POLL_BODY_MAX = 1024;
/** Event alerts per server per flood window (goal alerts and parties don't count). */
export const STREAM_ALERTS_FLOOD_MAX = 20;
export const STREAM_ALERTS_FLOOD_SECONDS = 30;
/** Dashboard tests, Start and Stop: one at a time per server. */
export const STREAM_ALERTS_TEST_THROTTLE_MS = 1500;
/** Skip presses this close together are one press: the overlay only looks once a second. */
export const STREAM_ALERTS_SKIP_THROTTLE_MS = 1000;
/** Shown when an action pushes but no overlay is open. */
export const STREAM_ALERTS_NOT_OPEN_NOTE =
  'Sent, but the Stream Alerts overlay isn’t open in OBS. Add it as a Browser Source to see it.';

// ── Redis ───────────────────────────────────────────────────────────────────

const DAY = 86_400;
/** Key lifetimes, in seconds. */
export const STREAM_ALERT_TTL = {
  /** Counters and fired marks of a stream window. */
  streamWindow: 3 * DAY,
  /** Counters and fired marks of "since" and "total" windows (so unfollow churn never repeats one). */
  longWindow: 400 * DAY,
  /** Cached Helix totals. */
  total: 7 * DAY,
  /** Helix total polling: while live, and offline. */
  polledLive: 5 * 60,
  polledOffline: 30 * 60,
  /** A Twitch goal's fired mark. */
  twitchGoal: 30 * DAY,
  /** Event dedupe, and raid dedupe. */
  seen: 3600,
  seenRaid: 600,
  /** A follower counted once per 30 days. */
  follow: 30 * DAY,
} as const;

export const streamAlertsEventsKey = (guildId: string) => `twitchalerts:events:${guildId}`;
export const streamAlertsSeqKey = (guildId: string) => `twitchalerts:seq:${guildId}`;
/** The overlay's heartbeat ('1'). */
export const streamAlertsOverlayKey = (guildId: string) => `twitchalerts:overlay:${guildId}`;
/** Dashboard test, Start and Stop throttle (NX, STREAM_ALERTS_TEST_THROTTLE_MS). */
export const streamAlertsTestKey = (guildId: string) => `twitchalerts:test:${guildId}`;
/** Taken by a Skip press (NX, STREAM_ALERTS_SKIP_THROTTLE_MS). */
export const streamAlertsSkipKey = (guildId: string) => `twitchalerts:skip:${guildId}`;
/** The party cooldown (NX, cooldownSeconds). */
export const raidPartyCooldownKey = (guildId: string) => `twitchalerts:partycool:${guildId}`;
/** The running party's event id, for duration + RAID_PARTY.runningGraceSeconds. */
export const raidPartyRunningKey = (guildId: string) => `twitchalerts:partyon:${guildId}`;
/** A goal counter for one metric and window (see streamGoalWindow). */
export const streamAlertCounterKey = (guildId: string, metric: StreamAlertMetric, window: string) =>
  `twitchalerts:n:${guildId}:${metric}:${window}`;
/** The channel's all-time number from Helix, kept up to date by events in between. */
export const streamAlertTotalKey = (guildId: string, metric: StreamAlertMetric) =>
  `twitchalerts:total:${guildId}:${metric}`;
/** Paces Helix total polls. */
export const streamAlertPolledKey = (guildId: string, metric: StreamAlertMetric) =>
  `twitchalerts:polled:${guildId}:${metric}`;
/** One goal milestone fired (NX). Holds the milestone value, so a new target makes new keys. */
export const streamAlertFiredKey = (
  guildId: string,
  alertId: string,
  window: string,
  milestone: number,
) => `twitchalerts:fired:${guildId}:${alertId}:${window}:${milestone}`;
/**
 * A set of the fired marks a "Since" goal took (SADD by the bot, as it marks
 * them), so "Reset progress" deletes them in one go, with no SCAN of Redis.
 */
export const streamAlertFiredSetKey = (guildId: string, alertId: string) =>
  `twitchalerts:firedset:${guildId}:${alertId}`;
/** A Twitch Creator Goal's alert fired for this target (NX, 30 days). */
export const twitchGoalFiredKey = (guildId: string, goalId: string, target: number) =>
  `twitchalerts:tgoal:${guildId}:${goalId}:${target}`;
/** Event dedupe (NX): kind is "n" (notifications), "bits", "raid"… */
export const streamAlertSeenKey = (guildId: string, kind: string, id: string) =>
  `twitchalerts:seen:${guildId}:${kind}:${id}`;
/** A follower counted toward goals (NX, 30 days). */
export const streamAlertFollowKey = (guildId: string, userId: string) =>
  `twitchalerts:follow:${guildId}:${userId}`;
/** The event-alert flood bucket (INCR + EXPIRE NX). */
export const streamAlertFloodKey = (guildId: string) => `twitchalerts:flood:${guildId}`;

/**
 * The counter window a goal counts in: "stream:<id>" (null while offline, so
 * nothing counts), "since:<epoch ms>" (null without a valid date), or "total".
 */
export function streamGoalWindow(
  goal: { scope: StreamGoalScope; since?: string | null },
  streamId: string | null | undefined,
): string | null {
  if (goal.scope === 'total') return 'total';
  if (goal.scope === 'stream') return streamId ? `stream:${streamId}` : null;
  const ms = goal.since ? Date.parse(goal.since) : Number.NaN;
  return Number.isFinite(ms) ? `since:${ms}` : null;
}

/** How long a window's counter and fired marks are kept, in seconds. */
export function streamGoalWindowTtl(window: string): number {
  return window.startsWith('stream:') ? STREAM_ALERT_TTL.streamWindow : STREAM_ALERT_TTL.longWindow;
}

/** The sub options that change what a sub goal counts. */
export interface StreamGoalSubOptions {
  countResubs: boolean;
  giftsCount: boolean;
  subUnit: StreamGoalSubUnit;
}

/**
 * Sub goals can count resubs or not, gifts or not, and subs or sub points,
 * so their counters differ. The usual setting (resubs and gifts counted, one
 * per sub) keeps the plain key; any other gets a suffix on the window.
 */
export function subCounterVariant(options: StreamGoalSubOptions): string {
  if (options.countResubs && options.giftsCount && options.subUnit === 'count') return '';
  return `~r${options.countResubs ? 1 : 0}g${options.giftsCount ? 1 : 0}${
    options.subUnit === 'points' ? 'p' : 'c'
  }`;
}

/** The cached Helix total: the subscriber count, or (subs, points) sub points. */
export function streamAlertTotalCounterKey(
  guildId: string,
  metric: StreamAlertMetric,
  unit: StreamGoalSubUnit = 'count',
): string {
  const key = streamAlertTotalKey(guildId, metric);
  return metric === 'subs' && unit === 'points' ? `${key}:points` : key;
}

/**
 * The Redis counter a goal reads in a window (see streamGoalWindow): the
 * cached Helix total for "total", else the per-metric counter (with the sub
 * variant for sub goals). The bot counts into it and the dashboard's progress
 * readout and "Reset progress" read and clear the same key.
 */
export function streamGoalCounterKey(
  guildId: string,
  trigger: { metric: StreamAlertMetric } & StreamGoalSubOptions,
  window: string,
): string {
  if (window === 'total') {
    return streamAlertTotalCounterKey(guildId, trigger.metric, trigger.subUnit);
  }
  const variant = trigger.metric === 'subs' ? subCounterVariant(trigger) : '';
  return streamAlertCounterKey(guildId, trigger.metric, window + variant);
}

/**
 * How long the dashboard shows "Party running" for a party, in seconds: its
 * length ("until the track ends" counts as the longest), the fades and a
 * little grace. The bot (live raids) and the dashboard (test and manual
 * parties) set `partyon` for the same time.
 */
export function raidPartyRunningSeconds(
  party: Pick<RaidPartyConfig, 'endWithTrack' | 'durationSeconds'> & {
    music: Pick<RaidPartyConfig['music'], 'fadeInMs' | 'fadeOutMs'>;
  },
): number {
  const main = party.endWithTrack ? RAID_PARTY.secondsMax : party.durationSeconds;
  const fades = Math.ceil((party.music.fadeInMs + party.music.fadeOutMs) / 1000);
  return main + fades + RAID_PARTY.runningGraceSeconds;
}

/**
 * Push an event for the channel's overlay. Returns its sequence number. The
 * same atomic push as Bonk's (next number and append together), on the stream
 * alerts' own keys.
 */
export async function pushStreamAlertEvent(
  redis: BonkRedis,
  guildId: string,
  event: StreamAlertEventBody,
  now = Date.now(),
): Promise<number> {
  const body = JSON.stringify({ at: now, ...event });
  const seq = await redis.eval(
    BONK_PUSH_LUA,
    2,
    streamAlertsEventsKey(guildId),
    streamAlertsSeqKey(guildId),
    body,
    STREAM_ALERTS_KEPT,
    STREAM_ALERTS_LIST_TTL_SECONDS,
  );
  return Number(seq);
}

const PRIORITIES: readonly number[] = [0, 1, 2];

/**
 * A light check of an event's shape, for when the zod reader isn't at hand:
 * text cleaned, and any design or party dropped (only readStreamAlertEvent,
 * in the config module, can check those). The overlay API uses that one.
 */
export function readStreamAlertEventShape(value: unknown): StreamAlertEvent | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.seq !== 'number' || !Number.isFinite(raw.seq)) return null;
  if (typeof raw.at !== 'number' || !Number.isFinite(raw.at)) return null;
  const id = rewardAlertText(raw.id, 64);
  if (!id) return null;
  const stamp = { seq: raw.seq, at: raw.at };
  if (raw.type === 'control') {
    if (!(STREAM_ALERT_CONTROLS as readonly unknown[]).includes(raw.action)) return null;
    return { type: 'control', id, action: raw.action as StreamAlertControl, ...stamp };
  }
  if (!(STREAM_ALERT_SOURCES as readonly unknown[]).includes(raw.source)) return null;
  const source = raw.source as StreamAlertSource;
  if (raw.type === 'alert') {
    const alertId = typeof raw.alertId === 'string' ? raw.alertId : '';
    if (!STREAM_ALERT_ID.test(alertId)) return null;
    if (!(STREAM_ALERT_TRIGGER_TYPES as readonly unknown[]).includes(raw.trigger)) return null;
    const trigger = raw.trigger as StreamAlertTriggerType;
    const event = (STREAM_ALERT_EVENTS as readonly unknown[]).includes(raw.event)
      ? (raw.event as StreamAlertEventName)
      : undefined;
    const priority = PRIORITIES.includes(raw.priority as number)
      ? (raw.priority as StreamAlertPriority)
      : streamAlertPriority(trigger, event);
    return {
      type: 'alert',
      id,
      source,
      alertId,
      trigger,
      ...(event ? { event } : {}),
      priority,
      vars: streamAlertVars(raw.vars),
      ...stamp,
    };
  }
  if (raw.type === 'party') {
    const raider =
      raw.raider && typeof raw.raider === 'object' ? (raw.raider as Record<string, unknown>) : {};
    const login = typeof raider.login === 'string' ? raider.login.trim().toLowerCase() : '';
    const viewers =
      typeof raw.viewers === 'number' && Number.isFinite(raw.viewers)
        ? Math.max(0, Math.min(10_000_000, Math.trunc(raw.viewers)))
        : 0;
    return {
      type: 'party',
      id,
      source,
      raider: {
        name: rewardAlertText(raider.name, 25) || 'Someone',
        login: /^[a-z0-9_]{1,25}$/.test(login) ? login : '',
        avatar: streamAlertAvatar(raider.avatar),
      },
      viewers,
      ...stamp,
    };
  }
  return null;
}

/**
 * The events after `after` that are still fresh, oldest first. Alerts keep for
 * STREAM_ALERT_MAX_AGE_MS; parties and controls for STREAM_ALERT_PARTY_MAX_AGE_MS.
 * `read` checks each one (pass readStreamAlertEvent from the config module to
 * keep a test's design or party; the default drops them).
 */
export function streamAlertsAfter(
  raw: readonly string[],
  after: number,
  now = Date.now(),
  read: (value: unknown) => StreamAlertEvent | null = readStreamAlertEventShape,
): StreamAlertEvent[] {
  const events: StreamAlertEvent[] = [];
  for (const line of raw) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    const event = read(parsed);
    if (!event || event.seq <= after) continue;
    const maxAge = event.type === 'alert' ? STREAM_ALERT_MAX_AGE_MS : STREAM_ALERT_PARTY_MAX_AGE_MS;
    if (now - event.at > maxAge) continue;
    events.push(event);
  }
  return events.sort((a, b) => a.seq - b.seq);
}

// ── Settings version ────────────────────────────────────────────────────────

/** JSON with object keys sorted, so equal settings always give equal text. */
function stableJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`).join(',')}}`;
}

/**
 * A short content hash of the overlay settings (cyrb53, no Node crypto, so the
 * browser can use it too). The overlay sends back the version it has; the API
 * sends settings only when they changed.
 */
export function streamAlertsSettingsVersion(settings: unknown): string {
  const text = stableJson(settings);
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 2654435761);
    h2 = Math.imul(h2 ^ code, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

// ── Renderer props (shared by the overlay, dashboard previews and dev previews) ─

/** Where an alert is in its life: coming in, up, going out. */
export type StreamAlertPhase = 'in' | 'shown' | 'out';
/** Where a party is: lights and music fading in, the party, fading out. */
export type RaidPartyPhase = 'intro' | 'main' | 'outro';

export interface StreamAlertViewProps {
  design: StreamAlertDesign;
  vars: StreamAlertVars;
  phase: StreamAlertPhase;
  /** Changes on every replay, so animations and videos start again. */
  playKey?: string | number;
  /** Silence the video's own sound (previews; OBS plays it when design.media.videoSound). */
  muted?: boolean;
  /** Skip motion (the preview's "Reduce motion" toggle). */
  reduceMotion?: boolean;
  /**
   * Fits the 1920×1080 canvas into its parent box (dashboard preview) instead
   * of filling the browser source; the layout and sizes stay identical.
   */
  preview?: boolean;
  /** Master volume 0 to 100, applied to the video's sound. */
  masterVolume?: number;
  /** The video ended (for duration mode "media"). */
  onMediaEnd?: () => void;
  /** The "in" or "out" animation finished. */
  onPhaseEnd?: (phase: StreamAlertPhase) => void;
}

export interface RaidPartyViewProps {
  party: RaidPartyConfig;
  raider: StreamAlertRaider;
  viewers: number;
  phase: RaidPartyPhase;
  playKey?: string | number;
  muted?: boolean;
  reduceMotion?: boolean;
  preview?: boolean;
  /**
   * Whether the strobe may run. The dashboard preview passes false until the
   * streamer confirms; the overlay passes true. Even when true, safeStrobe and
   * the 334 ms gap always apply.
   */
  strobeAllowed?: boolean;
  masterVolume?: number;
  onPhaseEnd?: (phase: RaidPartyPhase) => void;
}
