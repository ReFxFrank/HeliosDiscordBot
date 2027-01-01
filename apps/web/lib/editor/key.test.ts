import { describe, expect, it } from 'vitest';
import { fromHsv, hexOf, readHex, rgbOf, toHsv, type Rgb } from './colour';
import { apart, edgeOf, measureOf, taken, takeFrom, usualBy } from './key';
import { backOf, setBack, setKey, setLayout, USUAL_CUTS, withBack } from './layouts';
import { blankDoc, docSchema, markOf, type Clip, type Doc } from './model';
import { between, partOf, split } from './ops';

const clip = (id: string, more: Partial<Clip> = {}): Clip => ({
  ...{ id, line: 'video', asset: 'asset1', start: 0, len: 60, in: 0, volume: 1, muted: false },
  ...more,
});
const doc = (...clips: Clip[]): Doc => ({ ...blankDoc(), clips });
const of = (rgb: Rgb): Rgb => [rgb[0] / 255, rgb[1] / 255, rgb[2] / 255];

describe('colours', () => {
  it('are read as they are typed', () => {
    expect(readHex('#1F6b47')).toBe('#1f6b47');
    expect(readHex(' 0f8 ')).toBe('#00ff88');
    for (const text of ['', '#12', '12345g', '1234567']) expect(readHex(text)).toBeNull();
  });

  it('come back the same from the wheel', () => {
    for (let r = 0; r < 256; r += 15) {
      for (let g = 0; g < 256; g += 17) {
        for (let b = 0; b < 256; b += 51) {
          expect(fromHsv(toHsv([r, g, b]))).toEqual([r, g, b]);
        }
      }
    }
    expect(toHsv([0, 255, 0])).toEqual([120, 1, 1]);
    expect(hexOf(rgbOf('#2e8b57'))).toBe('#2e8b57');
  });
});

describe('taking a colour out', () => {
  const black = measureOf({ colour: '#000000', by: usualBy('#000000') });
  const green = measureOf({ colour: '#00b140', by: usualBy('#00b140') });

  it('takes black away, also with the noise of a recording, and leaves dark outlines', () => {
    for (const rgb of [
      [0, 0, 0],
      [3, 2, 4],
      [6, 6, 6],
    ] as const) {
      expect(taken(of(rgb), black)).toEqual([0, 0, 0, 0]);
    }
    // The outline and the dark legs of the drawing this was made for.
    expect(taken(of([40, 41, 40]), black)[3]).toBe(1);
    expect(taken(of([47, 28, 31]), black)[3]).toBeGreaterThan(0.95);
    expect(taken(of([255, 255, 255]), black)).toEqual([1, 1, 1, 1]);
  });

  it('takes a green screen away with its shadows, and leaves a person', () => {
    for (const rgb of [
      [0, 177, 64],
      [0, 150, 55],
      [20, 185, 80],
    ] as const) {
      expect(taken(of(rgb), green)[3]).toBe(0);
    }
    for (const rgb of [
      [224, 172, 140],
      [30, 25, 25],
      [240, 240, 240],
      [40, 60, 160],
    ] as const) {
      expect(taken(of(rgb), green)).toEqual([...of(rgb).map((n) => expect.closeTo(n, 5)), 1]);
    }
  });

  it('leaves no green around an edge', () => {
    const half = of([112, 175, 102]);
    const [r, g, b, solid] = taken(half, green);
    expect(solid).toBeGreaterThan(0.2);
    expect(solid).toBeLessThanOrEqual(1);
    // Less green than before, seen on its own.
    expect(g / solid - (r + b) / 2 / solid).toBeLessThanOrEqual(half[1] - (half[0] + half[2]) / 2);
  });

  it('never makes a colour brighter than it can be', () => {
    for (const measure of [black, green, measureOf({ colour: '#ffffff', by: 1 })]) {
      for (let i = 0; i < 4096; i++) {
        const rgb = of([(i & 15) * 17, ((i >> 4) & 15) * 17, (i >> 8) * 17]);
        const [r, g, b, solid] = taken(rgb, measure);
        expect(Math.min(r, g, b)).toBeGreaterThanOrEqual(0);
        expect(Math.max(r, g, b)).toBeLessThanOrEqual(solid);
      }
    }
  });

  it('takes more the higher it is set', () => {
    const at = (by: number) => taken(of([60, 60, 60]), measureOf({ colour: '#000000', by }))[3];
    expect(at(0.05)).toBe(1);
    expect(at(0.7)).toBeLessThan(1);
    expect(at(1)).toBeLessThan(at(0.7));
    expect(apart([0, 0, 0], black)).toBe(0);
  });

  it('works on a whole picture', () => {
    const data = new Uint8ClampedArray([0, 0, 0, 255, 200, 100, 50, 255]);
    takeFrom(data, black);
    expect([...data]).toEqual([0, 0, 0, 0, 200, 100, 50, 255]);
  });
});

