import type { BonkCalibrationData } from './twitch-bonk-types';

/**
 * The Bonk overlay's maths, kept pure so it can be tested: where the model's
 * head is on screen, the path a thrown item takes, how it bounces off, and how
 * hard the model flinches.
 *
 * VTube Studio places models with -1..1 across its whole window (not corrected
 * for the window's shape), +Y up and (0, 0) in the middle. The overlay covers
 * the same area as the VTube Studio capture in OBS, so the two line up.
 */

export interface Point {
  x: number;
  y: number;
}

export interface ScreenSize {
  width: number;
  height: number;
}

/** A model's position as VTube Studio reports it. */
export interface ModelPose {
  positionX: number;
  positionY: number;
  /** Degrees clockwise. */
  rotation: number;
  /** -100 (smallest) to 100 (biggest). */
  size: number;
}

const clamp = (value: number, min: number, max: number) =>
  Math.min(Math.max(value, min), max);

const finite = (value: number, fallback = 0) => (Number.isFinite(value) ? value : fallback);

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

// ── Coordinates ─────────────────────────────────────────────────────────────

/** A VTube Studio position in overlay pixels (from the top left). */
export function vtsToPixel(point: Point, screen: ScreenSize): Point {
  return {
    x: ((point.x + 1) / 2) * screen.width,
    y: ((1 - point.y) / 2) * screen.height,
  };
}

/** Overlay pixels as a VTube Studio position. */
export function pixelToVts(point: Point, screen: ScreenSize): Point {
  return {
    x: (point.x / screen.width) * 2 - 1,
    y: 1 - (point.y / screen.height) * 2,
  };
}

/** How big the model is, 0 (size -100) to 1 (size 100). */
export function sizeFraction(size: number): number {
  return clamp((finite(size) + 100) / 200, 0, 1);
}

/** Turn a point clockwise (as seen on screen) around another one. */
export function rotateAround(point: Point, origin: Point, degrees: number): Point {
  const radians = (finite(degrees) * Math.PI) / 180;
  const cos = Math.cos(radians);
  const sin = Math.sin(radians);
  const dx = point.x - origin.x;
  const dy = point.y - origin.y;
  // Screen Y points down, so this standard rotation turns clockwise on screen.
  return { x: origin.x + dx * cos - dy * sin, y: origin.y + dx * sin + dy * cos };
}

// ── Aim ─────────────────────────────────────────────────────────────────────

/**
 * Where the model's head is in overlay pixels. Calibration measured how far
 * the model's position sits from its head (in VTube Studio units) at the
 * smallest and biggest sizes; in between it's a straight blend. The model
 * rotates around its position, so the head turns with it around that point.
 */
export function headPosition(
  pose: ModelPose,
  calibration: BonkCalibrationData,
  screen: ScreenSize,
): Point {
  const t = sizeFraction(pose.size);
  const offset = {
    x: lerp(calibration.min.x, calibration.max.x, t),
    y: lerp(calibration.min.y, calibration.max.y, t),
  };
  const origin = vtsToPixel({ x: finite(pose.positionX), y: finite(pose.positionY) }, screen);
  const head = vtsToPixel(
    { x: finite(pose.positionX) - offset.x, y: finite(pose.positionY) - offset.y },
    screen,
  );
  return rotateAround(head, origin, pose.rotation);
}

/** Items grow with the model: about half size at its smallest, normal at size 0. */
export function itemScaleForSize(size: number): number {
  return 0.45 + sizeFraction(size) * 1.1;
}

/**
 * The aim set on the dashboard (used until the model is calibrated) in pixels.
 * It's a fraction of the screen from the top left; a percentage is read as one.
 */
export function fallbackAim(aim: Point, screen: ScreenSize): Point {
  const part = (value: number, fallback: number) => {
    const v = finite(value, fallback);
    return clamp(v > 1 ? v / 100 : v, 0, 1);
  };
  return { x: part(aim.x, 0.5) * screen.width, y: part(aim.y, 0.35) * screen.height };
}

export interface AimTarget {
  /** Overlay pixels. */
  point: Point;
  /** Multiplies the item size (bigger model, bigger items). */
  scale: number;
  /** Aimed from a calibration rather than the dashboard's fallback aim. */
  calibrated: boolean;
}

