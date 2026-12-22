import {
  RAID_PARTY,
  STREAM_ALERT_SECONDS,
  isStreamAlertVideo,
  type RaidPartyConfig,
  type RaidPartyItemAnimation,
  type StreamAlertAnimation,
  type StreamAlertDesign,
  type StreamAlertIdleAnimation,
} from '@refx/shared';
import { rgba } from './stream-alert-lights';

/**
 * How Stream Alerts and the Raid Party move: the CSS keyframes, the
 * animation strings each phase uses, and the timings the overlay player and
 * the dashboard preview both follow. Pure (no DOM, no React), so the overlay,
 * the dashboard and the dev preview all move the same way.
 *
 * Every size is in 1080p units: `calc(var(--u) * N)` is N pixels on a
 * 1920 × 1080 source and scales with the canvas (see StreamAlertStage).
 */

/** N pixels at 1080p. */
export const u = (n: number): string => `calc(var(--u) * ${Math.round(n * 100) / 100})`;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

// ── Keyframes ───────────────────────────────────────────────────────────────

/**
 * Every keyframe the views use, once per page. The "in" frames end on
 * `transform:none` and the "out" frames start there, so phases join up.
 * Names start with "sa-" so nothing else on the dashboard clashes.
 */
export const STREAM_ALERT_KEYFRAMES = [
  // In
  '@keyframes sa-in-fade{from{opacity:0}to{opacity:1}}',
  '@keyframes sa-in-slide-up{from{opacity:0;transform:translateY(calc(var(--u)*160))}to{opacity:1;transform:none}}',
  '@keyframes sa-in-slide-down{from{opacity:0;transform:translateY(calc(var(--u)*-160))}to{opacity:1;transform:none}}',
  '@keyframes sa-in-slide-left{from{opacity:0;transform:translateX(calc(var(--u)*240))}to{opacity:1;transform:none}}',
  '@keyframes sa-in-slide-right{from{opacity:0;transform:translateX(calc(var(--u)*-240))}to{opacity:1;transform:none}}',
  '@keyframes sa-in-zoom{from{opacity:0;transform:scale(.3)}to{opacity:1;transform:none}}',
  '@keyframes sa-in-pop{0%{opacity:0;transform:scale(.4)}60%{opacity:1;transform:scale(1.08)}80%{transform:scale(.97)}100%{opacity:1;transform:none}}',
  '@keyframes sa-in-bounce{0%{opacity:0;transform:translateY(calc(var(--u)*-260))}50%{opacity:1;transform:translateY(0)}68%{transform:translateY(calc(var(--u)*-48))}84%{transform:translateY(0)}92%{transform:translateY(calc(var(--u)*-12))}100%{opacity:1;transform:none}}',
  '@keyframes sa-in-drop{0%{opacity:0;transform:translateY(calc(var(--u)*-700))}70%{opacity:1;transform:translateY(calc(var(--u)*20))}100%{opacity:1;transform:none}}',
  '@keyframes sa-in-spin{from{opacity:0;transform:rotate(-540deg) scale(.2)}to{opacity:1;transform:none}}',
  '@keyframes sa-in-flip{from{opacity:0;transform:perspective(1200px) rotateY(90deg)}to{opacity:1;transform:none}}',
  // Out
  '@keyframes sa-out-fade{from{opacity:1}to{opacity:0}}',
  '@keyframes sa-out-slide-up{from{opacity:1;transform:none}to{opacity:0;transform:translateY(calc(var(--u)*-160))}}',
  '@keyframes sa-out-slide-down{from{opacity:1;transform:none}to{opacity:0;transform:translateY(calc(var(--u)*160))}}',
  '@keyframes sa-out-slide-left{from{opacity:1;transform:none}to{opacity:0;transform:translateX(calc(var(--u)*-240))}}',
  '@keyframes sa-out-slide-right{from{opacity:1;transform:none}to{opacity:0;transform:translateX(calc(var(--u)*240))}}',
  '@keyframes sa-out-zoom{from{opacity:1;transform:none}to{opacity:0;transform:scale(1.6)}}',
  '@keyframes sa-out-pop{0%{opacity:1;transform:none}30%{transform:scale(1.08)}100%{opacity:0;transform:scale(.3)}}',
  '@keyframes sa-out-bounce{0%{opacity:1;transform:none}30%{transform:translateY(calc(var(--u)*-40))}100%{opacity:0;transform:translateY(calc(var(--u)*400))}}',
  '@keyframes sa-out-drop{from{opacity:1;transform:none}to{opacity:0;transform:translateY(calc(var(--u)*700))}}',
  '@keyframes sa-out-spin{from{opacity:1;transform:none}to{opacity:0;transform:rotate(540deg) scale(.2)}}',
  '@keyframes sa-out-flip{from{opacity:1;transform:none}to{opacity:0;transform:perspective(1200px) rotateY(-90deg)}}',
  // While up
  '@keyframes sa-idle-float{0%,100%{transform:translateY(0)}50%{transform:translateY(calc(var(--u)*-14))}}',
  '@keyframes sa-idle-pulse{0%,100%{transform:scale(1)}50%{transform:scale(1.05)}}',
  '@keyframes sa-idle-wiggle{0%,100%{transform:rotate(0)}25%{transform:rotate(-3deg)}75%{transform:rotate(3deg)}}',
  '@keyframes sa-idle-shake{0%,100%{transform:translate(0,0)}20%{transform:translate(calc(var(--u)*-5),calc(var(--u)*2))}40%{transform:translate(calc(var(--u)*5),calc(var(--u)*-2))}60%{transform:translate(calc(var(--u)*-3),calc(var(--u)*-1))}80%{transform:translate(calc(var(--u)*3),calc(var(--u)*1))}}',
  // Extras
  '@keyframes sa-shake-screen{0%,100%{transform:translate(0,0)}10%,50%,90%{transform:translate(calc(var(--u)*-14),calc(var(--u)*6))}30%,70%{transform:translate(calc(var(--u)*14),calc(var(--u)*-6))}}',
  '@keyframes sa-glow{0%,100%{filter:drop-shadow(0 0 calc(var(--u)*10) var(--sa-glow))}50%{filter:drop-shadow(0 0 calc(var(--u)*34) var(--sa-glow))}}',
  '@keyframes sa-sparkle{0%,100%{opacity:0;transform:scale(.3) rotate(0)}50%{opacity:1;transform:scale(1) rotate(45deg)}}',
  // Party pictures
  '@keyframes sa-item-bounce{0%,100%{transform:translateY(0)}50%{transform:translateY(calc(var(--u)*-60))}}',
  '@keyframes sa-item-spin{from{transform:rotate(0)}to{transform:rotate(360deg)}}',
  '@keyframes sa-item-float{0%,100%{transform:translate(0,0) rotate(-2deg)}50%{transform:translate(calc(var(--u)*18),calc(var(--u)*-30)) rotate(2deg)}}',
  '@keyframes sa-item-pulse{0%,100%{transform:scale(1)}50%{transform:scale(1.15)}}',
  '@keyframes sa-item-wiggle{0%,100%{transform:rotate(0)}25%{transform:rotate(-10deg)}75%{transform:rotate(10deg)}}',
  // From just above the screen to just below it, whatever the picture's height.
  '@keyframes sa-item-rain{from{transform:translateY(calc(-125% - var(--u)*20)) rotate(var(--sa-rain-from))}to{transform:translateY(calc(25% + var(--u)*1100)) rotate(var(--sa-rain-to))}}',
  '@keyframes sa-item-dvd-x{from{transform:translateX(0)}to{transform:translateX(var(--sa-dvd-x))}}',
  '@keyframes sa-item-dvd-y{from{transform:translateY(0)}to{transform:translateY(var(--sa-dvd-y))}}',
  '@keyframes sa-item-orbit{from{transform:rotate(0) translateX(calc(var(--u)*110)) rotate(0)}to{transform:rotate(360deg) translateX(calc(var(--u)*110)) rotate(-360deg)}}',
  // Lights
  '@keyframes sa-beam{from{transform:rotate(var(--sa-beam-from))}to{transform:rotate(var(--sa-beam-to))}}',
  '@keyframes sa-spot{0%{transform:translate(0,0)}25%{transform:translate(var(--sa-spot-x),calc(var(--sa-spot-y)*-1))}50%{transform:translate(calc(var(--sa-spot-x)*-1),var(--sa-spot-y))}75%{transform:translate(calc(var(--sa-spot-x)*-.5),calc(var(--sa-spot-y)*-.6))}100%{transform:translate(0,0)}}',
  '@keyframes sa-twinkle{0%,100%{opacity:.1;transform:scale(.6)}50%{opacity:1;transform:scale(1)}}',
  '@keyframes sa-avatar-ring{0%,100%{box-shadow:0 0 0 calc(var(--u)*6) var(--sa-ring),0 0 calc(var(--u)*18) var(--sa-ring)}50%{box-shadow:0 0 0 calc(var(--u)*6) var(--sa-ring),0 0 calc(var(--u)*42) var(--sa-ring)}}',
].join('');

