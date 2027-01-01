import {
  endOf,
  FAR_OFF,
  boxIn,
  frameOf,
  unitOf,
  TICKS,
  type Clip,
  type Doc,
  type Frame,
  type Effect,
  type EffectKind,
  type Fx,
  type Path,
  type Pin,
  type Span,
} from './model';

/**
 * What effects do at a tick. There are two kinds: those on the Effects line
 * move everything the videos show, and those of a sticker or alert (`fx`) move
 * only that one. Both are worked out from the tick alone, so the preview and
 * the export get the same, whichever frames they draw.
 */

export const EFFECT_NAMES: Record<EffectKind, string> = {
  in: 'Zoom in',
  out: 'Zoom out',
  to: 'Zoom to',
  shake: 'Shake',
};

/** What a new one is like. */
export const NEW_EFFECT: Record<EffectKind, { len: number; effect: Effect }> = {
  in: { len: 3 * TICKS, effect: { kind: 'in', by: 0.3 } },
  out: { len: 3 * TICKS, effect: { kind: 'out', by: 0.3 } },
  to: { len: 3 * TICKS, effect: { kind: 'to', by: 0.8, to: { x: 0.5, y: 0.5 } } },
  shake: { len: TICKS, effect: { kind: 'shake', by: 0.4 } },
};

const within = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
/** From 0 to 1, slow at both ends. */
const smooth = (n: number) => {
  const t = within(n, 0, 1);
  return t * t * (3 - 2 * t);
};

/** The stretch its effects take, seen from where the clip starts. */
export const spanOf = (clip: Pick<Clip, 'len' | 'span'>): Span =>
  clip.span ?? { from: 0, len: clip.len };

/** Which of its own ends are where its effects begin and end; the others were cut. */
export const wholeAt = (clip: Pick<Clip, 'len' | 'span'>): { start: boolean; end: boolean } => {
  const { from, len } = spanOf(clip);
  return { start: from === 0, end: from + clip.len >= len };
};

/** How far into its effects a clip is, and how long they take in all. */
function timeIn(clip: Clip, tick: number): { at: number; len: number } {
  const { from, len } = spanOf(clip);
  return { at: within(tick - clip.start + from, 0, len), len };
}

/** Ticks between two jolts. */
const JOLT = 4;
/** Always the same number, between -1 and 1, for the same jolt. */
function jolt(n: number, way: number): number {
  let h = Math.imul(n + 1, 0x9e3779b1) ^ Math.imul(way + 1, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 15), 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 13), 0x27d4eb2f);
  return ((h ^ (h >>> 16)) >>> 0) / 0x7fffffff - 1;
}
/** From one jolt to the next, between -1 and 1. */
function rattle(at: number, way: number): number {
  const n = Math.floor(at / JOLT);
  const a = jolt(n, way);
  return a + (jolt(n + 1, way) - a) * smooth(at / JOLT - n);
}

// ── On the videos ───────────────────────────────────────────────────────────

/** How the videos are seen: made `by` times bigger, then moved, in the sizes of SIZE. */
export interface View {
  by: number;
  x: number;
  y: number;
}

/** How long a zoom takes to get there, and to go back, at most. */
const GLIDE = TICKS / 2;
/** The part of the picture's short side the strongest shake goes. */
const FAR = 0.04;

/** The middle of what a zoom to a spot ends with: the spot, unless that would show what is beside the picture. */
export const aimOf = ({ by, to }: Pick<Effect, 'by' | 'to'>): { x: number; y: number } => {
  const half = 0.5 / (1 + by);
  return {
    x: within(to?.x ?? 0.5, half, 1 - half),
    y: within(to?.y ?? 0.5, half, 1 - half),
  };
};