/** What to throw at: the calibrated head when there is one, else the fallback aim. */
export function aimTarget(
  pose: ModelPose | null,
  calibration: BonkCalibrationData | null | undefined,
  aim: Point,
  screen: ScreenSize,
): AimTarget {
  if (pose && calibration) {
    return {
      point: headPosition(pose, calibration, screen),
      scale: itemScaleForSize(pose.size),
      calibrated: true,
    };
  }
  return {
    point: fallbackAim(aim, screen),
    scale: pose ? itemScaleForSize(pose.size) : 1,
    calibrated: false,
  };
}

// ── Throws ──────────────────────────────────────────────────────────────────

export type BonkSide = 'both' | 'left' | 'right';

/**
 * Which side an item comes from. "both" favours the side further from the
 * head (a head on the right is mostly hit from the left), so throws have room
 * to fly.
 */
export function pickFromLeft(
  side: BonkSide,
  headX: number,
  width: number,
  rand: () => number,
): boolean {
  if (side === 'left') return true;
  if (side === 'right') return false;
  const fraction = width > 0 ? clamp(headX / width, 0, 1) : 0.5;
  return rand() * 1.5 - 0.25 < fraction;
}

export interface ThrowPlan {
  fromLeft: boolean;
  /** Where it starts, just off the screen (pixels). */
  start: Point;
  /** Where it lands relative to the target, so a barrage doesn't stack up (pixels). */
  jitter: Point;
  /** How far the curve's control point is raised above the straight line (pixels). */
  lift: number;
  durationMs: number;
  /** Turn when thrown (degrees). */
  startAngle: number;
  /** Degrees per second; the sign is the direction. */
  spin: number;
}

export interface ThrowOptions {
  target: Point;
  screen: ScreenSize;
  /** The item's size in pixels. */
  sizePx: number;
  side: BonkSide;
  /** 0 (a straight line) to 100 (a high lob). */
  arc: number;
  throwMs: number;
  rand: () => number;
}

/** Plan one throw at the target. The target may move later; the plan follows it. */
export function planThrow(options: ThrowOptions): ThrowPlan {
  const { target, screen, sizePx, rand } = options;
  const fromLeft = pickFromLeft(options.side, target.x, screen.width, rand);
  const margin = Math.max(sizePx, 20);
  const startY = clamp(
    target.y + (rand() * 0.65 - 0.45) * screen.height,
    screen.height * 0.05,
    screen.height * 0.95,
  );
  const start = { x: fromLeft ? -margin : screen.width + margin, y: startY };
  const spread = sizePx * 0.3;
  const jitter = { x: (rand() * 2 - 1) * spread, y: (rand() * 2 - 1) * spread };
  const dx = Math.abs(target.x - start.x);
  const lift = (clamp(finite(options.arc), 0, 100) / 100) * (0.35 * screen.height + 0.35 * dx);
  const durationMs = Math.max(100, finite(options.throwMs, 650)) * (0.9 + rand() * 0.2);
  const spinSign = rand() < 0.5 ? -1 : 1;
  return {
    fromLeft,
    start,
    jitter,
    lift,
    durationMs,
    startAngle: rand() * 360,
    spin: spinSign * (300 + rand() * 420),
  };
}

function controlPoint(plan: ThrowPlan, end: Point): Point {
  return { x: (plan.start.x + end.x) / 2, y: (plan.start.y + end.y) / 2 - plan.lift };
}

/** Where a thrown item is at `t` (0 = thrown, 1 = hits), aimed at `target`. */
export function pathPoint(plan: ThrowPlan, target: Point, t: number): Point {
  const u = clamp(t, 0, 1);
  const end = { x: target.x + plan.jitter.x, y: target.y + plan.jitter.y };
  const c = controlPoint(plan, end);
  const a = (1 - u) * (1 - u);
  const b = 2 * (1 - u) * u;
  const d = u * u;
  return {
    x: a * plan.start.x + b * c.x + d * end.x,
    y: a * plan.start.y + b * c.y + d * end.y,
  };
}

/** Which way the item is moving at `t` (not normalised). */
export function pathDirection(plan: ThrowPlan, target: Point, t: number): Point {
  const u = clamp(t, 0, 1);
  const end = { x: target.x + plan.jitter.x, y: target.y + plan.jitter.y };
  const c = controlPoint(plan, end);
  return {
    x: 2 * (1 - u) * (c.x - plan.start.x) + 2 * u * (end.x - c.x),
    y: 2 * (1 - u) * (c.y - plan.start.y) + 2 * u * (end.y - c.y),
  };
}

