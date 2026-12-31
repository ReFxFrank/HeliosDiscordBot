import {
  endOf,
  SIZE,
  TICKS,
  type Clip,
  type Doc,
  type Effect,
  type EffectKind,
  type Fx,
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

function viewOf(effect: Effect, at: number, len: number, shape: Doc['shape']): View {
  const { w, h } = SIZE[shape];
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
    const view = viewOf(clip.effect!, at, len, doc.shape);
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

/** How far it has moved from its place and how many times bigger it is: what the handles go along with. */
export interface Drift {
  x: number;
  y: number;
  by: number;
}
const STILL: Drift = { x: 0, y: 0, by: 1 };

export function driftAt(clip: Clip, tick: number, shape: Doc['shape']): Drift {
  const { fx } = clip;
  if (!fx?.zoom && !fx?.move) return STILL;
  const { at, len } = timeIn(clip, tick);
  const go = (swings?: boolean) =>
    swings ? (1 - Math.cos((2 * Math.PI * at) / SWING)) / 2 : smooth(at / len);
  let [x, y, by] = [0, 0, 1];
  if (fx.zoom) {
    const bigger = 1 + fx.zoom.by * go(fx.zoom.swings);
    by = fx.zoom.way === 'in' ? bigger : 1 / bigger;
  }
  if (fx.move) {
    const { w, h } = SIZE[shape];
    const { way } = fx.move;
    const far = fx.move.by * go(fx.move.swings) * (way === 'up' || way === 'left' ? -1 : 1);
    if (way === 'up' || way === 'down') y = far * h;
    else x = far * w;
  }
  return { x, y, by };
}

interface Placed {
  x: number;
  y: number;
  w: number;
  h: number;
}
/** Where it is once it has drifted, and back again. */
export const drifted = <T extends Placed>(spot: T, { x, y, by }: Drift): T => ({
  ...spot,
  x: spot.x + x,
  y: spot.y + y,
  w: spot.w * by,
  h: spot.h * by,
});
export const undrifted = <T extends Placed>(spot: T, { x, y, by }: Drift): T => ({
  ...spot,
  x: spot.x - x,
  y: spot.y - y,
  w: spot.w / by,
  h: spot.h / by,
});

/** Everything a sticker's effects do to it: how it drifts, and what comes on top of that. */
export interface Motion extends Drift {
  turn: number;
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

export function motionAt(clip: Clip, tick: number, shape: Doc['shape']): Motion | null {
  const { fx } = clip;
  if (!fx) return null;
  const { at, len } = timeIn(clip, tick);
  const all: Motion = { ...driftAt(clip, tick, shape), turn: 0, see: 1 };
  if (fx.shake) {
    all.x += rattle(at, 2) * fx.shake * SHAKE;
    all.y += rattle(at, 3) * fx.shake * SHAKE;
    all.turn = rattle(at, 4) * fx.shake * SHAKE_TURN;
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
