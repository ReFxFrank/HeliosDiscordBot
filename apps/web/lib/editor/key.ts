import { hexOf, rgbOf, type Hex, type Rgb } from './colour';
import type { Ctx, Picture } from './draw';
import type { Key } from './model';

/**
 * Takes one colour out of a recording, such as the black or green behind
 * somebody, so what is behind the video shows there. Done on the graphics
 * card, for it is every pixel of every frame; without one it is slower, with
 * the same result.
 */

/** How different two colours look, about 0 to 1. Of a strong colour, lighter and darker count less: a green screen has shadows. */
interface Measure {
  key: Rgb;
  light: number;
  /** Up to here it is gone, and from there it stays; in between it is partly see-through. */
  low: number;
  high: number;
}

const BLUE = 1.8556;
const RED = 1.5748;
const lightOf = ([r, g, b]: Rgb) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const strengthOf = (rgb: Rgb) => {
  const y = lightOf(rgb);
  return Math.min(1, Math.hypot((rgb[2] - y) / BLUE, (rgb[0] - y) / RED) / 0.3);
};
const shares = (hex: string): Rgb => {
  const [r, g, b] = rgbOf(hex);
  return [r / 255, g / 255, b / 255];
};

export function measureOf({ colour, by }: Key): Measure {
  const key = shares(colour);
  const high = 0.03 + 0.57 * by * by;
  return { key, light: 1 - 0.7 * strengthOf(key), low: high * 0.35, high };
}

/** How much to take away of a colour at first: black is always the same, a green screen never quite. */
export const usualBy = (colour: string): number =>
  Math.round(35 + 30 * strengthOf(shares(colour))) / 100;

export function apart(a: Rgb, { key, light }: Pick<Measure, 'key' | 'light'>): number {
  const d: Rgb = [a[0] - key[0], a[1] - key[1], a[2] - key[2]];
  const y = lightOf(d);
  return Math.hypot(y * light, (d[2] - y) / BLUE, (d[0] - y) / RED);
}

const within = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

/**
 * What is left of a pixel, all 0 to 1: its colour times how solid it is, and
 * how solid. At an edge the taken colour is mixed in; that goes too, or a dark
 * or green line would stay around everything.
 */
export function taken(pixel: Rgb, measure: Measure): [number, number, number, number] {
  const { key, low, high } = measure;
  const solid = within((apart(pixel, measure) - low) / (high - low), 0, 1);
  const left = (i: 0 | 1 | 2) => within(pixel[i] - (1 - solid) * key[i], 0, solid);
  return [left(0), left(1), left(2), solid];
}

