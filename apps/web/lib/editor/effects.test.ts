import { describe, expect, it } from 'vitest';
import { drawFrame, type Ctx } from './draw';
import {
  aimOf,
  driftAt,
  drifted,
  EFFECT_NAMES,
  motionAt,
  NEW_EFFECT,
  undrifted,
  viewAt,
} from './effects';
import {
  frameOf,
  blankDoc,
  docEnd,
  docSchema,
  EFFECTS,
  endOf,
  lastEnd,
  markOf,
  MAX_TICKS,
  SIZE,
  type Clip,
  type Doc,
  type Effect,
  type Fx,
} from './model';
import { cutTargets, partOf, remove, rowsOf, setEffect, setFx, split, trim } from './ops';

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
const video = (more: Partial<Clip> = {}) =>
  clip({ id: 'video001', line: 'video', asset: 'movie001', len: 600, ...more });
const effect = (what: Effect, more: Partial<Clip> = {}) =>
  clip({ id: 'effect01', line: 'effect', asset: '', start: 60, len: 180, effect: what, ...more });
const doc = (...clips: Clip[]): Doc => ({ ...blankDoc(), clips });
const ticks = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => from + i);
const ALL_FX: Fx = {
  zoom: { way: 'in', by: 0.5 },
  move: { way: 'left', by: 0.2, swings: true },
  shake: 1,
  enter: { how: 'pop', len: 30 },
  leave: { how: 'fade', len: 30 },
};

describe('an effect on the videos', () => {
  it('does nothing before, after, or without it', () => {
    const with1 = doc(video(), effect(NEW_EFFECT.shake.effect));
    expect([0, 59, 240, 599].map((tick) => viewAt(with1, tick))).toEqual([null, null, null, null]);
    expect(viewAt(with1, 100)).not.toBeNull();
    expect(viewAt(doc(video()), 100)).toBeNull();
  });

  it('never shows what is beside the picture, however strong and however many', () => {
    for (const shape of ['tall', 'wide'] as const) {
      const { w, h } = SIZE[shape];
      for (const kind of EFFECTS) {
        for (const to of [{ x: 0, y: 1 }, { x: 0.8, y: 0.3 }, undefined]) {
          const strong = effect({ kind, by: kind === 'shake' ? 1 : 2, to });
          const also = effect({ kind: 'shake', by: 1 }, { id: 'effect02', start: 30, len: 100 });
          const both = { ...doc(video(), strong, also), shape };
          for (const tick of ticks(0, 300)) {
            const view = viewAt(both, tick) ?? { by: 1, x: 0, y: 0 };
            expect(view.x).toBeLessThanOrEqual(1e-6);
            expect(view.y).toBeLessThanOrEqual(1e-6);
            expect(view.x + view.by * w).toBeGreaterThanOrEqual(w - 1e-6);
            expect(view.y + view.by * h).toBeGreaterThanOrEqual(h - 1e-6);
          }
        }
      }
    }
  });

  it('goes to the spot, and glides back unless it jumps', () => {
    const { w, h } = SIZE.tall;
    const to = { x: 0.6, y: 0.4 };
    const zoomed = doc(video(), effect({ kind: 'to', by: 1, to }));
    const view = viewAt(zoomed, 150)!;
    expect(view.by).toBe(2);
    // The spot is in the middle now.
    expect(view.by * to.x * w + view.x).toBeCloseTo(w / 2);
    expect(view.by * to.y * h + view.y).toBeCloseTo(h / 2);
    expect(viewAt(zoomed, 239)!.by).toBeLessThan(1.02);
    expect(viewAt(setEffect(zoomed, ['effect01'], { jump: true }), 239)!.by).toBe(2);
    // As close to a corner as there is picture.
    expect(aimOf({ by: 1, to: { x: 0, y: 1 } })).toEqual({ x: 0.25, y: 0.75 });
  });

  it('goes to the same spot while another zoom is going on, whichever came first', () => {
    const { w, h } = SIZE.tall;
    const to = effect({ kind: 'to', by: 1, to: { x: 0.6, y: 0.4 } });
    const near = effect({ kind: 'in', by: 0.5 }, { id: 'effect02', start: 0, len: 400 });
    for (const both of [doc(video(), to, near), doc(video(), near, to)]) {
      const view = viewAt(both, 150)!;
      expect(view.by * 0.6 * w + view.x).toBeCloseTo(w / 2);
      expect(view.by * 0.4 * h + view.y).toBeCloseTo(h / 2);
    }
  });

  it('starts close with a zoom out, and ends as it was', () => {
    const out = doc(video(), effect({ kind: 'out', by: 0.5 }));
    expect(viewAt(out, 60)!.by).toBe(1.5);
    expect(viewAt(out, 239)!.by).toBeCloseTo(1, 3);
  });

  it('never jumps to another place from one tick to the next', () => {
    const zoomed = doc(video(), effect({ kind: 'to', by: 2, to: { x: 0.9, y: 0.1 } }));
    let last = 1;
    for (const tick of ticks(60, 241)) {
      const by = viewAt(zoomed, tick)?.by ?? 1;
      expect(Math.abs(by - last)).toBeLessThan(0.12);
      last = by;
    }
  });

  it('doesn’t make the video longer, and shares its line with others', () => {
    const late = doc(video(), effect(NEW_EFFECT.in.effect, { start: 500, len: 400 }));
    expect([docEnd(late), lastEnd(late)]).toEqual([600, 900]);
    const two = doc(
      effect(NEW_EFFECT.in.effect),
      effect(NEW_EFFECT.shake.effect, { id: 'other1' }),
    );
    expect(rowsOf(two, 'effect').count).toBe(2);
  });

  it('keeps its strength in range', () => {
    const one = doc(video(), effect(NEW_EFFECT.shake.effect));
    expect(setEffect(one, ['effect01'], { by: 9 }).clips[1]!.effect!.by).toBe(1);
    expect(setEffect(one, ['effect01'], { by: 0.4 })).toBe(one);
    expect(setEffect(one, ['video001'], { by: 1 })).toBe(one);
    const zoom = doc(effect({ kind: 'to', by: 1 }));
    const aimed = setEffect(zoom, ['effect01'], { to: { x: -3, y: 2 } });
    expect(aimed.clips[0]!.effect!.to).toEqual({ x: 0, y: 1 });
  });
});

