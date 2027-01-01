import { onCard } from './card';
import { hexOf, rgbOf, type Hex } from './colour';
import type { Ctx, Picture } from './draw';
import type { FigureLook, Look } from './model';

/**
 * How something looks: a filter such as black and white, and light, contrast
 * and colour on top of that. It all comes down to one sum for every pixel,
 * done on the graphics card, or slower without one and with the same result.
 */

/** Three rows for red, green and blue: how much of each goes in, and what is added. */
export type Matrix = readonly (readonly [number, number, number, number])[];
const SAME: Matrix = [
  [1, 0, 0, 0],
  [0, 1, 0, 0],
  [0, 0, 1, 0],
];
const LIGHT = [0.2126, 0.7152, 0.0722] as const;

/** First `a`, then `b`. */
const after = (a: Matrix, b: Matrix): Matrix =>
  b.map(([r, g, l, add]) => {
    const of = (i: 0 | 1 | 2 | 3) => r * a[0]![i] + g * a[1]![i] + l * a[2]![i];
    return [of(0), of(1), of(2), of(3) + add] as const;
  });
const all = (...steps: Matrix[]): Matrix => steps.reduce(after, SAME);
/** More or less colour: 0 is grey, 1 as it is. */
const colourful = (by: number): Matrix =>
  ([0, 1, 2] as const).map((row) => {
    const of = (i: 0 | 1 | 2) => LIGHT[i] * (1 - by) + (row === i ? by : 0);
    return [of(0), of(1), of(2), 0] as const;
  });
/** Each colour times something, plus something. */
const each = (by: readonly number[], add: readonly number[] = [0, 0, 0]): Matrix => [
  [by[0]!, 0, 0, add[0]!],
  [0, by[1]!, 0, add[1]!],
  [0, 0, by[2]!, add[2]!],
];
const contrast = (by: number): Matrix => {
  const add = (1 - by) / 2;
  return each([by, by, by], [add, add, add]);
};
/** Grey, in shades from one colour to another. */
const duo = (dark: readonly number[], light: readonly number[]): Matrix =>
  ([0, 1, 2] as const).map((row) => {
    const span = light[row]! - dark[row]!;
    return [LIGHT[0] * span, LIGHT[1] * span, LIGHT[2] * span, dark[row]!] as const;
  });

export const FILTERS = {
  bw: { name: 'Black and white', matrix: colourful(0) },
  noir: { name: 'Noir', matrix: all(colourful(0), contrast(1.6)) },
  sepia: {
    name: 'Sepia',
    matrix: [
      [0.393, 0.769, 0.189, 0],
      [0.349, 0.686, 0.168, 0],
      [0.272, 0.534, 0.131, 0],
    ],
  },
  vintage: {
    name: 'Vintage',
    matrix: all(colourful(0.6), contrast(0.85), each([1.08, 1, 0.82], [0.03, 0.02, 0.03])),
  },
  faded: { name: 'Faded', matrix: all(colourful(0.7), each([0.8, 0.8, 0.8], [0.13, 0.13, 0.14])) },
  vivid: { name: 'Vivid', matrix: all(colourful(1.5), contrast(1.12)) },
  warm: { name: 'Warm', matrix: all(colourful(1.1), each([1.12, 1.02, 0.84])) },
  cool: { name: 'Cool', matrix: all(colourful(0.95), each([0.86, 1, 1.15])) },
  swamp: { name: 'Swamp', matrix: all(colourful(0.5), each([0.72, 1.08, 0.7], [0, 0.02, 0])) },
  night: { name: 'Night', matrix: all(colourful(0.45), each([0.45, 0.58, 0.95], [0, 0, 0.04])) },
  pink: { name: 'Pink', matrix: duo([0.22, 0.05, 0.2], [1, 0.86, 0.94]) },
  negative: { name: 'Negative', matrix: each([-1, -1, -1], [1, 1, 1]) },
} as const satisfies Record<string, { name: string; matrix: Matrix }>;
export type Filter = keyof typeof FILTERS;

/** What a look does to every pixel's colour. */
export function matrixOf({
  filter,
  by = 1,
  light = 0,
  contrast: c = 0,
  colour = 0,
  warm = 0,
}: Look) {
  const to = filter ? FILTERS[filter].matrix : SAME;
  const mixed = SAME.map((row, i) => {
    const of = (j: 0 | 1 | 2 | 3) => row[j] + (to[i]![j] - row[j]) * by;
    return [of(0), of(1), of(2), of(3)] as const;
  });
  const up = 1 + light * 0.5;
  const add = light * 0.15;
  return all(
    mixed,
    each([1 + warm * 0.25, 1 + warm * 0.03, 1 - warm * 0.25]),
    colourful(colour > 0 ? 1 + colour * 1.5 : 1 + colour),
    contrast(c > 0 ? 1 + c * 1.2 : 1 + c * 0.8),
    each([up, up, up], [add, add, add]),
  );
}
/** Whether it changes anything at all. */
export const isPlain = (look: Look | undefined): boolean =>
  !look ||
  (!(look.filter && look.by !== 0) &&
    !look.light &&
    !look.contrast &&
    !look.colour &&
    !look.warm &&
    !look.blur &&
    !look.edges);