// ── Alert phases ────────────────────────────────────────────────────────────

/** Bouncy entrances overshoot; the rest ease out. */
function easing(name: StreamAlertAnimation, phase: 'in' | 'out'): string {
  if (phase === 'out') return 'cubic-bezier(.5,0,.75,0)';
  if (name === 'pop' || name === 'drop') return 'cubic-bezier(.2,.9,.3,1.2)';
  if (name === 'bounce') return 'linear';
  return 'cubic-bezier(.2,.8,.2,1)';
}

/**
 * The CSS animation for an alert (or the party's text) coming in or going
 * out, or null for "none" and reduced motion (the view then ends the phase
 * at once). Reduced motion keeps a short fade so it never just pops.
 */
export function phaseAnimation(
  name: StreamAlertAnimation,
  phase: 'in' | 'out',
  ms: number,
  reduceMotion = false,
): string | null {
  const duration = Math.round(clamp(Number(ms) || 0, 100, 3000));
  if (name === 'none') return null;
  if (reduceMotion) return `sa-${phase}-fade ${Math.min(duration, 300)}ms ease both`;
  return `sa-${phase}-${name} ${duration}ms ${easing(name, phase)} both`;
}

/** The loop an alert plays while it's up, or null. */
export function idleAnimation(name: StreamAlertIdleAnimation, reduceMotion = false): string | null {
  if (reduceMotion || name === 'none') return null;
  const ms = { float: 3200, pulse: 1800, wiggle: 1400, shake: 600 }[name];
  return `sa-idle-${name} ${ms}ms ease-in-out infinite`;
}

