#!/usr/bin/env node
// Rasterises the Frog Deck's lucide icons into 8-bit alpha masks for the
// firmware (lib/frogdeck_icons/src/fd_icons.cpp). Pure JS, no native deps:
// it reads lucide-react's own icon nodes (the same package and version the
// web deck draws with, apps/web/components/twitch/deck/deck-art.tsx), turns
// every element into line segments and computes anti-aliased stroke coverage
// by 4x4 supersampling (round caps and joins, like lucide's SVGs).
//
//   node tools/gen-icons.mjs [--preview out.png]
//
// The build fails when TWITCH_DECK_ICONS (packages/shared/src/twitchDeck.ts)
// has a key this script has no lucide icon for, so the firmware can't
// silently miss one.

import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { png } from './png.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const firmwareDir = resolve(here, '..');
const repoRoot = resolve(firmwareDir, '..', '..');
const outDir = join(firmwareDir, 'lib', 'frogdeck_icons', 'src');

/** The web deck's stroke width (deck-art.tsx: strokeWidth={2.4}). */
const STROKE_WIDTH = 2.4;
/** Deck icon sizes: 30 px for 3-column decks, 24 px for 4 columns (fd_layout iconSizeFor). */
const DECK_SIZES = [24, 30];
const SUPERSAMPLE = 4;

/** TWITCH_DECK_ICONS key → lucide icon file (FROG-DECK-DEVICE-API.md §9). */
const DECK_ICON_FILES = {
  radio: 'radio',
  power: 'power',
  mic: 'mic',
  'mic-off': 'mic-off',
  video: 'video',
  'video-off': 'video-off',
  camera: 'camera',
  clapperboard: 'clapperboard',
  monitor: 'monitor',
  eye: 'eye',
  'eye-off': 'eye-off',
  music: 'music',
  play: 'play',
  pause: 'pause',
  skip: 'skip-forward',
  volume: 'volume-2',
  'volume-off': 'volume-x',
  refresh: 'refresh-cw',
  folder: 'folder',
  star: 'star',
  heart: 'heart',
  'heart-crack': 'heart-crack',
  sparkles: 'sparkles',
  smile: 'smile',
  laugh: 'laugh',
  frown: 'frown',
  angry: 'angry',
  party: 'party-popper',
  moon: 'moon',
  coffee: 'coffee',
  clock: 'clock',
  megaphone: 'megaphone',
  message: 'message-circle',
  gift: 'gift',
  zap: 'zap',
  gamepad: 'gamepad-2',
  leaf: 'leaf',
  flower: 'flower-2',
  rain: 'cloud-rain',
  ghost: 'ghost',
};

/** The firmware's own UI icons: name → [lucide file, sizes, stroke width]. */
const UI_ICONS = {
  settings: ['settings', [18], 2.2],
  'chevron-left': ['chevron-left', [18], 2.6],
  'chevron-right': ['chevron-right', [18], 2.6],
  'wifi-off': ['wifi-off', [40], 2.2],
  'link-off': ['link-2-off', [40], 2.2],
  lock: ['lock', [40], 2.2],
  grid: ['layout-grid', [40], 2.2],
  wifi: ['wifi', [40], 2.2],
  smartphone: ['smartphone', [22], 2.2],
};

// ── Where lucide-react lives ────────────────────────────────────────────────

function findLucide() {
  const webPackage = join(repoRoot, 'apps', 'web', 'package.json');
  if (!existsSync(webPackage)) throw new Error(`apps/web/package.json not found at ${webPackage}`);
  const require = createRequire(webPackage);
  let entry;
  try {
    entry = require.resolve('lucide-react');
  } catch {
    throw new Error('lucide-react is not installed: run `pnpm install` at the repo root first.');
  }
  let dir = dirname(entry);
  while (!existsSync(join(dir, 'package.json')) || !existsSync(join(dir, 'dist', 'esm', 'icons'))) {
    const up = dirname(dir);
    if (up === dir) throw new Error(`lucide-react's package folder not found from ${entry}`);
    dir = up;
  }
  const version = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).version;
  return { dir: join(dir, 'dist', 'esm', 'icons'), version };
}