describe('the effects of a sticker', () => {
  const at = (fx: Fx, tick: number) => motionAt(clip({ fx }), tick, 'tall')!;

  it('starts where it was put and ends as far as was asked', () => {
    const fx: Fx = { zoom: { way: 'in', by: 0.5 }, move: { way: 'up', by: 0.25 } };
    expect(at(fx, 0)).toEqual({ x: 0, y: 0, by: 1, turn: 0, pin: 'c', see: 1 });
    const end = motionAt(clip({ fx }), 300, 'tall')!;
    expect(end.by).toBeCloseTo(1.5);
    expect(end.y).toBeCloseTo(-480);
    expect(at({ zoom: { way: 'out', by: 1 } }, 299).by).toBeCloseTo(0.5, 3);
  });

  it('goes back and forth', () => {
    const fx: Fx = { move: { way: 'right', by: 0.5, swings: true } };
    expect([0, 60, 120, 180].map((tick) => Math.round(at(fx, tick).x))).toEqual([0, 540, 0, 540]);
  });

  it('appears and disappears, also when it is short', () => {
    const fx: Fx = { enter: { how: 'fade', len: 30 }, leave: { how: 'pop', len: 30 } };
    expect([0, 15, 30, 270].map((tick) => at(fx, tick).see)).toEqual([0, 0.5, 1, 1]);
    expect(at(fx, 270).by).toBe(1);
    expect(at(fx, 299).by).toBeLessThan(0.2);
    const short = motionAt(clip({ fx, len: 20 }), 10, 'tall')!;
    expect([short.see, short.by]).toEqual([1, 1]);
  });

  it('shakes the same way every time, around its place', () => {
    const all = ticks(0, 300).map((tick) => at({ shake: 1 }, tick));
    expect(all).toEqual(ticks(0, 300).map((tick) => at({ shake: 1 }, tick)));
    expect(Math.max(...all.map(({ x }) => Math.abs(x)))).toBeLessThanOrEqual(60.001);
    expect(Math.max(...all.map(({ x }) => Math.abs(x)))).toBeGreaterThan(30);
    expect(Math.abs(all.reduce((sum, { x }) => sum + x, 0) / 300)).toBeLessThan(12);
  });

  it('lets the handles go along, there and back', () => {
    const drift = driftAt(clip({ fx: ALL_FX }), 77, 'tall');
    const spot = { x: 500, y: 900, w: 300, h: 150, turn: 12 };
    const back = undrifted(drifted(spot, drift), drift);
    for (const key of ['x', 'y', 'w', 'h', 'turn'] as const) {
      expect(back[key]).toBeCloseTo(spot[key]);
    }
  });

  it('only goes on what can have them, and leaves nothing behind when it is taken away', () => {
    const plain = doc(clip(), video());
    const with1 = setFx(plain, ['sticker1', 'video001'], { shake: 0.5 });
    expect(with1.clips.map((each) => each.fx)).toEqual([{ shake: 0.5 }, undefined]);
    expect(setFx(with1, ['sticker1'], { shake: undefined })).toEqual(plain);
    expect(setFx(plain, ['sticker1'], { shake: undefined })).toBe(plain);
  });
});

