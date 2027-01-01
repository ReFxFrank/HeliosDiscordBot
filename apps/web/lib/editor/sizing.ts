import type { Spot } from './draw';
import { MAX_WIDTH } from './model';

/**
 * Moving and resizing something on the picture with the mouse: it grows from
 * the corner or side that is held while the one across stays where it is, and
 * it lines up with the picture's edges and middle and with what else is there.
 */

export type Lines = { x: readonly number[]; y: readonly number[] };
/** What it is lined up with now, to draw a line there. */
export interface Near {
  x: number | null;
  y: number | null;
}
const NOWHERE: Near = { x: null, y: null };
export interface At {
  x: number;
  y: number;
}

const rad = (degrees: number) => (degrees * Math.PI) / 180;
const within = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

/** How far it reaches to each side of its middle, turned as it is. */
export function reachOf({ w, h, turn }: Pick<Spot, 'w' | 'h' | 'turn'>): { x: number; y: number } {
  const [cos, sin] = [Math.abs(Math.cos(rad(turn))), Math.abs(Math.sin(rad(turn)))];
  return { x: (w * cos + h * sin) / 2, y: (w * sin + h * cos) / 2 };
}

/** What there is to line up with: the picture itself, and everything else on it. */
export function linesOf(box: { w: number; h: number }, others: readonly Spot[]): Lines {
  const sides = others.map((spot) => ({ spot, far: reachOf(spot) }));
  return {
    x: [0, box.w / 2, box.w, ...sides.flatMap(({ spot: { x }, far }) => [x - far.x, x, x + far.x])],
    y: [0, box.h / 2, box.h, ...sides.flatMap(({ spot: { y }, far }) => [y - far.y, y, y + far.y])],
  };
}

function nearest(edges: readonly number[], lines: readonly number[], pull: number) {
  let best: { by: number; line: number } | null = null;
  for (const edge of edges) {
    for (const line of lines) {
      const by = line - edge;
      // The picture's own lines come first, so they win when it is as near.
      if (Math.abs(by) <= pull && Math.abs(by) < Math.abs(best?.by ?? Infinity) - 1e-6) {
        best = { by, line };
      }
    }
  }
  return best;
}

/** `to`: where it is dragged. Any of its sides, or its middle, can line up. */
export function moved(to: Spot, lines: Lines, pull: number): { spot: Spot; near: Near } {
  const far = reachOf(to);
  const x = nearest([to.x - far.x, to.x, to.x + far.x], lines.x, pull);
  const y = nearest([to.y - far.y, to.y, to.y + far.y], lines.y, pull);
  return {
    spot: { ...to, x: to.x + (x?.by ?? 0), y: to.y + (y?.by ?? 0) },
    near: { x: x?.line ?? null, y: y?.line ?? null },
  };
}

/** Which corner or side is held: -1 is left or top, 1 is right or bottom, 0 neither. */
export type Grip = readonly [-1 | 0 | 1, -1 | 0 | 1];

/**
 * Drags a corner or a side by `by`. At a corner it keeps its proportions; at a
 * side only that direction changes. Its middle stays on the picture, for
 * something dragged off it couldn't be found again.
 */
export function resized(
  was: Spot,
  [gx, gy]: Grip,
  by: At,
  box: { w: number; h: number },
  /** Nothing gets smaller than this, unless it was. */
  least: number,
  lines: Lines = { x: [], y: [] },
  pull = 0,
): { spot: Spot; near: Near } {
  const [cos, sin] = [Math.cos(rad(was.turn)), Math.sin(rad(was.turn))];
  const on = (x: number, y: number): At => ({ x: x * cos - y * sin, y: x * sin + y * cos });
  /** From the corner that stays to the one that is held. */
  const across = on(gx * was.w, gy * was.h);
  const long = Math.hypot(across.x, across.y);
  if (!long) return { spot: was, near: NOWHERE };
  const still: At = { x: was.x - across.x / 2, y: was.y - across.y / 2 };
  const sizes = [gx ? was.w : Infinity, gy ? was.h : Infinity];
  const smallest = Math.min(1, least / Math.min(...sizes));
  const biggest = Math.min(MAX_WIDTH / was.w, MAX_WIDTH / was.h);
  let [low, high] = [smallest, Math.max(1, biggest)];
  for (const [from, way, end] of [
    [still.x, across.x, box.w],
    [still.y, across.y, box.h],
  ] as const) {
    // An effect can have taken its middle off the picture already.
    const middle = from + way / 2;
    if (Math.abs(way) < 1e-6 || middle < 0 || middle > end) continue;
    const [a, b] = [(-2 * from) / way, (2 * (end - from)) / way];
    low = Math.max(low, Math.min(a, b));
    high = Math.min(high, Math.max(a, b));
  }
  high = Math.max(low, high);

  const pulled = 1 + (by.x * across.x + by.y * across.y) / long ** 2;
  let share = within(pulled, low, high);
  let near = NOWHERE;
  // Slanted, its sides are never along a line.
  if (Math.abs(Math.sin(rad(2 * was.turn))) < 1e-6) {
    let best = Infinity;
    for (const way of ['x', 'y'] as const) {
      if (Math.abs(across[way]) < 1e-6) continue;
      const line = nearest([still[way] + across[way] * share], lines[way], pull);
      if (!line || Math.abs(line.by) >= best) continue;
      const to = (line.line - still[way]) / across[way];
      if (to < low - 1e-9 || to > high + 1e-9) continue;
      best = Math.abs(line.by);
      near = { ...NOWHERE, [way]: line.line };
      share = to;
    }
    // In a corner of the picture both sides line up at once.
    for (const way of ['x', 'y'] as const) {
      if (near[way] !== null || best === Infinity || Math.abs(across[way]) < 1e-6) continue;
      const line = nearest([still[way] + across[way] * share], lines[way], 1);
      if (line) near = { ...near, [way]: line.line };
    }
  }
  return {
    spot: {
      ...was,
      x: still.x + (across.x * share) / 2,
      y: still.y + (across.y * share) / 2,
      w: gx || !gy ? was.w * share : was.w,
      h: gy || !gx ? was.h * share : was.h,
    },
    near,
  };
}