function readDeckIconKeys() {
  const file = join(repoRoot, 'packages', 'shared', 'src', 'twitchDeck.ts');
  const source = readFileSync(file, 'utf8');
  const match = /export const TWITCH_DECK_ICONS = \[([\s\S]*?)\] as const;/.exec(source);
  if (!match) throw new Error(`TWITCH_DECK_ICONS not found in ${file}`);
  return [...match[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
}

/** lucide-react's icon node: [["path", {d: "..."}], ["circle", {...}], ...]. */
function readIconNode(iconsDir, file) {
  const path = join(iconsDir, `${file}.js`);
  if (!existsSync(path)) throw new Error(`lucide icon "${file}" not found (${path})`);
  const source = readFileSync(path, 'utf8');
  const match = /createLucideIcon\(\s*"[^"]*"\s*,\s*(\[[\s\S]*\])\s*\);/.exec(source);
  if (!match) throw new Error(`Couldn't read the icon node in ${path}`);
  // Quote the object keys so it parses as JSON (values are already "strings").
  const json = match[1].replace(/([{,]\s*)([A-Za-z_$][\w$-]*)\s*:/g, '$1"$2":');
  return JSON.parse(json);
}

// ── Geometry: elements → line segments ──────────────────────────────────────

function flattenCubic(out, p0, p1, p2, p3, steps = 20) {
  let prev = p0;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const mt = 1 - t;
    const x = mt * mt * mt * p0[0] + 3 * mt * mt * t * p1[0] + 3 * mt * t * t * p2[0] + t * t * t * p3[0];
    const y = mt * mt * mt * p0[1] + 3 * mt * mt * t * p1[1] + 3 * mt * t * t * p2[1] + t * t * t * p3[1];
    out.push([prev, [x, y]]);
    prev = [x, y];
  }
}

function flattenQuad(out, p0, p1, p2, steps = 16) {
  let prev = p0;
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const mt = 1 - t;
    const x = mt * mt * p0[0] + 2 * mt * t * p1[0] + t * t * p2[0];
    const y = mt * mt * p0[1] + 2 * mt * t * p1[1] + t * t * p2[1];
    out.push([prev, [x, y]]);
    prev = [x, y];
  }
}

/** SVG arc (endpoint parameterisation) → segments (SVG 1.1 implementation notes F.6). */
function flattenArc(out, p0, rx, ry, rotation, largeArc, sweep, p1) {
  if (p0[0] === p1[0] && p0[1] === p1[1]) return;
  rx = Math.abs(rx);
  ry = Math.abs(ry);
  if (rx === 0 || ry === 0) {
    out.push([p0, p1]);
    return;
  }
  const phi = (rotation * Math.PI) / 180;
  const cos = Math.cos(phi);
  const sin = Math.sin(phi);
  const dx = (p0[0] - p1[0]) / 2;
  const dy = (p0[1] - p1[1]) / 2;
  const x1p = cos * dx + sin * dy;
  const y1p = -sin * dx + cos * dy;
  const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lambda > 1) {
    rx *= Math.sqrt(lambda);
    ry *= Math.sqrt(lambda);
  }
  const num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
  const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
  let coef = Math.sqrt(Math.max(0, num / den));
  if (largeArc === sweep) coef = -coef;
  const cxp = (coef * rx * y1p) / ry;
  const cyp = (-coef * ry * x1p) / rx;
  const cx = cos * cxp - sin * cyp + (p0[0] + p1[0]) / 2;
  const cy = sin * cxp + cos * cyp + (p0[1] + p1[1]) / 2;
  const angle = (ux, uy, vx, vy) => {
    const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    return a;
  };
  const theta1 = angle(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
  let delta = angle((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (!sweep && delta > 0) delta -= 2 * Math.PI;
  if (sweep && delta < 0) delta += 2 * Math.PI;
  const steps = Math.max(8, Math.ceil((Math.abs(delta) / (Math.PI * 2)) * 64));
  let prev = p0;
  for (let i = 1; i <= steps; i++) {
    const t = theta1 + (delta * i) / steps;
    const x = cx + rx * Math.cos(t) * cos - ry * Math.sin(t) * sin;
    const y = cy + rx * Math.cos(t) * sin + ry * Math.sin(t) * cos;
    const point = i === steps ? p1 : [x, y];
    out.push([prev, point]);
    prev = point;
  }
}

/** Tokenises path data; arc flags may be written without separators ("a1 1 0 011 1"). */
function* pathTokens(d) {
  let i = 0;
  let lastCommand = '';
  let argIndex = 0;
  const number = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/;
  while (i < d.length) {
    const c = d[i];
    if (/[\s,]/.test(c)) {
      i++;
      continue;
    }
    if (/[MmLlHhVvCcSsQqTtAaZz]/.test(c)) {
      lastCommand = c;
      argIndex = 0;
      i++;
      yield { command: c };
      continue;
    }
    // An arc's flags (arguments 4 and 5 of 7) are single digits.
    if ((lastCommand === 'a' || lastCommand === 'A') && (argIndex % 7 === 3 || argIndex % 7 === 4)) {
      if (c !== '0' && c !== '1') throw new Error(`Bad arc flag in "${d}"`);
      i++;
      argIndex++;
      yield { value: Number(c) };
      continue;
    }
    const match = number.exec(d.slice(i));
    if (!match) throw new Error(`Can't read path data at ${i} in "${d}"`);
    i += match[0].length;
    argIndex++;
    yield { value: Number(match[0]) };
  }
}

function pathSegments(d) {
  const out = [];
  const subpaths = [];
  let current = [0, 0];
  let start = [0, 0];
  let lastControl = null;
  let lastQuad = null;
  let command = '';
  const args = [];
  const counts = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 };
  let points = [];

  const run = (cmd, a) => {
    const rel = cmd === cmd.toLowerCase();
    const lc = cmd.toLowerCase();
    const ox = rel ? current[0] : 0;
    const oy = rel ? current[1] : 0;
    let next;
    switch (lc) {
      case 'm':
        next = [ox + a[0], oy + a[1]];
        if (points.length > 1) subpaths.push(points);
        points = [next];
        start = next;
        current = next;
        lastControl = lastQuad = null;
        return 'l';
      case 'l':
        next = [ox + a[0], oy + a[1]];
        out.push([current, next]);
        break;
      case 'h':
        next = [ox + a[0], current[1]];
        out.push([current, next]);
        break;
      case 'v':
        next = [current[0], oy + a[0]];
        out.push([current, next]);
        break;
      case 'c': {
        const c1 = [ox + a[0], oy + a[1]];
        const c2 = [ox + a[2], oy + a[3]];
        next = [ox + a[4], oy + a[5]];
        flattenCubic(out, current, c1, c2, next);
        lastControl = c2;
        current = next;
        points.push(next);
        lastQuad = null;
        return null;
      }
      case 's': {
        const c1 = lastControl ? [2 * current[0] - lastControl[0], 2 * current[1] - lastControl[1]] : current;
        const c2 = [ox + a[0], oy + a[1]];
        next = [ox + a[2], oy + a[3]];
        flattenCubic(out, current, c1, c2, next);
        lastControl = c2;
        current = next;
        points.push(next);
        lastQuad = null;
        return null;
      }
      case 'q': {
        const c1 = [ox + a[0], oy + a[1]];
        next = [ox + a[2], oy + a[3]];
        flattenQuad(out, current, c1, next);
        lastQuad = c1;
        current = next;
        points.push(next);
        lastControl = null;
        return null;
      }
      case 't': {
        const c1 = lastQuad ? [2 * current[0] - lastQuad[0], 2 * current[1] - lastQuad[1]] : current;
        next = [ox + a[0], oy + a[1]];
        flattenQuad(out, current, c1, next);
        lastQuad = c1;
        current = next;
        points.push(next);
        lastControl = null;
        return null;
      }
      case 'a':
        next = [ox + a[5], oy + a[6]];
        flattenArc(out, current, a[0], a[1], a[2], a[3], a[4], next);
        break;
      case 'z':
        out.push([current, start]);
        next = start;
        if (points.length > 1) subpaths.push(points);
        points = [start];
        break;
      default:
        throw new Error(`Unsupported path command ${cmd}`);
    }
    current = next;
    points.push(next);
    lastControl = lastQuad = null;
    return null;
  };

  for (const token of pathTokens(d)) {
    if (token.command) {
      command = token.command;
      args.length = 0;
      if (command.toLowerCase() === 'z') run(command, []);
      continue;
    }
    args.push(token.value);
    const need = counts[command.toLowerCase()];
    if (args.length === need) {
      const implicit = run(command, args.splice(0));
      // After a moveto, more pairs are implicit linetos.
      if (implicit) command = command === 'm' ? 'l' : command === 'M' ? 'L' : command;
    }
  }
  if (points.length > 1) subpaths.push(points);
  return { segments: out, polygons: subpaths };
}

function num(attrs, name, fallback = 0) {
  const value = attrs[name];
  return value === undefined ? fallback : Number(value);
}

function ellipseSegments(cx, cy, rx, ry) {
  const out = [];
  const steps = Math.max(24, Math.ceil(Math.max(rx, ry) * 12));
  const polygon = [];
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * Math.PI * 2;
    polygon.push([cx + rx * Math.cos(t), cy + ry * Math.sin(t)]);
  }
  for (let i = 1; i < polygon.length; i++) out.push([polygon[i - 1], polygon[i]]);
  return { segments: out, polygons: [polygon] };
}

function rectSegments(attrs) {
  const x = num(attrs, 'x');
  const y = num(attrs, 'y');
  const w = num(attrs, 'width');
  const h = num(attrs, 'height');
  let rx = attrs.rx !== undefined ? num(attrs, 'rx') : num(attrs, 'ry');
  let ry = attrs.ry !== undefined ? num(attrs, 'ry') : rx;
  rx = Math.min(rx, w / 2);
  ry = Math.min(ry, h / 2);
  if (rx <= 0 || ry <= 0) {
    return pathSegments(`M${x} ${y}h${w}v${h}h${-w}z`);
  }
  return pathSegments(
    `M${x + rx} ${y}h${w - 2 * rx}a${rx} ${ry} 0 0 1 ${rx} ${ry}v${h - 2 * ry}a${rx} ${ry} 0 0 1 ${-rx} ${ry}` +
      `h${-(w - 2 * rx)}a${rx} ${ry} 0 0 1 ${-rx} ${-ry}v${-(h - 2 * ry)}a${rx} ${ry} 0 0 1 ${rx} ${-ry}z`,
  );
}

function pointsSegments(text, close) {
  const values = text
    .trim()
    .split(/[\s,]+/)
    .map(Number);
  const points = [];
  for (let i = 0; i + 1 < values.length; i += 2) points.push([values[i], values[i + 1]]);
  const out = [];
  for (let i = 1; i < points.length; i++) out.push([points[i - 1], points[i]]);
  if (close && points.length > 2) out.push([points[points.length - 1], points[0]]);
  return { segments: out, polygons: [points] };
}

function elementGeometry([tag, attrs]) {
  switch (tag) {
    case 'path':
      return pathSegments(attrs.d);
    case 'line':
      return {
        segments: [
          [
            [num(attrs, 'x1'), num(attrs, 'y1')],
            [num(attrs, 'x2'), num(attrs, 'y2')],
          ],
        ],
        polygons: [],
      };
    case 'circle':
      return ellipseSegments(num(attrs, 'cx'), num(attrs, 'cy'), num(attrs, 'r'), num(attrs, 'r'));
    case 'ellipse':
      return ellipseSegments(num(attrs, 'cx'), num(attrs, 'cy'), num(attrs, 'rx'), num(attrs, 'ry'));
    case 'rect':
      return rectSegments(attrs);
    case 'polyline':
      return pointsSegments(attrs.points, false);
    case 'polygon':
      return pointsSegments(attrs.points, true);
    default:
      throw new Error(`Unsupported SVG element <${tag}>`);
  }
}

// ── Coverage ────────────────────────────────────────────────────────────────

function insidePolygon(x, y, polygon) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i];
    const [xj, yj] = polygon[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function distanceSq(px, py, seg) {
  const [[ax, ay], [bx, by]] = seg;
  const dx = bx - ax;
  const dy = by - ay;
  const len = dx * dx + dy * dy;
  let t = len === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / len;
  t = Math.max(0, Math.min(1, t));
  const x = ax + t * dx - px;
  const y = ay + t * dy - py;
  return x * x + y * y;
}

function rasterise(node, size, strokeWidth) {
  const strokes = [];
  const fills = [];
  for (const element of node) {
    const geometry = elementGeometry(element);
    const attrs = element[1];
    if (attrs.fill && attrs.fill !== 'none') fills.push(...geometry.polygons);
    strokes.push(...geometry.segments);
  }
  const half = strokeWidth / 2;
  const halfSq = half * half;
  const boxes = strokes.map(([[ax, ay], [bx, by]]) => [
    Math.min(ax, bx) - half,
    Math.min(ay, by) - half,
    Math.max(ax, bx) + half,
    Math.max(ay, by) + half,
  ]);
  const scale = 24 / size;
  const alpha = new Uint8Array(size * size);
  const samples = SUPERSAMPLE * SUPERSAMPLE;
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let hits = 0;
      for (let sy = 0; sy < SUPERSAMPLE; sy++) {
        for (let sx = 0; sx < SUPERSAMPLE; sx++) {
          const x = (px + (sx + 0.5) / SUPERSAMPLE) * scale;
          const y = (py + (sy + 0.5) / SUPERSAMPLE) * scale;
          let hit = false;
          for (let i = 0; i < strokes.length && !hit; i++) {
            const box = boxes[i];
            if (x < box[0] || x > box[2] || y < box[1] || y > box[3]) continue;
            if (distanceSq(x, y, strokes[i]) <= halfSq) hit = true;
          }
          for (let i = 0; i < fills.length && !hit; i++) if (insidePolygon(x, y, fills[i])) hit = true;
          if (hit) hits++;
        }
      }
      alpha[py * size + px] = Math.round((hits * 255) / samples);
    }
  }
  return alpha;
}