describe('a cut', () => {
  const whole = doc(
    video(),
    clip({ fx: ALL_FX, start: 20 }),
    effect({ kind: 'to', by: 1, to: { x: 0.3, y: 0.3 } }),
  );
  const seen = (of: Doc, tick: number) =>
    of.clips
      .filter((each) => each.fx && each.start <= tick && endOf(each) > tick)
      .map((each) => motionAt(each, tick, frameOf(of)));

  it('changes nothing about what effects do, however often', () => {
    const cut = [
      ['sticker1', 100, 'piece1'],
      ['effect01', 130, 'piece2'],
      ['piece1', 200, 'piece3'],
      ['piece2', 200, 'piece4'],
    ].reduce((next, [id, at, to]) => split(next, id as string, at as number, to as string), whole);
    expect(cut.clips).toHaveLength(7);
    for (const tick of ticks(0, 600)) {
      expect(viewAt(cut, tick)).toEqual(viewAt(whole, tick));
      expect(seen(cut, tick)).toEqual(seen(whole, tick));
    }
    expect(docSchema.safeParse(cut).success).toBe(true);
  });

  it('leaves pieces that can get effects of their own, which then really show', () => {
    const cut = split(doc(video(), clip({ fx: { shake: 0.5 } })), 'sticker1', 100, 'piece1');
    const of = (from: Doc, id: string) => from.clips.find((c) => c.id === id)!;
    const fade = { how: 'fade', len: 20 } as const;
    const left = of(setFx(cut, ['sticker1'], { leave: fade }, true), 'sticker1');
    expect(motionAt(left, 95, 'tall')!.see).toBeCloseTo(0.25);
    const right = of(setFx(cut, ['piece1'], { enter: fade }, true), 'piece1');
    expect(motionAt(right, 105, 'tall')!.see).toBeCloseTo(0.25);
    const zoom = { way: 'in', by: 1 } as const;
    const near = of(setFx(cut, ['sticker1'], { zoom }, true), 'sticker1');
    expect(motionAt(near, 99, 'tall')!.by).toBeGreaterThan(1.99);
    // What the cut side had doesn't come back with it.
    const faded = split(doc(clip({ fx: { leave: fade } })), 'sticker1', 100, 'piece1');
    expect(of(setFx(faded, ['sticker1'], { zoom }, true), 'sticker1').fx).toEqual({ zoom });
    // A slider changes how strong it is, not when.
    expect(of(setFx(cut, ['piece1'], { shake: 0.9 }), 'piece1').span).toEqual({
      from: 100,
      len: 300,
    });
  });

  it('is the same in a video of only a part', () => {
    const part = partOf(whole, 90, 210);
    for (const tick of ticks(0, 120)) {
      expect(viewAt(part, tick)).toEqual(viewAt(whole, tick + 90));
      expect(seen(part, tick)).toEqual(seen(whole, tick + 90));
    }
  });

  it('leaves a piece that can be made longer and shorter', () => {
    const cut = split(whole, 'effect01', 150, 'piece2');
    // An end of the whole effect takes that along; the cut side doesn't.
    const longer = trim(cut, 'piece2', 'end', 300, MAX_TICKS);
    expect(longer.clips.find((c) => c.id === 'piece2')).toMatchObject({
      len: 150,
      span: { from: 90, len: 240 },
    });
    const shorter = trim(cut, 'effect01', 'end', 120, MAX_TICKS);
    expect(shorter.clips.find((c) => c.id === 'effect01')).toMatchObject({
      len: 60,
      span: { from: 0, len: 180 },
    });
    const back = trim(shorter, 'effect01', 'end', 240, MAX_TICKS);
    expect(back.clips.find((c) => c.id === 'effect01')).not.toHaveProperty('span');
    const early = trim(cut, 'piece2', 'start', 30, MAX_TICKS);
    expect(early.clips.find((c) => c.id === 'piece2')).toMatchObject({ start: 30, len: 210 });
    expect(docSchema.safeParse(early).success).toBe(true);
  });

  it('is of the video when no effect is selected', () => {
    expect(cutTargets(whole, [], 100).map((c) => c.id)).toEqual(['video001']);
    expect(cutTargets(whole, ['effect01'], 100).map((c) => c.id)).toEqual(['effect01']);
  });

  it('out of the video takes later effects along', () => {
    const two = doc(video({ len: 60 }), video({ id: 'video002', start: 60 }), whole.clips[2]!);
    expect(remove(two, 'video001').clips.find((c) => c.effect)!.start).toBe(0);
  });
});

