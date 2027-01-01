import { describe, expect, it } from 'vitest';
import { cutOut, isBare } from './cutout';
import { seenAt, sizeOf, spotOf, type Spot } from './draw';
import { FIGURE_GROUPS, FIGURE_KINDS, FIGURES, figureOf, outlined } from './figures';
import { blankDoc, docSchema, markOf, type Clip, type Doc } from './model';
import { arrange, insertAll, setFigure, setLocked, setPlace } from './ops';
import { linesOf, moved, reachOf, resized, type Grip } from './sizing';

const clip = (id: string, more: Partial<Clip> = {}): Clip => ({
  id,
  line: 'element',
  asset: 'picture1',
  start: 0,
  len: 300,
  in: 0,
  volume: 1,
  muted: false,
  ...more,
});
const figure = (id: string, more: Partial<Clip> = {}): Clip =>
  clip(id, { asset: '', figure: { kind: 'star', fill: '#e6e6e6' }, ...more });
const video = (id = 'video001', more: Partial<Clip> = {}): Clip =>
  clip(id, { line: 'video', asset: 'record01', ...more });
const doc = (...clips: Clip[]): Doc => ({ ...blankDoc(), clips });
const order = (of: Doc, tick = 10) => seenAt(of, tick).map(({ id }) => id);

describe('resizing', () => {
  const box = { w: 1920, h: 1080 };
  const was: Spot = { x: 800, y: 500, w: 400, h: 200, turn: 0 };
  const rad = (d: number) => (d * Math.PI) / 180;
  /** Where a corner or side is. */
  const corner = (s: Spot, [x, y]: Grip) => {
    const [a, b] = [(x * s.w) / 2, (y * s.h) / 2];
    const [cos, sin] = [Math.cos(rad(s.turn)), Math.sin(rad(s.turn))];
    return { x: s.x + a * cos - b * sin, y: s.y + a * sin + b * cos };
  };
  const GRIPS: Grip[] = [
    [1, 1],
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];

  it('grows from what is held, and the one across stays where it is', () => {
    const { spot } = resized(was, [1, 1], { x: 200, y: 100 }, box, 40);
    expect(spot).toMatchObject({ x: 900, y: 550, w: 600, h: 300 });
    for (const turn of [0, 30, 90, -145]) {
      for (const grip of GRIPS) {
        const from = { ...was, turn };
        const across = [-grip[0], -grip[1]] as unknown as Grip;
        for (const by of [
          { x: 90, y: 40 },
          { x: -70, y: -35 },
        ]) {
          const to = resized(from, grip, by, box, 40).spot;
          const [a, b] = [corner(from, across), corner(to, across)];
          expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(1e-6);
          if (grip[0] && grip[1]) expect(to.w / to.h).toBeCloseTo(2);
          else if (grip[0]) expect(to.h).toBe(200);
          else expect(to.w).toBe(400);
        }
      }
    }
  });

  it('follows the mouse along the corner', () => {
    const { spot } = resized(was, [-1, -1], { x: -40, y: -20 }, box, 40);
    expect(corner(spot, [-1, -1])).toEqual({ x: 560, y: 380 });
  });

  it('never gets too small, too big, or off the picture', () => {
    expect(resized(was, [1, 1], { x: -900, y: -900 }, box, 40).spot.h).toBeCloseTo(40);
    // One that was smaller already stays as it is.
    const tiny = { ...was, w: 20, h: 10 };
    expect(resized(tiny, [1, 1], { x: -50, y: -50 }, box, 40).spot.w).toBeCloseTo(20);
    for (const grip of GRIPS) {
      const far = { x: grip[0] * 1e5, y: grip[1] * 1e5 };
      const { spot } = resized(was, grip, far, box, 40);
      expect(spot.x).toBeGreaterThanOrEqual(-1e-6);
      expect(spot.x).toBeLessThanOrEqual(1920 + 1e-6);
      expect(spot.y).toBeGreaterThanOrEqual(-1e-6);
      expect(spot.y).toBeLessThanOrEqual(1080 + 1e-6);
      expect(Math.max(spot.w, spot.h)).toBeLessThanOrEqual(6000);
    }
  });

  it('lines up with the corner of the picture', () => {
    // A picture of the same shape, its upper left corner in that of the video.
    const from: Spot = { x: 480, y: 270, w: 960, h: 540, turn: 0 };
    const to = resized(from, [1, 1], { x: 953, y: 541 }, box, 40, linesOf(box, []), 12);
    expect(to.spot).toMatchObject({ x: 960, y: 540, w: 1920, h: 1080 });
    expect(to.near).toEqual({ x: 1920, y: 1080 });
  });
});