// ── Output ──────────────────────────────────────────────────────────────────

const ident = (name) => name.replace(/[^A-Za-z0-9]/g, '_');

function cArray(name, alpha) {
  const rows = [];
  for (let i = 0; i < alpha.length; i += 24) rows.push(`  ${Array.from(alpha.slice(i, i + 24)).join(',')},`);
  return `static const uint8_t ${name}[${alpha.length}] = {\n${rows.join('\n')}\n};\n`;
}

function writePreview(path, masks) {
  const cell = 40;
  const perRow = 10;
  const rows = Math.ceil(masks.length / perRow);
  const width = perRow * cell;
  const height = rows * cell;
  const rgb = Buffer.alloc(width * height * 3, 0xff);
  masks.forEach(({ size, alpha }, n) => {
    const ox = (n % perRow) * cell + Math.floor((cell - size) / 2);
    const oy = Math.floor(n / perRow) * cell + Math.floor((cell - size) / 2);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const a = alpha[y * size + x] / 255;
        const i = ((oy + y) * width + ox + x) * 3;
        // Ink #4a2c24 on cream #fbf1de, like a cream button.
        rgb[i] = Math.round(0xfb + (0x4a - 0xfb) * a);
        rgb[i + 1] = Math.round(0xf1 + (0x2c - 0xf1) * a);
        rgb[i + 2] = Math.round(0xde + (0x24 - 0xde) * a);
      }
    }
  });
  writeFileSync(path, png(width, height, rgb));
}