function viewOf(effect: Effect, at: number, len: number, frame: Frame): View {
  const { w, h } = boxIn(frame);
  if (effect.kind === 'shake') {
    // A little closer, so what is beside the picture never comes in.
    const far = FAR * effect.by * Math.min(1, at / 6, (len - at) / 6);
    const by = 1 + 2 * far;
    const side = far * Math.min(w, h);
    return {
      by,
      x: -far * w + rattle(at, 0) * side,
      y: -far * h + rattle(at, 1) * side,
    };
  }
  const glide = Math.min(GLIDE, len / 3);
  const back = effect.jump ? 1 : smooth((len - at) / glide);
  const near =
    effect.kind === 'out'
      ? 1 - smooth(at / len)
      : effect.kind === 'in'
        ? smooth(at / len) * back
        : smooth(at / glide) * back;
  const by = 1 + effect.by * near;
  const most = 1 - 1 / (1 + effect.by);
  // The same spot stays put all the way, so it goes there in a straight line.
  const way = most > 0 ? (1 - 1 / by) / most : 0;
  const to = effect.kind === 'to' ? aimOf(effect) : { x: 0.5, y: 0.5 };
  return {
    by,
    x: (0.5 - by * (0.5 + (to.x - 0.5) * way)) * w,
    y: (0.5 - by * (0.5 + (to.y - 0.5) * way)) * h,
  };
}

/** What the effects at this tick do together; null when that is nothing. */
export function viewAt(doc: Doc, tick: number): View | null {
  let all: View | null = null;
  const now = doc.clips.filter((c) => c.effect && c.start <= tick && endOf(c) > tick);
  // Spots were picked on the picture as it is, so going there comes before everything else.
  const spots = now.filter((c) => c.effect!.kind === 'to');
  const rest = now.filter((c) => c.effect!.kind !== 'to');
  for (const clip of [...spots, ...rest]) {
    const { at, len } = timeIn(clip, tick);
    const view = viewOf(clip.effect!, at, len, frameOf(doc));
    if (view.by === 1 && !view.x && !view.y) continue;
    all = all
      ? {
          by: view.by * all.by,
          x: view.by * all.x + view.x,
          y: view.by * all.y + view.y,
        }
      : view;
  }
  return all;
}

// ── On a sticker or alert ───────────────────────────────────────────────────

/** Back and forth, once in this many ticks. */
const SWING = 2 * TICKS;
/** What the strongest shake does: in the sizes of SIZE, and in degrees. */
const SHAKE = 60;
const SHAKE_TURN = 9;

/** Ticks a pulse, a wiggle and a turn at full speed take, and what the strongest does. */
const PULSE = 72;
const PULSE_BY = 0.5;
const WIGGLE = 48;
const WIGGLE_TURN = 20;
const ROUND = 90;
/** How long coming in from a side takes, and being put down like paper, which goes in a few jumps. */
const COME_IN = 60;
const PAPER = 48;
const PAPER_STEP = 8;

/** Where that point is, seen from the middle, in halves of its size. */
const AT: Record<Pin, readonly [number, number]> = {
  tl: [-1, -1],
  tr: [1, -1],
  c: [0, 0],
  bl: [-1, 1],
  br: [1, 1],
};

/** From the middle to that point, turned as it is. */
function arm(pin: Pin, w: number, h: number, turn: number): { x: number; y: number } {
  const a = (turn * Math.PI) / 180;
  const [x, y] = [(AT[pin][0] * w) / 2, (AT[pin][1] * h) / 2];
  return { x: x * Math.cos(a) - y * Math.sin(a), y: x * Math.sin(a) + y * Math.cos(a) };
}
/** Where that point of it is. */
export const pinOf = (spot: Placed, pin: Pin): { x: number; y: number } => {
  const to = arm(pin, spot.w, spot.h, spot.turn);
  return { x: spot.x + to.x, y: spot.y + to.y };
};

/** How far along a path each of its points is. Worked out once. */
const lengths = new WeakMap<Path['points'], { w: number; h: number; made: number[] }>();
function lengthsOf(points: Path['points'], w: number, h: number): number[] {
  const known = lengths.get(points);
  if (known?.w === w && known.h === h) return known.made;
  let all = 0;
  const made = points.map(([, x, y], i) => {
    const was = points[i - 1];
    if (was) all += Math.hypot((x - was[1]) * w, (y - was[2]) * h);
    return all;
  });
  lengths.set(points, { w, h, made });
  return made;
}

/** How a distance on a path is written down. */
export const offBy = (share: number): number =>
  Math.round(within(share, -FAR_OFF, FAR_OFF) * 1e4) / 1e4;