describe('resizing what an effect has moved off the picture', () => {
  it('still grows from where it is', () => {
    const was: Spot = { x: 2112, y: 500, w: 400, h: 400, turn: 0 };
    const { spot } = resized(was, [1, 1], { x: 10, y: 10 }, { w: 1920, h: 1080 }, 40);
    expect(spot.w).toBeCloseTo(410);
  });
});

describe('lining up', () => {
  const box = { w: 1920, h: 1080 };
  const spot: Spot = { x: 0, y: 0, w: 400, h: 200, turn: 0 };

  it('snaps to each edge, corner and the middle', () => {
    const lines = linesOf(box, []);
    const at = (x: number, y: number) => moved({ ...spot, x, y }, lines, 10);
    expect(at(206, 95)).toMatchObject({ spot: { x: 200, y: 100 }, near: { x: 0, y: 0 } });
    expect(at(1713, 985)).toMatchObject({ spot: { x: 1720, y: 980 }, near: { x: 1920, y: 1080 } });
    expect(at(955, 548)).toMatchObject({ spot: { x: 960, y: 540 }, near: { x: 960, y: 540 } });
    expect(at(500, 300)).toMatchObject({ spot: { x: 500, y: 300 }, near: { x: null, y: null } });
  });

  it('snaps to what else is there, and a turned one by how far it reaches', () => {
    const lines = linesOf(box, [{ x: 700, y: 400, w: 100, h: 100, turn: 0 }]);
    expect(moved({ ...spot, x: 945, y: 700 }, lines, 10).spot.x).toBe(950);
    const turned = { ...spot, turn: 90 };
    expect(reachOf(turned).x).toBeCloseTo(100);
    expect(moved({ ...turned, x: 104, y: 700 }, linesOf(box, []), 10).spot.x).toBeCloseTo(100);
  });
});