/** How long a phase animation lasts (0 when there's none, so the view ends it at once). */
export function phaseMs(
  name: StreamAlertAnimation,
  phase: 'in' | 'out',
  ms: number,
  reduceMotion = false,
): number {
  if (name === 'none') return 0;
  const duration = Math.round(clamp(Number(ms) || 0, 100, 3000));
  return reduceMotion ? Math.min(duration, 300) : duration;
}

/**
 * How long an alert stays up once it has come in:
 * - fixed: the set seconds;
 * - media: until the video and sound end (`waitForMedia`), at least
 *   STREAM_ALERT_SECONDS.min and at most STREAM_ALERT_SECONDS.max. An alert
 *   with nothing that ends (no uploaded sound, and no video or a looping
 *   one) has nothing to wait for, so it uses its seconds.
 */
export function streamAlertTiming(design: StreamAlertDesign): {
  shownMs: number;
  waitForMedia: boolean;
  minShownMs: number;
  maxShownMs: number;
} {
  const seconds = clamp(
    Math.round(Number(design.duration.seconds) || STREAM_ALERT_SECONDS.default),
    STREAM_ALERT_SECONDS.min,
    STREAM_ALERT_SECONDS.max,
  );
  const hasMedia =
    (isStreamAlertVideo(design.media.url) && !design.media.loop) || Boolean(design.sound.url);
  const waitForMedia = design.duration.mode === 'media' && hasMedia;
  return {
    shownMs: seconds * 1000,
    waitForMedia,
    minShownMs: STREAM_ALERT_SECONDS.min * 1000,
    maxShownMs: STREAM_ALERT_SECONDS.max * 1000,
  };
}

// ── Party timeline ──────────────────────────────────────────────────────────

/**
 * The party's three phases, in ms:
 * - intro: lights and music fade in and the text comes in;
 * - main: durationSeconds, or the whole track with endWithTrack (the view
 *   ends it early when the track does; never over RAID_PARTY.secondsMax);
 * - outro: music fades out, pictures and text leave, lights fade.
 */