describe('what is saved', () => {
  it('takes every effect there is', () => {
    for (const kind of EFFECTS) {
      expect(EFFECT_NAMES[kind]).toBeTruthy();
      const parsed = docSchema.safeParse(
        doc(effect(NEW_EFFECT[kind].effect), clip({ fx: ALL_FX })),
      );
      expect(parsed.success).toBe(true);
    }
  });

  it('refuses an effect with a file, a file that is missing, and nonsense', () => {
    const bad = [
      effect(NEW_EFFECT.in.effect, { asset: 'picture1' }),
      clip({ asset: '' }),
      effect(NEW_EFFECT.in.effect, { effect: undefined }),
      clip({ effect: NEW_EFFECT.in.effect }),
      effect({ kind: 'in', by: 50 }),
      clip({ fx: { shake: 2 } }),
      clip({ span: { from: 0, len: 0 } }),
    ];
    for (const each of bad) expect(docSchema.safeParse(doc(each)).success).toBe(false);
  });

  it('tells two versions apart, but not by the order things are written in', () => {
    const one = doc(clip({ fx: { shake: 0.5, zoom: { way: 'in', by: 1 } } }));
    const same = doc(clip({ fx: { zoom: { by: 1, way: 'in' }, shake: 0.5 } }));
    const other = doc(clip({ fx: { shake: 0.6, zoom: { way: 'in', by: 1 } } }));
    expect(markOf('a', same)).toBe(markOf('a', one));
    expect(markOf('a', other)).not.toBe(markOf('a', one));
  });
});

describe('drawing effects', () => {
  const draw = (of: Doc, tick: number, plain = false) => {
    const did: unknown[] = [];
    let alpha = 1;
    const ctx = {
      fillRect: () => undefined,
      save: () => undefined,
      restore: () => void (alpha = 1),
      translate: (x: number, y: number) => did.push(['translate', Math.round(x), Math.round(y)]),
      rotate: () => undefined,
      scale: (by: number) => did.push(['scale', by]),
      set globalAlpha(to: number) {
        alpha = to;
      },
    } as unknown as Ctx;
    drawFrame(
      ctx,
      of,
      tick,
      (each) => ({
        width: 1080,
        height: 1920,
        draw: (_, x, y, w, h) =>
          void did.push([each.id, ...[x, y, w, h].map(Math.round), Number(alpha.toFixed(2))]),
      }),
      plain,
    );
    return did;
  };
  const place = { x: 0.5, y: 0.5, w: 108, turn: 0 };

  it('zooms the videos and leaves stickers where they are', () => {
    const of = doc(video(), clip({ place }), effect({ kind: 'to', by: 1, to: { x: 0.5, y: 0.5 } }));
    expect(draw(of, 150)).toEqual([
      // Its background first: a sticker can be between the two.
      ['translate', -540, -960],
      ['scale', 2],
      ['translate', -540, -960],
      ['scale', 2],
      ['video001', 0, 0, 1080, 1920, 1],
      ['sticker1', 486, 864, 108, 192, 1],
    ]);
    // While the parts are being put somewhere.
    expect(draw(of, 150, true)[0]).toEqual(['video001', 0, 0, 1080, 1920, 1]);
  });

  it('fades only the sticker, and doesn’t draw what can’t be seen', () => {
    const of = doc(
      video(),
      clip({ place, fx: { enter: { how: 'fade', len: 30 } } }),
      clip({ id: 'sticker2', place }),
    );
    const seen = draw(of, 15).filter((each) => (each as unknown[]).length === 6);
    expect(seen.map((each) => (each as unknown[]).at(-1))).toEqual([1, 0.5, 1]);
    expect(draw(of, 0)).toHaveLength(2);
  });
});