function main() {
  const previewIndex = process.argv.indexOf('--preview');
  const previewPath = previewIndex > 0 ? resolve(process.argv[previewIndex + 1]) : null;
  const lucide = findLucide();
  const keys = readDeckIconKeys();
  const missing = keys.filter((key) => !DECK_ICON_FILES[key]);
  if (missing.length) {
    throw new Error(
      `TWITCH_DECK_ICONS has keys with no lucide icon in tools/gen-icons.mjs: ${missing.join(', ')}. ` +
        'Add them to DECK_ICON_FILES (the same icon as apps/web/components/twitch/deck/deck-art.tsx).',
    );
  }
  const extra = Object.keys(DECK_ICON_FILES).filter((key) => !keys.includes(key));
  if (extra.length) console.warn(`gen-icons: not in TWITCH_DECK_ICONS any more, skipped: ${extra.join(', ')}`);

  const arrays = [];
  const deckRows = [];
  const uiRows = [];
  const previews = [];
  let bytes = 0;
  for (const key of keys) {
    const node = readIconNode(lucide.dir, DECK_ICON_FILES[key]);
    for (const size of DECK_SIZES) {
      const alpha = rasterise(node, size, STROKE_WIDTH);
      const name = `DECK_${ident(key)}_${size}`;
      arrays.push(cArray(name, alpha));
      deckRows.push(`  {"${key}", ${size}, ${name}},`);
      bytes += alpha.length;
      if (size === DECK_SIZES[DECK_SIZES.length - 1]) previews.push({ size, alpha });
    }
  }
  for (const [name, [file, sizes, stroke]] of Object.entries(UI_ICONS)) {
    const node = readIconNode(lucide.dir, file);
    for (const size of sizes) {
      const alpha = rasterise(node, size, stroke);
      const array = `UI_${ident(name)}_${size}`;
      arrays.push(cArray(array, alpha));
      uiRows.push(`  {"${name}", ${size}, ${array}},`);
      bytes += alpha.length;
      previews.push({ size, alpha });
    }
  }

  mkdirSync(outDir, { recursive: true });
  const banner =
    `// GENERATED by tools/gen-icons.mjs from lucide-react ${lucide.version}: do not edit.\n` +
    `// ${keys.length} deck icons at ${DECK_SIZES.join(' and ')} px, stroke ${STROKE_WIDTH}, plus the firmware's UI icons;\n` +
    `// 8-bit alpha masks (${bytes} bytes), tinted with a button's ink when drawn.\n`;
  const cpp =
    `${banner}\n#include "fd_icons.h"\n\n#include <cstring>\n\nnamespace fd {\n\nnamespace {\n\n${arrays.join('\n')}\n` +
    `const IconMask DECK_ICONS[] = {\n${deckRows.join('\n')}\n};\n\n` +
    `const IconMask UI_ICONS[] = {\n${uiRows.join('\n')}\n};\n\n` +
    `const IconMask* find(const IconMask* table, size_t count, const char* key, int size) {\n` +
    `  if (!key || !*key) return nullptr;\n` +
    `  for (size_t i = 0; i < count; i++)\n` +
    `    if (table[i].size == size && std::strcmp(table[i].key, key) == 0) return &table[i];\n` +
    `  return nullptr;\n}\n\n}  // namespace\n\n` +
    `const char* const kLucideVersion = "${lucide.version}";\n` +
    `const size_t kDeckIconCount = ${keys.length};\n\n` +
    `const IconMask* deckIcon(const char* key, int size) {\n` +
    `  return find(DECK_ICONS, sizeof(DECK_ICONS) / sizeof(DECK_ICONS[0]), key, size);\n}\n\n` +
    `const IconMask* uiIcon(const char* name, int size) {\n` +
    `  return find(UI_ICONS, sizeof(UI_ICONS) / sizeof(UI_ICONS[0]), name, size);\n}\n\n}  // namespace fd\n`;
  writeFileSync(join(outDir, 'fd_icons.cpp'), cpp);
  console.log(
    `gen-icons: ${keys.length} deck icons x ${DECK_SIZES.length} sizes + ${uiRows.length} UI icons from lucide-react ${lucide.version} (${bytes} bytes)`,
  );
  if (previewPath) {
    writePreview(previewPath, previews);
    console.log(`gen-icons: preview written to ${previewPath}`);
  }
}

try {
  main();
} catch (error) {
  console.error(`gen-icons: ${error.message}`);
  process.exit(1);
}