const VERTEX = `#version 300 es
void main() {
  gl_Position = vec4(vec2(gl_VertexID & 1, gl_VertexID >> 1) * 4.0 - 1.0, 0.0, 1.0);
}`;
/** The same as `taken`. */
const FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
uniform sampler2D picture;
uniform int rows;
uniform vec3 key;
uniform float light;
uniform vec2 reach;
out vec4 left;
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  vec3 c = texelFetch(picture, ivec2(at.x, rows - 1 - at.y), 0).rgb;
  vec3 d = c - key;
  float y = dot(d, vec3(0.2126, 0.7152, 0.0722));
  float off = length(vec3(y * light, (d.b - y) / ${BLUE}, (d.r - y) / ${RED}));
  float solid = clamp((off - reach.x) / (reach.y - reach.x), 0.0, 1.0);
  left = vec4(clamp(c - (1.0 - solid) * key, 0.0, solid), solid);
}`;

interface Card {
  gl: WebGL2RenderingContext;
  canvas: OffscreenCanvas;
  put(measure: Measure, rows: number): void;
}

function makeCard(): Card | null {
  const canvas = new OffscreenCanvas(1, 1);
  const gl = canvas.getContext('webgl2', { alpha: true, antialias: false, depth: false });
  if (!gl) return null;
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, FRAGMENT],
  ] as const) {
    const shader = gl.createShader(type);
    if (!shader) return null;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return null;
  gl.useProgram(program);
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  for (const [name, value] of [
    [gl.TEXTURE_MIN_FILTER, gl.NEAREST],
    [gl.TEXTURE_MAG_FILTER, gl.NEAREST],
    [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
    [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
  ] as const) {
    gl.texParameteri(gl.TEXTURE_2D, name, value);
  }
  const at = (name: string) => gl.getUniformLocation(program, name);
  const [rowsAt, keyAt, lightAt, reachAt] = [at('rows'), at('key'), at('light'), at('reach')];
  return {
    gl,
    canvas,
    put({ key, light, low, high }, rows) {
      gl.uniform1i(rowsAt, rows);
      gl.uniform3f(keyAt, ...key);
      gl.uniform1f(lightAt, light);
      gl.uniform2f(reachAt, low, high);
    },
  };
}

/** Undefined until it is needed; null when there is none. */
let card: Card | null | undefined;
let source: OffscreenCanvasRenderingContext2D | null = null;

/** False when the graphics card can't, or was just reset. */
function onCard(from: OffscreenCanvas, measure: Measure): OffscreenCanvas | null {
  if (card === undefined) card = makeCard();
  if (!card) return null;
  const { gl, canvas } = card;
  const { width, height } = from;
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  gl.viewport(0, 0, width, height);
  card.put(measure, height);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, from);
  gl.drawArrays(gl.TRIANGLES, 0, 3);
  // Asking waits until it was really done: an export must not get an empty picture.
  if (gl.getError() === gl.NO_ERROR && !gl.isContextLost()) return canvas;
  // The next picture tries with a new one.
  card = undefined;
  return null;
}

/** Without a graphics card: the same, pixel by pixel. */
function byHand(from: OffscreenCanvasRenderingContext2D, measure: Measure): OffscreenCanvas {
  const { width, height } = from.canvas;
  const image = from.getImageData(0, 0, width, height);
  takeFrom(image.data, measure);
  const to = new OffscreenCanvas(width, height);
  to.getContext('2d')!.putImageData(image, 0, 0);
  return to;
}
export function takeFrom(data: Uint8ClampedArray, measure: Measure): void {
  for (let i = 0; i < data.length; i += 4) {
    const pixel: Rgb = [data[i]! / 255, data[i + 1]! / 255, data[i + 2]! / 255];
    const [r, g, b, solid] = taken(pixel, measure);
    data[i] = solid ? (r / solid) * 255 : 0;
    data[i + 1] = solid ? (g / solid) * 255 : 0;
    data[i + 2] = solid ? (b / solid) * 255 : 0;
    data[i + 3] = solid * data[i + 3]!;
  }
}

/** The picture without that colour. Has to be drawn before the next one is asked for. */
export function keyed(picture: Picture, key: Key): Picture {
  const { width, height } = picture;
  source ??= new OffscreenCanvas(1, 1).getContext('2d', { alpha: false })!;
  const { canvas } = source;
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  picture.draw(source, 0, 0, width, height);
  const measure = measureOf(key);
  const left = onCard(canvas, measure) ?? byHand(source, measure);
  return {
    width,
    height,
    draw: (ctx: Ctx, x, y, w, h, part) =>
      part
        ? ctx.drawImage(left, part.x, part.y, part.w, part.h, x, y, w, h)
        : ctx.drawImage(left, x, y, w, h),
  };
}

/** Of a small copy of a picture: the colour along its edges, and whether that is clearly a plain background. */
export interface Edge {
  colour: Hex;
  plain: boolean;
}
export function edgeOf(data: Uint8ClampedArray, w: number, h: number): Edge {
  const at = (x: number, y: number): Rgb => {
    const i = (y * w + x) * 4;
    return [data[i]!, data[i + 1]!, data[i + 2]!];
  };
  const across = Array.from({ length: w }, (_, x) => x);
  const down = Array.from({ length: h }, (_, y) => y);
  const sides = [
    across.map((x) => at(x, 0)),
    across.map((x) => at(x, h - 1)),
    down.map((y) => at(0, y)),
    down.map((y) => at(w - 1, y)),
  ];
  const rim = sides.flat();
  const middle = (i: 0 | 1 | 2) => rim.map((rgb) => rgb[i]).sort((a, b) => a - b)[rim.length >> 1]!;
  const most: Rgb = [middle(0), middle(1), middle(2)];
  const off = (rgb: Rgb) => Math.max(...rgb.map((n, i) => Math.abs(n - most[i]!)));
  // Somebody may be cut off by one side, like the bottom.
  const same = sides.filter(
    (side) => side.filter((rgb) => off(rgb) <= 5).length / side.length >= 0.97,
  );
  let seen = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (off(at(x, y)) > 30) seen++;
  // A dark moment in a game has edges like that too, but then hardly anything is left to see.
  return { colour: hexOf(most), plain: same.length >= 3 && seen / (w * h) >= 0.01 };
}