/** How long it takes to go along a path once. */
export const pathTime = ({ points }: Pick<Path, 'points'>): number => points[points.length - 1]![0];

/** Where on its path it is by then, as a share of the picture. */
export function pathAt(path: Path, at: number, frame: Frame): { x: number; y: number } {
  const { points, by, even, again } = path;
  const time = pathTime(path);
  const t = again && time > 0 ? at % time : Math.min(at, time);
  const { w, h } = boxIn(frame);
  const marks = even ? lengthsOf(points, w, h) : points.map(([when]) => when);
  const to = even ? (time ? (marks[marks.length - 1]! * t) / time : 0) : t;
  let i = marks.findIndex((mark) => mark >= to);
  if (i < 0) i = marks.length - 1;
  const [, x, y] = points[i]!;
  const was = points[i - 1];
  if (!was) return { x: x * by, y: y * by };
  const gap = marks[i]! - marks[i - 1]!;
  const part = gap > 0 ? (to - marks[i - 1]!) / gap : 1;
  return { x: (was[1] + (x - was[1]) * part) * by, y: (was[2] + (y - was[2]) * part) * by };
}

/** What was drawn with fewer points, never further than `near` from where the mouse was at that moment. */
export function thinned(points: Path['points'], near: number, most: number): Path['points'] {
  for (let off = near; ; off *= 1.5) {
    const keep = new Set([0, points.length - 1]);
    const todo: [number, number][] = [[0, points.length - 1]];
    while (todo.length) {
      const [a, z] = todo.pop()!;
      const [t0, x0, y0] = points[a]!;
      const [t1, x1, y1] = points[z]!;
      let worst = 0;
      let which = -1;
      for (let i = a + 1; i < z; i++) {
        const [t, x, y] = points[i]!;
        const part = t1 > t0 ? (t - t0) / (t1 - t0) : 0;
        const far = Math.hypot(x - (x0 + (x1 - x0) * part), y - (y0 + (y1 - y0) * part));
        if (far > worst) [worst, which] = [far, i];
      }
      if (worst <= off || which < 0) continue;
      keep.add(which);
      todo.push([a, which], [which, z]);
    }
    if (keep.size <= most) return points.filter((_, i) => keep.has(i));
  }
}

/** How far it has moved from its place, turned and grown: what the handles go along with. */
export interface Drift {
  x: number;
  y: number;
  by: number;
  turn: number;
  /** What stays put while it turns and grows. */
  pin: Pin;
}
const STILL: Drift = { x: 0, y: 0, by: 1, turn: 0, pin: 'c' };

export function driftAt(clip: Clip, tick: number, frame: Frame): Drift {
  const { fx } = clip;
  if (!fx) return STILL;
  const { at, len } = timeIn(clip, tick);
  const box = boxIn(frame);
  const go = (swings?: boolean) =>
    swings ? (1 - Math.cos((2 * Math.PI * at) / SWING)) / 2 : smooth(at / len);
  let [x, y, by, turn] = [0, 0, 1, 0];
  if (fx.pulse) by *= 1 + (PULSE_BY * fx.pulse * (1 - Math.cos((2 * Math.PI * at) / PULSE))) / 2;
  if (fx.wiggle) turn += WIGGLE_TURN * fx.wiggle * Math.sin((2 * Math.PI * at) / WIGGLE);
  if (fx.rotate) turn += ((360 * at) / ROUND) * fx.rotate;
  if (fx.pan) {
    // At its fullest from a whole picture away.
    const left = (1 - Math.min(1, at / Math.min(COME_IN, len / 2))) ** 3 * fx.pan.by;
    if (fx.pan.way === 'up' || fx.pan.way === 'down') {
      y += (fx.pan.way === 'up' ? 1 : -1) * left * box.h;
    } else x += (fx.pan.way === 'left' ? 1 : -1) * left * box.w;
  }
  if (fx.path) {
    const to = pathAt(fx.path, at, frame);
    x += to.x * box.w;
    y += to.y * box.h;
  }
  if (fx.zoom) {
    const bigger = 1 + fx.zoom.by * go(fx.zoom.swings);
    by *= fx.zoom.way === 'in' ? bigger : 1 / bigger;
  }
  if (fx.move) {
    const { way } = fx.move;
    const far = fx.move.by * go(fx.move.swings) * (way === 'up' || way === 'left' ? -1 : 1);
    if (way === 'up' || way === 'down') y += far * box.h;
    else x += far * box.w;
  }
  return { x, y, by, turn, pin: fx.path?.pin ?? 'c' };
}