describe('the order from back to front', () => {
  const some = doc(video(), clip('a'), clip('b'), clip('c'));

  it('goes one step or all the way, also behind the video', () => {
    expect(order(some)).toEqual(['video001', 'a', 'b', 'c']);
    expect(order(arrange(some, ['a'], 'forward'))).toEqual(['video001', 'b', 'a', 'c']);
    expect(order(arrange(some, ['a'], 'front'))).toEqual(['video001', 'b', 'c', 'a']);
    expect(order(arrange(some, ['c'], 'back'))).toEqual(['video001', 'a', 'c', 'b']);
    const behind = arrange(some, ['c'], 'behind');
    expect(order(behind)).toEqual(['c', 'video001', 'a', 'b']);
    expect(order(arrange(behind, ['c'], 'forward'))).toEqual(['video001', 'c', 'a', 'b']);
    expect(order(arrange(some, ['a'], 'back'))).toEqual(['a', 'video001', 'b', 'c']);
    const long = doc(video(), clip('sticker1'), clip('sticker2'));
    expect(docSchema.safeParse(arrange(long, ['sticker2'], 'behind')).success).toBe(true);
  });

  it('changes nothing when there is nowhere to go', () => {
    expect(arrange(some, ['c'], 'front')).toBe(some);
    expect(arrange(some, ['c'], 'forward')).toBe(some);
    const behind = arrange(some, ['a'], 'behind');
    expect(arrange(behind, ['a'], 'behind')).toBe(behind);
    expect(arrange(behind, ['a'], 'back')).toBe(behind);
    expect(arrange(some, ['video001'], 'front')).toBe(some);
  });

  it('steps past the next one that is there at the same time', () => {
    const later = doc(video(), clip('a'), clip('b', { start: 900 }), clip('c'));
    expect(order(arrange(later, ['a'], 'forward'))).toEqual(['video001', 'c', 'a']);
  });

  it('keeps several in their order', () => {
    expect(order(arrange(some, ['a', 'b'], 'forward'))).toEqual(['video001', 'c', 'a', 'b']);
    expect(order(arrange(some, ['b', 'c'], 'back'))).toEqual(['video001', 'b', 'c', 'a']);
    expect(order(arrange(some, ['c', 'a'], 'behind'))).toEqual(['a', 'c', 'video001', 'b']);
  });

  it('puts alerts and stickers in one order, and what is added later in front', () => {
    const mixed = doc(video(), clip('alert001', { line: 'alert' }), clip('a'));
    expect(order(mixed)).toEqual(['video001', 'a', 'alert001']);
    const changed = arrange(mixed, ['a'], 'front');
    expect(order(changed)).toEqual(['video001', 'alert001', 'a']);
    const more = { ...changed, clips: [...changed.clips, clip('new')] };
    expect(order(more).at(-1)).toBe('new');
  });

  it('copies come in front in the same order; what was behind stays behind', () => {
    let n = 0;
    const from = arrange(arrange(some, ['a'], 'front'), ['b'], 'behind');
    const { doc: to } = insertAll(from, from.clips.slice(1), 0, () => `copy${n++}`);
    const were = new Map(to.clips.slice(4).map((each) => [each.id, each]));
    expect(were.size).toBe(3);
    expect(order(to).slice(0, 3)).toEqual(['b', expect.stringMatching(/^copy/), 'video001']);
    expect(order(to).slice(3, 5)).toEqual(['c', 'a']);
  });
});

describe('the order of copies and sounds', () => {
  it('copies keep a changed order between an alert and a sticker', () => {
    const was = arrange(
      doc(video(), clip('alert001', { line: 'alert' }), clip('a')),
      ['a'],
      'front',
    );
    let n = 0;
    const { doc: to, ids } = insertAll(was, was.clips.slice(1), 0, () => `copy${n++}`);
    expect(order(to)).toEqual(['video001', 'alert001', 'a', ids[0], ids[1]]);
  });

  it('leaves out an alert that is only a sound', () => {
    const was = doc(video(), clip('a'), clip('ding', { line: 'alert', asset: 'sound001' }));
    const shows = (each: Clip) => each.asset !== 'sound001';
    expect(arrange(was, ['a'], 'front', shows)).toBe(was);
    expect(arrange(was, ['a'], 'forward', shows)).toBe(was);
    expect('z' in arrange(was, ['a'], 'behind', shows).clips[2]!).toBe(false);
  });
});

describe('locked', () => {
  const place = { x: 0.5, y: 0.5, w: 100, turn: 0 };
  it('can’t be moved until it is unlocked', () => {
    const on = setLocked(doc(clip('a', { place })), ['a'], true);
    const long = setLocked(doc(clip('sticker1')), ['sticker1'], true);
    expect(docSchema.safeParse(long).success).toBe(true);
    expect(setPlace(on, 'a', { ...place, x: 0.2 })).toBe(on);
    const off = setLocked(on, ['a'], false);
    expect('locked' in off.clips[0]!).toBe(false);
    expect(setPlace(off, 'a', { ...place, x: 0.2 }).clips[0]!.place!.x).toBe(0.2);
    expect(setLocked(off, ['a'], false)).toBe(off);
  });
});

