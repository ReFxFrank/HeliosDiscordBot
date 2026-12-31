import { describe, expect, it } from 'vitest';
import { blankDoc, docSchema, markOf, SIDES, SPEEDS, USUAL, type Asset, type Doc } from './model';
import { setQuality } from './ops';
import {
  bytesOf,
  fileName,
  framesOf,
  madeWith,
  originalOf,
  pixels,
  qualityOf,
  stepOf,
} from './quality';

const doc = (len: number): Doc => ({
  ...blankDoc(),
  clips: [
    { id: 'aaaaaa', line: 'video', asset: 'bbbbbb', start: 0, len, in: 0, volume: 1, muted: false },
  ],
});

describe('quality', () => {
  it('is 1080p at 60 until something else is chosen, also for older projects', () => {
    const old = blankDoc();
    expect(docSchema.parse(old)).toEqual(old);
    expect(qualityOf(old)).toEqual(USUAL);
    expect(setQuality(old, USUAL)).toBe(old);
    const small = setQuality(old, { side: 720, fps: 30 });
    expect(docSchema.parse(small)).toEqual(small);
    // Otherwise a save with only this change could be taken for an older one.
    expect(markOf('a', small)).not.toBe(markOf('a', old));
    expect(docSchema.safeParse({ ...old, quality: { side: 999, fps: 60 } }).success).toBe(false);
  });

  it('has whole, even sizes in the right shape', () => {
    expect(pixels('tall', 1080)).toEqual({ w: 1080, h: 1920, scale: 1 });
    expect(pixels('wide', 2160)).toEqual({ w: 3840, h: 2160, scale: 2 });
    for (const side of SIDES) {
      const { w, h } = pixels('tall', side);
      expect([w, w % 2, h % 2, h * 9]).toEqual([side, 0, 0, w * 16]);
    }
  });

  it('asks for a codec level that allows the size and speed', () => {
    // From the H.264 standard: blocks per frame and per second for each level.
    const levels: Record<string, [number, number]> = {
      '1f': [3600, 108_000],
      '20': [5120, 216_000],
      '28': [8192, 245_760],
      '2a': [8704, 522_240],
      '32': [22_080, 589_824],
      '33': [36_864, 983_040],
      '34': [36_864, 2_073_600],
    };
    for (const side of SIDES) {
      for (const fps of SPEEDS) {
        const { w, h } = pixels('tall', side);
        const blocks = Math.ceil(w / 16) * Math.ceil(h / 16);
        const [frame, second] = levels[madeWith({ side, fps }).codec.slice(-2)]!;
        expect(blocks).toBeLessThanOrEqual(frame);
        expect(blocks * fps).toBeLessThanOrEqual(second);
      }
    }
  });

  it('knows from which resolution on nothing is gained', () => {
    const of = (shape: Doc['shape'], width: number, height: number) =>
      originalOf(
        { ...doc(60), shape },
        new Map([['bbbbbb', { meta: { width, height } } as Asset]]),
      );
    expect(of('wide', 1920, 1080)).toEqual({ side: 1080, enough: 1080 });
    expect(of('tall', 1080, 1920)).toEqual({ side: 1080, enough: 1080 });
    expect(of('wide', 1280, 720)).toEqual({ side: 720, enough: 720 });
    // Drawn across a tall video, only 4K has as many pixels as the recording.
    expect(of('tall', 1920, 1080)).toEqual({ side: 1080, enough: 2160 });
    expect(of('tall', 1280, 720)).toEqual({ side: 720, enough: 1440 });
    expect(originalOf(blankDoc(), new Map())).toEqual({ side: 0, enough: 0 });
  });

  it('counts frames so that the last bit is never cut off', () => {
    expect(framesOf(doc(601))).toBe(601);
    const slow = setQuality(doc(601), { side: 1080, fps: 30 });
    expect([stepOf(qualityOf(slow)), framesOf(slow)]).toEqual([2, 301]);
    expect(Math.round(bytesOf(doc(3600)) / 1e6)).toBe(106);
  });

  it('makes a file name every computer takes', () => {
    expect(fileName('Spooky swamp night')).toBe('Spooky swamp night.mp4');
    expect(fileName('what?! 10/10: "best" clip...')).toBe('what ! 10 10 best clip.mp4');
    expect(fileName(' ... ')).toBe('Video.mp4');
    expect(fileName('con')).toBe('con video.mp4');
    expect(fileName('~high\u200blights')).toBe('highlights.mp4');
    expect(fileName('🐸 frogs')).toBe('🐸 frogs.mp4');
  });
});
