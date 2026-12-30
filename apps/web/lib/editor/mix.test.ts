import { describe, expect, it } from 'vitest';
import { fit, seenAt } from './draw';
import { mix, resample, type Pcm, type ReadPcm } from './mix';
import { blankDoc, type Clip, type Doc } from './model';
import { patchClip, patchLevel, split } from './ops';

const pcm = (frames: number): Pcm => ({ l: new Float32Array(frames), r: new Float32Array(frames) });
/** A file whose sample n is a slow, never repeating ramp, so a wrong place shows. */
const value = (n: number) => Math.sin(n * 0.0123) * 0.4 + 0.1;
const read: ReadPcm = (_, from, frames) => {
  const out = pcm(frames);
  for (let i = 0; i < frames; i++) {
    out.l[i] = value(from + i);
    out.r[i] = -value(from + i);
  }
  return out;
};
const clip = (id: string, line: Clip['line'], start: number, len: number, at = 0): Clip => ({
  id,
  line,
  asset: 'file01',
  start,
  len,
  in: at,
  volume: 1,
  muted: false,
});
const doc = (...clips: Clip[]): Doc => ({ ...blankDoc(), clips });
const render = (d: Doc, frames: number, block: number) => {
  const all = pcm(frames);
  for (let at = 0; at < frames; at += block) {
    const size = Math.min(block, frames - at);
    const out = pcm(size);
    mix(d, at, size, read, out);
    all.l.set(out.l, at);
    all.r.set(out.r, at);
  }
  return all;
};

describe('the mixer', () => {
  const one = doc(clip('a', 'video', 6, 60, 30));

  it('plays the right part of the file at the right time', () => {
    const out = render(one, 60_000, 60_000);
    expect(out.l[4799]).toBe(0);
    expect(out.l[4800 + 5000]).toBeCloseTo(value(30 * 800 + 5000), 6);
    expect(out.r[4800 + 5000]).toBeCloseTo(-value(30 * 800 + 5000), 6);
    expect(out.l[4800 + 48_000]).toBe(0);
  });

  it('sounds the same in small blocks and in one go', () => {
    const d = doc(...one.clips, clip('b', 'sound', 20, 30), clip('c', 'audio', 0, 70, 9));
    expect(render(d, 60_000, 4800)).toEqual(render(d, 60_000, 60_000));
  });

  it('a cut can’t be heard', () => {
    expect(render(split(one, 'a', 33, 'z'), 60_000, 4800)).toEqual(render(one, 60_000, 4800));
  });

  it('follows the clip’s and the line’s volume', () => {
    const at = 20_000;
    const full = render(one, 40_000, 4800).l[at]!;
    const half = render(patchClip(one, 'a', { volume: 0.5 }), 40_000, 4800).l[at]!;
    expect(half).toBeCloseTo(full / 2, 6);
    const both = patchLevel(patchClip(one, 'a', { volume: 0.5 }), 'video', { volume: 1.2 });
    expect(render(both, 40_000, 4800).l[at]!).toBeCloseTo(full * 0.6, 6);
    expect(render(patchLevel(one, 'video', { muted: true }), 40_000, 4800).l[at]).toBe(0);
  });

  it('says when it gets too loud', () => {
    const out = pcm(48_000);
    expect(mix(one, 0, 48_000, read, out)).toBeLessThan(1);
    const loud = doc(
      { ...clip('a', 'video', 0, 60), volume: 2 },
      { ...clip('b', 'audio', 0, 60), volume: 2 },
    );
    expect(mix(loud, 0, 48_000, read, out)).toBeGreaterThan(1);
  });
});

describe('changing the sample rate', () => {
  const tone = (rate: number, seconds: number, hz: number) =>
    Float32Array.from({ length: rate * seconds }, (_, n) =>
      Math.sin((2 * Math.PI * hz * n) / rate),
    );

  it('keeps the tone and its timing', () => {
    for (const rate of [44_100, 22_050, 96_000]) {
      const out = resample(tone(rate, 1, 1000), rate, 0, 48_000, 4800, 9600);
      const want = tone(48_000, 1, 1000).subarray(4800, 14_400);
      const worst = Math.max(...out.map((v, i) => Math.abs(v - want[i]!)));
      expect(worst, `${rate}`).toBeLessThan(0.003);
    }
  });

  it('joins pieces without a seam', () => {
    const input = tone(44_100, 1, 700);
    const whole = resample(input, 44_100, 0, 48_000, 10_000, 8000);
    const a = resample(input.subarray(8000, 14_000), 44_100, 8000, 48_000, 10_000, 4000);
    const b = resample(input.subarray(12_000, 18_000), 44_100, 12_000, 48_000, 14_000, 4000);
    const worst = Math.max(...[...a, ...b].map((v, i) => Math.abs(v - whole[i]!)));
    expect(worst).toBeLessThan(1e-5);
  });

  it('is quick enough to play several at once', () => {
    const input = tone(44_100, 1.3, 700);
    resample(input, 44_100, 0, 48_000, 0, 48_000);
    const start = performance.now();
    for (let i = 0; i < 20; i++) resample(input, 44_100, 0, 48_000, 0, 48_000);
    // 20 seconds of sound; it takes about 0.1 s, it once took 5.
    expect(performance.now() - start).toBeLessThan(1500);
  });

  it('stays exact hours into a recording', () => {
    const hours = 3 * 3600;
    const near = resample(tone(44_100, 1, 700), 44_100, 0, 48_000, 4800, 4800);
    const far = resample(
      tone(44_100, 1, 700),
      44_100,
      hours * 44_100,
      48_000,
      hours * 48_000 + 4800,
      4800,
    );
    expect(far).toEqual(near);
  });

  it('filters out what a lower rate can’t hold', () => {
    const out = resample(tone(96_000, 1, 30_000), 96_000, 0, 48_000, 4800, 4800);
    expect(Math.max(...out.map(Math.abs))).toBeLessThan(0.02);
  });
});

describe('the picture', () => {
  it('is whole and never stretched', () => {
    expect(fit({ width: 1920, height: 1080 }, { w: 1080, h: 1920 }, 1, true)).toEqual({
      x: 0,
      y: 656.25,
      w: 1080,
      h: 607.5,
    });
    const small = fit({ width: 100, height: 50 }, { w: 1080, h: 1920 }, 0.45, false);
    expect([small.w, small.h]).toEqual([100, 50]);
  });

  it('has the video at the back and alerts in front', () => {
    const d = doc(
      clip('al', 'alert', 0, 10),
      clip('so', 'sound', 0, 10),
      clip('el', 'element', 0, 10),
      clip('v1', 'video', 0, 10),
      clip('v2', 'video', 10, 10),
    );
    expect(seenAt(d, 5).map((c) => c.id)).toEqual(['v1', 'el', 'al']);
    expect(seenAt(d, 10).map((c) => c.id)).toEqual(['v2']);
  });
});