describe('ready-made shapes', () => {
  it('has each of them in the list exactly once', () => {
    const listed = FIGURE_GROUPS.flatMap(({ kinds }) => kinds);
    expect([...listed].sort()).toEqual([...FIGURE_KINDS].sort());
    expect(new Set(Object.values(FIGURES).map(({ name }) => name)).size).toBe(FIGURE_KINDS.length);
  });

  it('draws every one at any size, without a broken number', () => {
    for (const kind of FIGURE_KINDS) {
      const { w, h, path } = figureOf(kind);
      for (const [a, b] of [
        [w, h],
        [1, 1],
        [6000, 3],
        [3, 6000],
        [48, 48],
      ] as const) {
        const d = path(a, b);
        expect(d, kind).toMatch(/^M[\d\s.\-MLACZ]+Z$/);
        expect(d.length, `${kind} ${a} ${b}`).toBeLessThan(200_000);
      }
    }
  });

  it('has no holes where its parts meet: they all go the same way round', () => {
    for (const kind of FIGURE_KINDS) {
      const { w, h, path } = figureOf(kind);
      const ways = path(w, h)
        .split('Z')
        .filter(Boolean)
        .map((part) => {
          const steps = [...part.matchAll(/([MLAC])([^MLAC]+)/g)].map(([, , values]) =>
            values!.trim().split(/\s+/).map(Number),
          );
          const points = steps.map((values) => values.slice(-2) as [number, number]);
          const area = points.reduce((sum, [x, y], i) => {
            const [nx, ny] = points[(i + 1) % points.length]!;
            return sum + x * ny - nx * y;
          }, 0);
          // A circle is two arcs between the same two points: those say it themselves.
          return Math.abs(area) < 1e-6 ? (part.includes(' 1 1 ') ? 1 : -1) : Math.sign(area);
        });
      expect(new Set(ways).size, kind).toBe(1);
    }
  });

  it('only a shape and an effect have no file, and a shape is an element', () => {
    const good = (each: Clip) => docSchema.safeParse(doc(each)).success;
    expect(good(figure('figure01'))).toBe(true);
    expect(good(figure('figure01', { place: { x: 0, y: 0, w: 9, h: 800, turn: 0 } }))).toBe(true);
    expect(good(figure('figure01', { asset: 'picture1' }))).toBe(false);
    expect(good(figure('figure01', { line: 'alert' }))).toBe(false);
    expect(good(clip('sticker1', { asset: '' }))).toBe(false);
  });

  it('has any width and height; a picture only when it is given one', () => {
    const size = sizeOf(figure('a'), undefined)!;
    const place = { x: 0.5, y: 0.5, w: 300, h: 50, turn: 0 };
    expect(spotOf(figure('a', { place }), size, 'wide')).toMatchObject({ w: 300, h: 50 });
    const { h: _, ...own } = place;
    expect(setPlace(doc(clip('a')), 'a', own).clips[0]!.place!.h).toBeUndefined();
    expect(setPlace(doc(clip('a')), 'a', place).clips[0]!.place!.h).toBe(50);
    expect(setPlace(doc(figure('a')), 'a', place).clips[0]!.place!.h).toBe(50);
  });

  it('changes how it looks, and a saved project knows', () => {
    const was = doc(figure('a'), clip('b'));
    const red = setFigure(was, ['a', 'b'], { fill: '#ff0000' });
    expect(red.clips[0]!.figure!.fill).toBe('#ff0000');
    expect(red.clips[1]).toBe(was.clips[1]);
    expect(setFigure(red, ['a'], { fill: '#ff0000' })).toBe(red);
    expect('fill' in setFigure(red, ['a'], { fill: undefined }).clips[0]!.figure!).toBe(false);
    const marks = [was, red, setLocked(was, ['a'], true), arrange(was, ['a'], 'front')];
    expect(new Set(marks.map((each) => markOf('name', each))).size).toBe(4);
  });

  it('keeps its outline inside the box', () => {
    for (const filled of [true, false]) {
      for (const thick of [2, 30, 120]) {
        const { inset, stroke } = outlined(100, 60, thick, filled);
        expect(stroke / 2).toBeLessThanOrEqual(inset);
        expect(2 * inset).toBeLessThan(60);
      }
    }
  });
});

