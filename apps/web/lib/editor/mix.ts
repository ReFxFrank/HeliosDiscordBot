import { endOf, gainOf, SAMPLES_PER_TICK, type Clip, type Doc } from './model';

/**
 * The one sound mixer, for the preview and for the export. The preview volume
 * is not in here, so it can never end up in an export.
 */

/** Two channels at 48 kHz. */
export interface Pcm {
  l: Float32Array;
  r: Float32Array;
}

/** A clip's file from sample `from` on, `frames` long; null while it isn't loaded. */
export type ReadPcm = (clip: Clip, from: number, frames: number) => Pcm | null;

/**
 * From this level on it is called too loud. A good recording can already peak
 * a hair over 1, which nobody hears; this is 1 dB over.
 */
export const TOO_LOUD = 1.12;

/** 2 ms, so a clip that starts mid-sound doesn't click. */
const EASE = 96;

/** Whether `next` plays on where `clip` stopped, so the join must stay untouched. */
const playsOn = (doc: Doc, clip: Clip, next: Clip): boolean =>
  next.line === clip.line &&
  next.asset === clip.asset &&
  next.start === endOf(clip) &&
  next.in === clip.in + clip.len &&
  gainOf(doc, next) === gainOf(doc, clip);

/**
 * Mixes `frames` samples from sample `from` of the timeline. Gives the loudest
 * level back: over 1 is louder than a video can hold and sounds distorted.
 */
export function mix(doc: Doc, from: number, frames: number, read: ReadPcm, out: Pcm): number {
  out.l.fill(0);
  out.r.fill(0);
  for (const clip of doc.clips) {
    const gain = gainOf(doc, clip);
    if (gain === 0) continue;
    const begin = clip.start * SAMPLES_PER_TICK;
    const end = endOf(clip) * SAMPLES_PER_TICK;
    const a = Math.max(from, begin);
    const b = Math.min(from + frames, end);
    if (a >= b) continue;
    const pcm = read(clip, clip.in * SAMPLES_PER_TICK + (a - begin), b - a);
    if (!pcm) continue;
    const easeIn = !doc.clips.some((each) => playsOn(doc, each, clip));
    const easeOut = !doc.clips.some((each) => playsOn(doc, clip, each));
    for (let i = 0; i < b - a; i++) {
      const at = a + i;
      let g = gain;
      if (easeIn && at - begin < EASE) g *= (at - begin) / EASE;
      if (easeOut && end - at <= EASE) g *= (end - at - 1) / EASE;
      const o = at - from;
      out.l[o] = (out.l[o] ?? 0) + (pcm.l[i] ?? 0) * g;
      out.r[o] = (out.r[o] ?? 0) + (pcm.r[i] ?? 0) * g;
    }
  }
  let peak = 0;
  for (const side of [out.l, out.r]) {
    for (let i = 0; i < frames; i++) {
      const v = side[i] ?? 0;
      const size = Math.abs(v);
      if (size > peak) peak = size;
      // What a video can't hold is cut off here, so the preview distorts just like the export.
      if (size > 1) side[i] = Math.sign(v);
    }
  }
  return peak;
}

const TAPS = 16;

interface Filter {
  /** Samples on each side of the middle one that count. */
  half: number;
  /** How many different places between two samples the result can fall on. */
  places: number;
  /** For each of those, how much every sample around it counts. */
  weights: Float32Array;
}
const filters = new Map<string, Filter>();

/** Worked out once for each pair of rates: doing it for every sample is far too slow to play. */
function filterFor(inRate: number, outRate: number): Filter {
  const key = `${inRate}:${outRate}`;
  const had = filters.get(key);
  if (had) return had;
  let shared = inRate;
  for (let rest = outRate; rest;) [shared, rest] = [rest, shared % rest];
  const places = outRate / shared;
  // Going down, what the lower rate can't hold is filtered out first.
  const cut = Math.min(1, outRate / inRate) * 0.97;
  const half = Math.ceil(TAPS / cut);
  const size = 2 * half;
  const weights = new Float32Array(places * size);
  for (let place = 0; place < places; place++) {
    const at = place * size;
    let total = 0;
    for (let k = 0; k < size; k++) {
      const x = place / places + half - 1 - k;
      const window = 0.5 + 0.5 * Math.cos((Math.PI * x) / half);
      const angle = Math.PI * x * cut;
      const w = window * (Math.abs(angle) < 1e-9 ? 1 : Math.sin(angle) / angle);
      weights[at + k] = w;
      total += w;
    }
    for (let k = 0; k < size; k++) weights[at + k] = (weights[at + k] ?? 0) / total;
  }
  const filter = { half, places, weights };
  filters.set(key, filter);
  return filter;
}

/**
 * Changes a sound's sample rate. `at0` is where `input[0]` is in the file, in
 * its own samples; the result starts at sample `from` of the file at `outRate`.
 * It only depends on where in the file a sample is, so pieces made one by one
 * join without a seam.
 */
export function resample(
  input: Float32Array,
  inRate: number,
  at0: number,
  outRate: number,
  from: number,
  frames: number,
): Float32Array {
  const out = new Float32Array(frames);
  if (inRate === outRate) {
    for (let i = 0; i < frames; i++) out[i] = input[from + i - at0] ?? 0;
    return out;
  }
  const { half, places, weights } = filterFor(inRate, outRate);
  const size = 2 * half;
  const step = (inRate * places) / outRate;
  for (let i = 0; i < frames; i++) {
    // Whole numbers all the way, so hours into a file it is still exact.
    const pos = (from + i) * step;
    const whole = Math.floor(pos / places);
    const at = (pos - whole * places) * size;
    const first = whole - at0 - half + 1;
    let sum = 0;
    const stop = Math.min(size, input.length - first);
    for (let k = Math.max(0, -first); k < stop; k++) {
      sum += (input[first + k] ?? 0) * (weights[at + k] ?? 0);
    }
    out[i] = sum;
  }
  return out;
}