// ── Bouncing off ────────────────────────────────────────────────────────────

/** A falling item after the hit (pixels, pixels per second, degrees). */
export interface BonkBody {
  x: number;
  y: number;
  vx: number;
  vy: number;
  angle: number;
  spin: number;
}

/** Gravity in screen heights per second², so it looks the same at any resolution. */
export const BONK_GRAVITY = 2.6;

/**
 * Knock an item back the way it came: up and away from the head, spinning
 * faster, then gravity takes it off the bottom of the screen.
 */
export function bounceOff(
  at: Point,
  travel: Point,
  angle: number,
  screen: ScreenSize,
  rand: () => number,
): BonkBody {
  const dir = travel.x === 0 ? (rand() < 0.5 ? -1 : 1) : Math.sign(travel.x);
  return {
    x: at.x,
    y: at.y,
    vx: -dir * (0.25 + rand() * 0.35) * screen.height,
    vy: -(0.35 + rand() * 0.45) * screen.height,
    angle,
    spin: (rand() < 0.5 ? -1 : 1) * (420 + rand() * 520),
  };
}

/** Move a falling item on by `dt` seconds. */
export function stepBody(body: BonkBody, dt: number, screen: ScreenSize): BonkBody {
  const step = clamp(finite(dt), 0, 0.1);
  const vy = body.vy + BONK_GRAVITY * screen.height * step;
  return {
    x: body.x + body.vx * step,
    y: body.y + vy * step,
    vx: body.vx,
    vy,
    angle: body.angle + body.spin * step,
    spin: body.spin,
  };
}

/** The item has left the screen (below, or off either side). */
export function bodyGone(body: BonkBody, sizePx: number, screen: ScreenSize): boolean {
  return (
    body.y - sizePx > screen.height ||
    body.x < -sizePx * 2 ||
    body.x > screen.width + sizePx * 2
  );
}

/** Opacity of a bounced item: solid for half a second, then fading out. */
export function bounceOpacity(elapsedMs: number): number {
  if (elapsedMs < 500) return 1;
  return clamp(1 - (elapsedMs - 500) / 700, 0, 1);
}

// ── Flinch ──────────────────────────────────────────────────────────────────

/** VTube Studio input parameters the flinch pushes on. */
export const BONK_FLINCH_HORIZONTAL = ['FaceAngleX', 'FaceAngleZ', 'FacePositionX'] as const;
export const BONK_FLINCH_VERTICAL = ['FaceAngleY', 'FacePositionY'] as const;
export const BONK_FLINCH_EYES = ['EyeOpenLeft', 'EyeOpenRight'] as const;
export const BONK_FLINCH_PARAMS = [
  ...BONK_FLINCH_HORIZONTAL,
  ...BONK_FLINCH_VERTICAL,
  ...BONK_FLINCH_EYES,
] as const;
export type BonkFlinchParam = (typeof BONK_FLINCH_PARAMS)[number];

export interface ParamRange {
  min: number;
  max: number;
}
export type BonkParamRanges = Partial<Record<string, ParamRange>>;

/** Used when VTube Studio hasn't told us a parameter's range. */
export function defaultParamRange(id: string): ParamRange {
  return id.startsWith('EyeOpen') ? { min: 0, max: 1 } : { min: -30, max: 30 };
}

function rangeOf(ranges: BonkParamRanges, id: string): ParamRange {
  const range = ranges[id];
  if (range && Number.isFinite(range.min) && Number.isFinite(range.max)) return range;
  return defaultParamRange(id);
}

export interface FlinchHit {
  /** The item flew in from the left (it was moving right). */
  fromLeft: boolean;
  /** -1..1: how steeply it was moving down the screen (+) or up it (-). */
  down: number;
  /** 0..1. */
  strength: number;
}

/** How much of the flinch is left: 1 at the hit, falling straight to 0 over recoverMs. */
export function flinchWeight(elapsedMs: number, recoverMs: number): number {
  if (!(recoverMs > 0)) return 0;
  return clamp(1 - Math.max(0, elapsedMs) / recoverMs, 0, 1);
}

