import { describe, expect, it } from 'vitest';
import { drawFrame, isOn, placeOf, spotOf, type Ctx } from './draw';
import { blankDoc, type Clip, type Doc } from './model';
import { frameAt, showsFor } from './still';

const clip = (more: Partial<Clip> = {}): Clip => ({
  id: 'sticker1',
  line: 'element',
  asset: 'picture1',
  start: 0,
  len: 300,
  in: 0,
  volume: 1,
  muted: false,
  ...more,
});
const picture = { width: 400, height: 200 };

describe('where a sticker is', () => {
  it('is the middle at its own size until it is moved', () => {
    expect(spotOf(clip(), picture, 'tall')).toEqual({ x: 540, y: 960, w: 400, h: 200, turn: 0 });
    // A big one is made to fit.
    expect(spotOf(clip(), { width: 4000, height: 2000 }, 'tall').w).toBeCloseTo(486);
  });

  it('keeps its corner and its size when the shape of the video changes', () => {
    const place = { x: 0.9, y: 0.1, w: 300, turn: 20 };
    const tall = spotOf(clip({ place }), picture, 'tall');
    const wide = spotOf(clip({ place }), picture, 'wide');
    expect(tall).toEqual({ x: 972, y: 192, w: 300, h: 150, turn: 20 });
    expect(wide).toEqual({ x: 1728, y: 108, w: 300, h: 150, turn: 20 });
    expect(placeOf(tall, 'tall')).toEqual(place);
  });

  it('knows whether a point is on it, also when it is turned', () => {
    const spot = { x: 500, y: 500, w: 400, h: 100, turn: 0 };
    expect(isOn(spot, 690, 540)).toBe(true);
    expect(isOn(spot, 540, 690)).toBe(false);
    expect(isOn({ ...spot, turn: 90 }, 540, 690)).toBe(true);
    expect(isOn({ ...spot, turn: 90 }, 690, 540)).toBe(false);
    expect(isOn({ ...spot, turn: 45 }, 600, 600)).toBe(true);
    expect(isOn({ ...spot, turn: 45 }, 600, 400)).toBe(false);
  });
});

describe('drawing', () => {
  const draw = (doc: Doc, tick = 10) => {
    const did: unknown[] = [];
    const note =
      (name: string) =>
      (...args: number[]) =>
        void did.push([name, ...args.map((n) => Math.round(n * 1000) / 1000)]);
    const ctx = {
      fillRect: () => undefined,
      save: note('save'),
      restore: note('restore'),
      translate: note('translate'),
      rotate: note('rotate'),
    } as unknown as Ctx;
    drawFrame(ctx, doc, tick, (each) => ({
      ...picture,
      draw: (_, x, y, w, h) => note(each.id)(x, y, w, h),
    }));
    return did;
  };
  const doc = (...clips: Clip[]): Doc => ({ ...blankDoc(), clips });

  it('puts the newest sticker in front, and all of them over the video', () => {
    const did = draw(
      doc(
        clip({ id: 'back', place: { x: 0.5, y: 0.5, w: 100, turn: 0 } }),
        clip({ id: 'front' }),
        clip({ id: 'video', line: 'video' }),
      ),
    );
    expect(did).toEqual([
      ['video', 0, 690, 1080, 540],
      ['back', 490, 935, 100, 50],
      ['front', 340, 860, 400, 200],
    ]);
  });

  it('isn’t turned for good when a turned one can’t be drawn', () => {
    const did: string[] = [];
    const ctx = {
      fillRect: () => undefined,
      save: () => did.push('save'),
      restore: () => did.push('restore'),
      translate: () => undefined,
      rotate: () => undefined,
    } as unknown as Ctx;
    const turned = doc(clip({ place: { x: 0.5, y: 0.5, w: 200, turn: 90 } }));
    const closed = () => {
      throw new Error('closed');
    };
    expect(() => drawFrame(ctx, turned, 10, () => ({ ...picture, draw: closed }))).toThrow();
    expect(did).toEqual(['save', 'restore']);
  });

  it('turns it around its middle', () => {
    expect(draw(doc(clip({ place: { x: 0.5, y: 0.5, w: 200, turn: 90 } })))).toEqual([
      ['save'],
      ['translate', 540, 960],
      ['rotate', 1.571],
      ['sticker1', -100, -50, 200, 100],
      ['restore'],
    ]);
  });
});

describe('a sticker that moves', () => {
  it('shows each picture for its own time and goes round', () => {
    const ends = [100, 150, 400];
    const at = [0, 99, 100, 149, 150, 399, 400, 499, 550, 4000 * 400 + 120];
    expect(at.map((ms) => frameAt(ends, ms))).toEqual([0, 0, 1, 1, 2, 2, 0, 0, 2, 1]);
    expect(frameAt([0], 1234)).toBe(0);
  });

  it('takes a picture without a length of its own as browsers do', () => {
    expect([undefined, null, 0, 10_000, 40_000].map(showsFor)).toEqual([100, 100, 100, 100, 40]);
  });
});