export function raidPartyTiming(
  party: Pick<RaidPartyConfig, 'durationSeconds' | 'endWithTrack' | 'music' | 'text'>,
  reduceMotion = false,
): { introMs: number; mainMs: number; outroMs: number; capMs: number } {
  const capMs = RAID_PARTY.secondsMax * 1000;
  const seconds = clamp(
    Math.round(Number(party.durationSeconds) || RAID_PARTY.secondsDefault),
    RAID_PARTY.secondsMin,
    RAID_PARTY.secondsMax,
  );
  const textIn = phaseMs(party.text.animation.in, 'in', party.text.animation.inMs, reduceMotion);
  const textOut = phaseMs(
    party.text.animation.out,
    'out',
    party.text.animation.outMs,
    reduceMotion,
  );
  const introMs = Math.round(
    clamp(Math.max(600, party.music.fadeInMs, textIn), 600, RAID_PARTY.fadeMsMax),
  );
  const outroMs = Math.round(
    clamp(Math.max(800, party.music.fadeOutMs, textOut), 800, RAID_PARTY.fadeMsMax),
  );
  const withTrack = party.endWithTrack && party.music.tracks.length > 0;
  return { introMs, mainMs: withTrack ? capMs : seconds * 1000, outroMs, capMs };
}

// ── Party pictures ──────────────────────────────────────────────────────────

/** One loop of a picture's animation (ms): speed 1 is slow, 10 fast. */
export function itemPeriodMs(animation: RaidPartyItemAnimation, speed: number): number {
  const s = clamp(Math.round(Number(speed) || 5), 1, 10);
  const base: Record<RaidPartyItemAnimation, [number, number]> = {
    none: [0, 0],
    bounce: [2400, 500],
    // A picture never spins faster than a turn a second.
    spin: [9000, 1000],
    float: [7000, 1800],
    pulse: [2600, 600],
    wiggle: [2000, 500],
    rain: [9000, 2200],
    dvd: [16000, 3500],
    orbit: [12000, 2500],
  };
  const [slow, fast] = base[animation];
  return Math.round(slow - ((s - 1) * (slow - fast)) / 9);
}

/** How many copies a "rain" picture falls as. */
export const RAIN_COPIES = 8;

/**
 * One falling copy of a "rain" picture. Each has its own pace and moves
 * somewhere new after every fall: at one shared pace the copies keep whatever
 * line they start in (often a diagonal) for the whole party.
 */
export interface RainDrop {
  /** Where across the screen it falls, 0 (left) to 1 (right). */
  x: number;
  /** How far down it already is when the rain starts, 0 to 1. */
  start: number;
  /** Its fall time, times the picture's set one. */
  pace: number;
  /** Its size, times the picture's set width. */
  size: number;
  /** The tilt it starts and ends its fall with (degrees). */
  from: number;
  to: number;
}