/** Vertical pushes are this much gentler than sideways ones. */
const VERTICAL_SHARE = 0.5;

/**
 * Parameter values to add for one frame of a flinch: the head is knocked the
 * way the item was travelling (sideways fully, up or down by how steep the
 * throw was), and the eyes shut if that's on. At weight 0 everything is 0.
 */
export function flinchValues(
  hit: FlinchHit,
  ranges: BonkParamRanges,
  weight: number,
  closeEyes: boolean,
): { id: BonkFlinchParam; value: number }[] {
  const w = clamp(finite(weight), 0, 1);
  const strength = clamp(finite(hit.strength), 0, 1);
  const down = clamp(finite(hit.down), -1, 1);
  const values: { id: BonkFlinchParam; value: number }[] = [];
  for (const id of BONK_FLINCH_HORIZONTAL) {
    const range = rangeOf(ranges, id);
    values.push({ id, value: (hit.fromLeft ? range.max : range.min) * strength * w });
  }
  for (const id of BONK_FLINCH_VERTICAL) {
    const range = rangeOf(ranges, id);
    const edge = down > 0 ? range.min : range.max;
    values.push({ id, value: edge * Math.abs(down) * VERTICAL_SHARE * strength * w });
  }
  if (closeEyes) {
    for (const id of BONK_FLINCH_EYES) {
      const range = rangeOf(ranges, id);
      values.push({ id, value: -Math.abs(range.max - range.min) * w });
    }
  }
  // No negative zeros on the wire.
  return values.map((entry) => ({ id: entry.id, value: entry.value === 0 ? 0 : entry.value }));
}

/** How steeply something moving along `direction` is heading down the screen (-1..1). */
export function downwardness(direction: Point): number {
  const length = Math.hypot(direction.x, direction.y);
  return length > 0 ? clamp(direction.y / length, -1, 1) : 0;
}

// ── Calibration pose kept across reloads ────────────────────────────────────

/**
 * Where a model was before calibration moved it. The overlay keeps this in the
 * browser source's storage until the model is put back, so a reload or a lost
 * VTube Studio connection mid-calibration can't leave the model tiny or huge.
 */
export interface KeptCalibrationPose {
  modelId: string;
  pose: ModelPose;
}

const isNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

/** The kept pose from storage, or null when there is none or it's broken. */
export function parseKeptCalibrationPose(raw: string | null | undefined): KeptCalibrationPose | null {
  if (!raw || raw.length > 2000) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!value || typeof value !== 'object') return null;
  const { modelId, pose } = value as { modelId?: unknown; pose?: Partial<Record<keyof ModelPose, unknown>> };
  if (typeof modelId !== 'string' || !modelId || modelId.length > 200 || !pose || typeof pose !== 'object') {
    return null;
  }
  const { positionX, positionY, rotation, size } = pose;
  if (!isNumber(positionX) || !isNumber(positionY) || !isNumber(rotation) || !isNumber(size)) return null;
  return { modelId, pose: { positionX, positionY, rotation, size } };
}

/**
 * Calibration leaves the model at size -100 (step 1) or 100 (step 2). A model
 * at any other size has already been put back, by hand or by a move that got
 * out before the page closed, so a kept pose shouldn't move it again.
 */
export function poseLooksCalibrating(pose: ModelPose): boolean {
  return Math.abs(pose.size) >= 99;
}

// ── Overlay instances ───────────────────────────────────────────────────────

/**
 * A random id for one open copy of the overlay page, sent with every poll so
 * two open copies can be told apart. Uses crypto.randomUUID where there is one
 * (it needs a secure context) and Math.random otherwise.
 */
export function bonkInstanceId(
  randomUUID: (() => string) | null | undefined = typeof crypto !== 'undefined' &&
  typeof crypto.randomUUID === 'function'
    ? () => crypto.randomUUID()
    : null,
  random: () => number = Math.random,
): string {
  if (randomUUID) {
    try {
      const id = randomUUID();
      if (typeof id === 'string' && id) return id.slice(0, 64);
    } catch {
      // Not a secure context: fall through.
    }
  }
  let id = '';
  while (id.length < 32) id += Math.floor(random() * 0x100000000).toString(16).padStart(8, '0');
  return id.slice(0, 32);
}