const within = (n: number) => Math.min(1, Math.max(0, n));
const through = (matrix: Matrix, r: number, g: number, b: number) =>
  matrix.map((row) => within(row[0] * r + row[1] * g + row[2] * b + row[3]));

/** For a shape: only its colours change. */
export function tinted(figure: FigureLook, look: Look): FigureLook {
  const matrix = matrixOf(look);
  const to = (colour: string): Hex => {
    const [r, g, b] = rgbOf(colour);
    const [x, y, z] = through(matrix, r / 255, g / 255, b / 255).map((n) => Math.round(n * 255));
    return hexOf([x!, y!, z!]);
  };
  return {
    ...figure,
    ...(figure.fill !== undefined && { fill: to(figure.fill) }),
    ...(figure.line && { line: { ...figure.line, colour: to(figure.line.colour) } }),
  };
}

/** How dark it is there: nothing in the middle, all of it in the corners. */
const DARK = [0.35, 0.95] as const;
const grade = onCard(`
uniform mat3 mix3;
uniform vec3 add;
uniform vec2 size;
uniform float dark;
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  vec4 p = texelFetch(picture, ivec2(at.x, rows - 1 - at.y), 0);
  vec3 c = clamp(mix3 * p.rgb + add, 0.0, 1.0);
  float off = length(gl_FragCoord.xy / size - 0.5) * 1.41421356;
  c *= 1.0 - dark * smoothstep(${DARK[0].toFixed(2)}, ${DARK[1].toFixed(2)}, off);
  left = vec4(c * p.a, p.a);
}`);

export function gradeData(data: Uint8ClampedArray, w: number, h: number, look: Look): void {
  const matrix = matrixOf(look);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const off = Math.hypot((x + 0.5) / w - 0.5, (y + 0.5) / h - 0.5) * Math.SQRT2;
      const t = within((off - DARK[0]) / (DARK[1] - DARK[0]));
      const by = 1 - (look.edges ?? 0) * t * t * (3 - 2 * t);
      const to = through(matrix, data[i]! / 255, data[i + 1]! / 255, data[i + 2]! / 255);
      for (const j of [0, 1, 2] as const) data[i + j] = to[j]! * by * 255;
    }
  }
}

/** Nothing is worked out in more pixels than this: a photo of a phone has far more than any video. */
const MOST = 2048;
/** The strongest blur, as a share of the long side. */
const BLUR = 0.03;
let source: OffscreenCanvasRenderingContext2D | null = null;
/** Of a picture that doesn't change, what was made of it stays. */
const kept = new WeakMap<object, { mark: string; canvas: OffscreenCanvas }>();

const asCanvas = (width: number, height: number, canvas: OffscreenCanvas): Picture => ({
  width,
  height,
  cut: true,
  draw: (ctx: Ctx, x, y, w, h, part) => {
    if (!part) {
      ctx.drawImage(canvas, x, y, w, h);
      return;
    }
    const [sx, sy] = [canvas.width / width, canvas.height / height];
    ctx.drawImage(canvas, part.x * sx, part.y * sy, part.w * sx, part.h * sy, x, y, w, h);
  },
});

/**
 * The picture with that look. Has to be drawn before the next one is asked for.
 * `solid`: it has no see-through parts, so its edges stay solid in a blur too.
 */
export function graded(picture: Picture, look: Look, solid: boolean): Picture {
  if (isPlain(look)) return picture;
  const { width, height, same } = picture;
  const mark = JSON.stringify([look, solid]);
  const had = same && kept.get(same);
  if (had && had.mark === mark) return asCanvas(width, height, had.canvas);
  const scale = Math.min(1, MOST / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  source ??= new OffscreenCanvas(1, 1).getContext('2d')!;
  const { canvas } = source;
  if (canvas.width !== w) canvas.width = w;
  if (canvas.height !== h) canvas.height = h;
  source.imageSmoothingQuality = 'high';
  source.filter = 'none';
  source.clearRect(0, 0, w, h);
  if (!look.blur || solid) picture.draw(source, 0, 0, w, h);
  if (look.blur) {
    source.filter = `blur(${(look.blur * BLUR * Math.max(w, h)).toFixed(2)}px)`;
    picture.draw(source, 0, 0, w, h);
    source.filter = 'none';
  }
  const m = matrixOf(look);
  const made = grade(canvas, {
    // By column, as the graphics card wants it.
    mix3: ([0, 1, 2] as const).flatMap((i) => m.map((row) => row[i])),
    add: m.map((row) => row[3]),
    size: [w, h],
    dark: look.edges ?? 0,
  });
  if (!made || same) {
    const own = new OffscreenCanvas(w, h);
    const ctx = own.getContext('2d')!;
    if (made) ctx.drawImage(made, 0, 0);
    else {
      const image = source.getImageData(0, 0, w, h);
      gradeData(image.data, w, h, look);
      ctx.putImageData(image, 0, 0);
    }
    if (same) kept.set(same, { mark, canvas: own });
    return asCanvas(width, height, own);
  }
  return asCanvas(width, height, made);
}