describe('a plain background', () => {
  const picture = (at: (x: number, y: number) => Rgb) => {
    const data = new Uint8ClampedArray(64 * 64 * 4);
    for (let i = 0; i < 64 * 64; i++) data.set([...at(i % 64, i >> 6), 255], i * 4);
    return edgeOf(data, 64, 64);
  };
  const inside = (x: number, y: number) => x > 20 && x < 44 && y > 20 && y < 50;

  it('is known by its edges', () => {
    expect(picture((x, y) => (inside(x, y) ? [200, 180, 90] : [0, 0, 0]))).toEqual({
      colour: '#000000',
      plain: true,
    });
    expect(picture((x, y) => (inside(x, y) ? [200, 30, 90] : [1, 177, 64])).colour).toBe('#01b140');
  });

  it('is known too when somebody is cut off at the bottom', () => {
    const half = (x: number, y: number) => x > 12 && x < 52 && y > 20;
    expect(picture((x, y) => (half(x, y) ? [200, 180, 90] : [0, 0, 0]))).toEqual({
      colour: '#000000',
      plain: true,
    });
  });

  it('isn’t a dark moment, or a game', () => {
    expect(picture(() => [0, 0, 0]).plain).toBe(false);
    expect(picture((x, y) => [x * 4, y * 4, 30]).plain).toBe(false);
    // Black bars above and below only.
    expect(picture((x, y) => (y < 8 || y > 55 ? [0, 0, 0] : [90, x * 3, 60])).plain).toBe(false);
  });
});

describe('in a project', () => {
  const key = { colour: '#000000', by: 0.35 };

  it('belongs to the recording, so cuts and separate videos have it too', () => {
    const with1 = setKey(doc(clip('clip01')), 'asset1', key);
    expect(docSchema.parse(with1)).toEqual(with1);
    expect(split(with1, 'clip01', 30, 'clip02').keys).toEqual({ asset1: key });
    expect(partOf(with1, 10, 20).keys).toEqual({ asset1: key });
    expect(setKey(with1, 'asset1', { by: 0.35, colour: '#000000' })).toBe(with1);
    expect(setKey(with1, 'asset1', null)).toEqual(doc(clip('clip01')));
    expect(markOf('a', with1)).not.toBe(markOf('a', doc(clip('clip01'))));
  });

  it('a colour is a background like the others', () => {
    const one = setBack(doc(clip('clip01')), null, '#2e8b57', USUAL_CUTS);
    expect(docSchema.parse(one)).toEqual(one);
    expect(backOf(one.layouts!.tall!)).toBe('#2e8b57');
    expect(setBack(one, null, '#2e8b57', USUAL_CUTS)).toBe(one);
    const other = setBack(one, null, '#2e8b58', USUAL_CUTS);
    expect(markOf('a', other)).not.toBe(markOf('a', one));
    expect(setBack(other, null, 'clear', USUAL_CUTS).layouts!.tall).toEqual({
      areas: [],
      cuts: USUAL_CUTS,
      clear: true,
    });
    const layout = withBack({ areas: [], cuts: USUAL_CUTS }, '#2e8b57');
    expect(setLayout(doc(), 'tall', layout).layouts!.tall!.colour).toBe('#2e8b57');
    for (const colour of ['red', '#FFFFFF', '#fff']) {
      const bad = { ...doc(), layouts: { tall: { ...layout, colour } } };
      expect(docSchema.safeParse(bad).success).toBe(false);
    }
  });
});

describe('from one to another', () => {
  const LINES = ['effect', 'element', 'alert', 'video', 'audio', 'sound'] as const;
  const five = doc(
    ...[0, 1, 2, 3, 4].map((i) => clip(`video${i}`, { start: i * 60 })),
    clip('sticker', { line: 'element', start: 70, len: 20 }),
    clip('sticker2', { line: 'element', start: 280, len: 20 }),
    clip('alert0', { line: 'alert', start: 100, len: 50 }),
    clip('music0', { line: 'audio', start: 0, len: 300 }),
  );

  it('is everything in between on the same line, whichever way', () => {
    const want = ['video1', 'video2', 'video3'];
    expect(between(five, 'video1', 'video3', LINES)).toEqual(want);
    expect(between(five, 'video3', 'video1', LINES)).toEqual(want);
    expect(between(five, 'video2', 'video2', LINES)).toEqual(['video2']);
  });

  it('takes the lines in between along', () => {
    expect(between(five, 'sticker', 'video3', LINES).sort()).toEqual(
      ['alert0', 'sticker', 'video1', 'video2', 'video3'].sort(),
    );
  });
});