describe('taking the background of a picture away', () => {
  const [w, h] = [80, 60];
  const paint = (at: (x: number, y: number) => readonly number[]) => {
    const data = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) data.set([...at(i % w, Math.floor(i / w)), 255], i * 4);
    return data;
  };
  const solid = (data: Uint8ClampedArray, x: number, y: number) => data[(y * w + x) * 4 + 3]!;
  const inside = (x: number, y: number, by = 0) => Math.hypot(x - 40, y - 30) < 20 + by;

  it('takes a shaded one, and leaves the same colour inside', () => {
    const data = paint((x, y) =>
      inside(x, y) && !inside(x, y, -12) ? [200, 30, 40] : [150 + x, 160 + y, 220],
    );
    cutOut(data, w, h, 0.35);
    expect([solid(data, 0, 0), solid(data, 79, 59), solid(data, 40, 3)]).toEqual([0, 0, 0]);
    expect([solid(data, 40, 30), solid(data, 40, 15), solid(data, 25, 30)]).toEqual([
      255, 255, 255,
    ]);
  });

  it('takes more of it the further it is turned up', () => {
    const noisy = (by: number) =>
      cutOut(
        paint((x, y) =>
          inside(x, y) ? [20, 20, 20] : Array(3).fill(200 + ((x * 7 + y * 13) % 40)),
        ),
        w,
        h,
        by,
      );
    expect(noisy(0.05)).toBeLessThan(noisy(0.35));
    expect(noisy(0.6)).toBeGreaterThan(0.7);
  });

  it('leaves somebody on the bottom edge', () => {
    const data = paint((x, y) => (y > 40 ? [60, 40, 90] : [240, 240, 240]));
    cutOut(data, w, h, 0.35);
    expect([solid(data, 2, 2), solid(data, 1, 58), solid(data, 78, 58)]).toEqual([0, 255, 255]);
  });

  it('leaves a sticker that is see-through around it, also its black parts', () => {
    const data = paint((x, y) => (inside(x, y) ? [0, 0, 0] : [0, 0, 0]));
    for (let i = 0; i < w * h; i++) if (!inside(i % w, Math.floor(i / w))) data[i * 4 + 3] = 0;
    const was = data.slice();
    expect(isBare(data, w, h)).toBe(true);
    expect(cutOut(data, w, h, 0.35)).toBe(0);
    expect(data).toEqual(was);
  });

  it('takes the background of one with round corners', () => {
    const data = paint((x, y) => (inside(x, y) ? [20, 90, 40] : [250, 250, 250]));
    for (const [x, y] of [
      [0, 0],
      [79, 0],
      [0, 59],
      [79, 59],
    ] as const) {
      data[(y * w + x) * 4 + 3] = 0;
    }
    cutOut(data, w, h, 0.35);
    expect([solid(data, 5, 5), solid(data, 40, 30)]).toEqual([0, 255]);
  });

  it('takes no edge colour along', () => {
    const data = paint((x, y) => {
      const far = Math.hypot(x - 40, y - 30);
      const share = Math.min(1, Math.max(0, 20.5 - far));
      return [255 - 55 * share, 255 - 225 * share, 255 - 215 * share];
    });
    cutOut(data, w, h, 0.35);
    for (let i = 0; i < w * h; i++) {
      // What is left is the red one, more or less see-through, and hardly white.
      if (data[i * 4 + 3]! > 60) expect(data[i * 4 + 1]!).toBeLessThan(90);
    }
  });
});