interface Placed {
  x: number;
  y: number;
  w: number;
  h: number;
  turn: number;
}
/** Where it is once it has drifted, and back again. */
export function drifted<T extends Placed>(spot: T, { x, y, by, turn, pin }: Drift): T {
  const to = { w: spot.w * by, h: spot.h * by, turn: spot.turn + turn };
  const stays = arm(pin, spot.w, spot.h, spot.turn);
  const now = arm(pin, to.w, to.h, to.turn);
  return { ...spot, ...to, x: spot.x + stays.x + x - now.x, y: spot.y + stays.y + y - now.y };
}
export function undrifted<T extends Placed>(spot: T, { x, y, by, turn, pin }: Drift): T {
  const to = { w: spot.w / by, h: spot.h / by, turn: spot.turn - turn };
  const stays = arm(pin, spot.w, spot.h, spot.turn);
  const was = arm(pin, to.w, to.h, to.turn);
  return { ...spot, ...to, x: spot.x + stays.x - x - was.x, y: spot.y + stays.y - y - was.y };
}

/** Everything a sticker's effects do to it: how it drifts, and what comes on top of that. */
export interface Motion extends Drift {
  /** 0 can't be seen, 1 is as it is. */
  see: number;
}

/** Comes up a little too big and settles. */
const pop = (t: number) => {
  const left = t - 1;
  return Math.max(0, 1 + 2.7 * left ** 3 + 1.7 * left ** 2);
};

/** How long it takes to appear and to disappear: never more than half of it each. */
export const edgesOf = (fx: Fx | undefined, len: number): { enter: number; leave: number } => ({
  enter: Math.min(fx?.enter?.len ?? 0, len / 2),
  leave: Math.min(fx?.leave?.len ?? 0, len / 2),
});

/** How long it takes until it is there, whichever way it appears. */
export const arrival = (fx: Fx | undefined, len: number): number =>
  Math.min(
    len / 2,
    Math.max(fx?.enter?.len ?? 0, fx?.pan?.by ? COME_IN : 0, fx?.scrap ? PAPER : 0),
  );

export function motionAt(clip: Clip, tick: number, frame: Frame): Motion | null {
  const { fx } = clip;
  if (!fx) return null;
  const { at, len } = timeIn(clip, tick);
  const all: Motion = { ...driftAt(clip, tick, frame), see: 1 };
  // Not all at once at half the way.
  if (fx.pan?.by) all.see *= Math.min(1, at / Math.min(COME_IN / 3, len / 4));
  if (fx.scrap && at < Math.min(PAPER, len / 2)) {
    // A new picture only now and then, as if somebody moved it by hand.
    const step = Math.floor(at / PAPER_STEP);
    const left = 1 - step / (PAPER / PAPER_STEP);
    all.by *= 1 + fx.scrap * 0.6 * left ** 2;
    all.turn += (step % 2 ? 1 : -1) * fx.scrap * 24 * left;
    all.x += jolt(step, 5) * fx.scrap * 90 * left;
    all.y += jolt(step, 6) * fx.scrap * 90 * left;
  }
  if (fx.shake) {
    all.x += rattle(at, 2) * fx.shake * SHAKE * unitOf(frame);
    all.y += rattle(at, 3) * fx.shake * SHAKE * unitOf(frame);
    all.turn += rattle(at, 4) * fx.shake * SHAKE_TURN;
  }
  const { enter, leave } = edgesOf(fx, len);
  for (const [how, t] of [
    [fx.enter?.how, enter ? at / enter : 1],
    [fx.leave?.how, leave ? (len - at) / leave : 1],
  ] as const) {
    if (!how || t >= 1) continue;
    if (how === 'fade') all.see *= t;
    else all.by *= pop(t);
  }
  return all;
}
