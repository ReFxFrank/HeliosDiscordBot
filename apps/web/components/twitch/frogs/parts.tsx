import type { ReactNode } from 'react';
import { MovePart, type Move } from './motion';

/**
 * What every frog drawing is made of: the canvas, the colours a frog can be
 * recoloured in, and the shapes they share (drawings.tsx has the frogs).
 *
 * All of them share one canvas: FROG_VIEW, feet on y = 300, middle at x = 160.
 */

export const FROG_VIEW = { x: -20, y: 0, w: 360, h: 320 } as const;

export const INK = '#4a2c24';
export const CREAM = '#fffaf0';
export const BLUSH = '#eab4a6';
export const GOLD = '#f3c969';

/** What a frog can be recoloured in. */
export interface FrogColours {
  skin: string;
  shade: string;
  belly: string;
  cheek: string;
  /** The thing it wears or holds: main colour, its shade, its trim. */
  prop: string;
  propShade: string;
  trim: string;
}

export interface FrogDrawing {
  colours: FrogColours;
  shiny: FrogColours;
  /** Its outline as filled paths: the silhouette of one not found yet, and what a Shiny's gleam stays inside. */
  shape: readonly string[];
  draw: (c: FrogColours) => ReactNode;
}

// ── Shared bits ─────────────────────────────────────────────────────────────

export const loop = (name: string, ms: number, at = 0): Move => ({
  name,
  ms,
  at,
  ease: 'ease-in-out',
  times: Infinity,
});

/** Shapes joined into one, with one outline around all of them. */
export function Joined({
  d,
  fill,
  ink = 13,
}: {
  d: readonly string[];
  fill: string;
  ink?: number;
}) {
  return (
    <>
      <g fill={INK} stroke={INK} strokeWidth={ink} strokeLinejoin="round">
        {d.map((path) => (
          <path key={path} d={path} />
        ))}
      </g>
      <g fill={fill}>
        {d.map((path) => (
          <path key={path} d={path} />
        ))}
      </g>
    </>
  );
}

export const ellipse = (cx: number, cy: number, rx: number, ry = rx) =>
  `M${cx - rx} ${cy}a${rx} ${ry} 0 1 0 ${rx * 2} 0a${rx} ${ry} 0 1 0 ${-rx * 2} 0Z`;

export const foot = (x: number, y: number, s = 1) => [
  ellipse(x - 15 * s, y, 11 * s, 8.5 * s),
  ellipse(x, y + 3 * s, 11 * s, 8.5 * s),
  ellipse(x + 15 * s, y, 11 * s, 8.5 * s),
  ellipse(x, y - 5 * s, 21 * s, 11 * s),
];

/** A limb's middle line, from the shoulder to the hand: one curve, as x, y four times. */
export type LimbLine = readonly [number, number, number, number, number, number, number, number];

/** A limb: a thick line with an outline, open at the shoulder so it grows out of the body. */
export function Limb({ line, fill, w = 20 }: { line: LimbLine; fill: string; w?: number }) {
  const [x, y, x1, y1, x2, y2, hx, hy] = line;
  const path = `M${x} ${y}C${x1} ${y1} ${x2} ${y2} ${hx} ${hy}`;
  // Its two edges start with round tips, like every other line here.
  const long = Math.hypot(x1 - x, y1 - y) || 1;
  const nx = (-(y1 - y) / long) * (w / 2 + 3);
  const ny = ((x1 - x) / long) * (w / 2 + 3);
  return (
    <>
      <path d={path} fill="none" stroke={INK} strokeWidth={w + 12} />
      <g fill={INK}>
        <circle cx={hx} cy={hy} r={w / 2 + 6} />
        <circle cx={x + nx} cy={y + ny} r="3" />
        <circle cx={x - nx} cy={y - ny} r="3" />
      </g>
      <path d={path} fill="none" stroke={fill} strokeWidth={w} strokeLinecap="round" />
    </>
  );
}

/** The same limb as a filled path, for a frog's `shape`. */
export function limbShape([x0, y0, x1, y1, x2, y2, x3, y3]: LimbLine, w = 20): string {
  const left: string[] = [];
  const right: string[] = [];
  for (let i = 0; i <= 8; i++) {
    const t = i / 8;
    const s = 1 - t;
    const x = s * s * s * x0 + 3 * s * s * t * x1 + 3 * s * t * t * x2 + t * t * t * x3;
    const y = s * s * s * y0 + 3 * s * s * t * y1 + 3 * s * t * t * y2 + t * t * t * y3;
    const dx = s * s * (x1 - x0) + 2 * s * t * (x2 - x1) + t * t * (x3 - x2);
    const dy = s * s * (y1 - y0) + 2 * s * t * (y2 - y1) + t * t * (y3 - y2);
    const k = w / 2 / (Math.hypot(dx, dy) || 1);
    left.push(`${(x - dy * k).toFixed(1)} ${(y + dx * k).toFixed(1)}`);
    right.unshift(`${(x + dy * k).toFixed(1)} ${(y - dx * k).toFixed(1)}`);
  }
  const [hand = '', ...back] = right;
  return `M${left.join('L')}A${w / 2} ${w / 2} 0 0 0 ${hand}L${back.join('L')}Z`;
}

export function Eye({
  x,
  y,
  r = 16,
  late = 0,
}: {
  x: number;
  y: number;
  r?: number;
  late?: number;
}) {
  return (
    <MovePart moves={loop('fb-blink', 3800, late)}>
      <circle cx={x} cy={y} r={r} fill={INK} />
      <circle cx={x + r * 0.36} cy={y - r * 0.4} r={r * 0.36} fill={CREAM} />
      <circle cx={x - r * 0.32} cy={y + r * 0.38} r={r * 0.17} fill={CREAM} />
    </MovePart>
  );
}

export function Line({ d, w = 6.5, colour = INK }: { d: string; w?: number; colour?: string }) {
  return (
    <path
      d={d}
      fill="none"
      stroke={colour}
      strokeWidth={w}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  );
}

export const starPath = (cx: number, cy: number, r: number) =>
  Array.from({ length: 10 }, (_, i) => {
    const a = (Math.PI * i) / 5 - Math.PI / 2;
    const d = i % 2 ? r * 0.48 : r;
    return `${i ? 'L' : 'M'}${(cx + d * Math.cos(a)).toFixed(1)} ${(cy + d * Math.sin(a)).toFixed(1)}`;
  }).join('') + 'Z';

/** A drop of water, `s` = 1 about 37 tall. */
export const dropPath = (x: number, y: number, s: number) =>
  `M${x} ${y - 22 * s}C${x + 7 * s} ${y - 9 * s} ${x + 15 * s} ${y - 2 * s} ${x + 15 * s} ${y + 7 * s}A${15 * s} ${15 * s} 0 0 1 ${x - 15 * s} ${y + 7 * s}C${x - 15 * s} ${y - 2 * s} ${x - 7 * s} ${y - 9 * s} ${x} ${y - 22 * s}Z`;