/** Repeatable random numbers for one picture, so every page starts the same rain. */
function randomFrom(id: string): () => number {
  let state = 2166136261;
  for (let i = 0; i < id.length; i += 1) {
    state = Math.imul(state ^ id.charCodeAt(i), 16777619);
  }
  // mulberry32
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** The one of `tries` random picks that is furthest from everything in `others`. */
function farthest<T>(
  tries: number,
  pick: () => T,
  others: readonly T[],
  distance: (a: T, b: T) => number,
): T {
  let best = pick();
  let room = -1;
  for (let i = 0; i < tries; i += 1) {
    const next = i === 0 ? best : pick();
    const nearest = Math.min(...others.map((other) => distance(next, other)), Infinity);
    if (nearest > room) {
      best = next;
      room = nearest;
    }
  }
  return best;
}

const rainX = (random: () => number): number => 0.03 + random() * 0.94;

function rainLook(random: () => number): Pick<RainDrop, 'size' | 'from' | 'to'> {
  return {
    size: 0.6 + random() * 0.5,
    from: Math.round((random() - 0.5) * 40),
    to: Math.round((random() - 0.5) * 40),
  };
}

/** The copies as the rain starts: scattered over the screen with room between them. */
export function rainDrops(id: string, count: number = RAIN_COPIES): RainDrop[] {
  const random = randomFrom(id);
  const drops: RainDrop[] = [];
  for (let i = 0; i < count; i += 1) {
    const spot = farthest<Pick<RainDrop, 'x' | 'start'>>(
      8,
      () => ({ x: rainX(random), start: random() }),
      drops,
      (a, b) => {
        // Falling is a loop, so the bottom is next to the top.
        const down = Math.abs(a.start - b.start);
        return Math.hypot((a.x - b.x) * 1.4, Math.min(down, 1 - down));
      },
    );
    drops.push({ ...spot, pace: 0.7 + random() * 0.55, ...rainLook(random) });
  }
  return drops;
}

/**
 * A copy that reached the bottom, as it starts over: a new place, size and
 * tilt, away from where the last few (`recent`) started. It keeps its pace.
 */
export function rainAgain(
  drop: RainDrop,
  recent: readonly number[],
  random: () => number = Math.random,
): RainDrop {
  const x = farthest(
    5,
    () => rainX(random),
    recent,
    (a, b) => Math.abs(a - b),
  );
  return { ...drop, x, ...rainLook(random) };
}

/** A stable 0-to-1 number from a string and an index (copies spread out the same way every time). */
export function seeded(id: string, index: number): number {
  let h = 2166136261 ^ index;
  for (let i = 0; i < id.length; i += 1) {
    h = Math.imul(h ^ id.charCodeAt(i), 16777619);
  }
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  return ((h >>> 0) % 10_000) / 10_000;
}

// ── Text ────────────────────────────────────────────────────────────────────

/**
 * The text outline and drop shadow as text-shadow (works in every OBS
 * browser, unlike paint-order). Thin is about 2px at 1080p, thick 4px.
 */
export function textShadow(
  outline: 'none' | 'thin' | 'thick',
  outlineColor: string,
  shadow: boolean,
): string | undefined {
  const parts: string[] = [];
  if (outline !== 'none') {
    const width = outline === 'thick' ? 4 : 2;
    const steps = outline === 'thick' ? 16 : 8;
    for (let i = 0; i < steps; i += 1) {
      const angle = (i / steps) * Math.PI * 2;
      const x = Math.round(Math.cos(angle) * width * 100) / 100;
      const y = Math.round(Math.sin(angle) * width * 100) / 100;
      parts.push(`${u(x)} ${u(y)} 0 ${outlineColor}`);
    }
  }
  if (shadow) parts.push(`0 ${u(4)} ${u(14)} rgba(0, 0, 0, 0.55)`);
  return parts.length > 0 ? parts.join(', ') : undefined;
}

/** The card, pill or glass behind an alert's text and picture. */
export function backdropStyle(backdrop: StreamAlertDesign['backdrop']): {
  background?: string;
  borderRadius?: string;
  border?: string;
  boxShadow?: string;
  padding?: string;
} {
  const opacity = clamp(Number(backdrop.opacity) || 0, 0, 100) / 100;
  const radius = clamp(Number(backdrop.radius) || 0, 0, 48);
  switch (backdrop.style) {
    case 'none':
      return {};
    case 'pill':
      return {
        background: rgba(backdrop.color, opacity),
        borderRadius: u(9999),
        boxShadow: `0 ${u(12)} ${u(36)} rgba(0, 0, 0, 0.35)`,
        padding: `${u(22)} ${u(48)}`,
      };
    case 'glass':
      return {
        background: rgba(backdrop.color, opacity * 0.45),
        borderRadius: u(radius),
        border: `${u(2)} solid rgba(255, 255, 255, 0.35)`,
        boxShadow: `inset 0 ${u(2)} 0 rgba(255, 255, 255, 0.25), 0 ${u(12)} ${u(36)} rgba(0, 0, 0, 0.3)`,
        padding: u(32),
      };
    default:
      return {
        background: rgba(backdrop.color, opacity),
        borderRadius: u(radius),
        boxShadow: `0 ${u(14)} ${u(40)} rgba(0, 0, 0, 0.45)`,
        padding: u(32),
      };
  }
}

/** Where a box sits on the canvas: centre at x %, y %, width % of the canvas width, turned. */
export function canvasBoxStyle(position: {
  x: number;
  y: number;
  width: number;
  rotate?: number;
}): {
  position: 'absolute';
  left: string;
  top: string;
  width: string;
  transform: string;
} {
  const x = clamp(Number(position.x) || 0, 0, 100);
  const y = clamp(Number(position.y) || 0, 0, 100);
  const width = clamp(Number(position.width) || 0, 1, 100);
  const rotate = clamp(Number(position.rotate) || 0, -30, 30);
  return {
    position: 'absolute',
    left: `${x}%`,
    top: `${y}%`,
    width: u((width / 100) * 1920),
    transform: `translate(-50%, -50%)${rotate ? ` rotate(${rotate}deg)` : ''}`,
  };
}
