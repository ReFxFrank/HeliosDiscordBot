import { describe, expect, it } from 'vitest';
import {
  arrival,
  drifted,
  driftAt,
  motionAt,
  offBy,
  pathAt,
  pinOf,
  thinned,
  undrifted,
} from './effects';
import {
  blankDoc,
  docSchema,
  endOf,
  MAX_POINTS,
  PINS,
  type Clip,
  type Doc,
  type Fx,
  type Path,
} from './model';
import { setFx, split } from './ops';

const clip = (fx?: Fx, more: Partial<Clip> = {}): Clip => ({
  id: 'sticker1',
  line: 'element',
  asset: 'asset001',
  start: 0,
  len: 3998,
  in: 0,
  volume: 1,
  muted: false,
  ...(fx && { fx }),
  ...more,
});
const doc = (...clips: Clip[]): Doc => ({ ...blankDoc(), shape: 'wide', clips });
const at = (fx: Fx, tick: number, len = 3998) => motionAt(clip(fx, { len }), tick, 'wide')!;
const range = (to: number) => Array.from({ length: to }, (_, i) => i);
const SPOT = { x: 500, y: 400, w: 300, h: 150, turn: 20 };
const SQUARE: Path = {
  points: [
    [0, 0, 0],
    [60, 0.5, 0],
    [180, 0.5, 0.5],
  ],
  pin: 'c',
  by: 1,
};

describe('the ready-made animations', () => {
  it('can be seen within seconds, however long the element is', () => {
    const first = range(120);
    const most = (fx: Fx, of: (m: ReturnType<typeof at>) => number) =>
      Math.max(...first.map((tick) => Math.abs(of(at(fx, tick)))));
    expect(most({ pulse: 0.3 }, ({ by }) => by - 1)).toBeGreaterThan(0.1);
    expect(most({ wiggle: 0.3 }, ({ turn }) => turn)).toBeGreaterThan(5);
    expect(most({ rotate: 0.3 }, ({ turn }) => turn)).toBeGreaterThan(90);
    expect(most({ scrap: 0.5 }, ({ turn }) => turn)).toBeGreaterThan(8);
    expect(most({ pan: { way: 'up', by: 0.5 } }, ({ y }) => y)).toBeGreaterThan(500);
  });

  it('does nothing at 0 and more the higher it is', () => {
    const none: Fx = {
      pulse: 0,
      wiggle: 0,
      rotate: 0,
      shake: 0,
      scrap: 0,
      pan: { way: 'left', by: 0 },
      enter: { how: 'fade', len: 0 },
      path: { ...SQUARE, by: 0 },
    };
    for (const tick of range(200)) {
      const { x, y, by, turn, see } = at(none, tick);
      expect([x + 0, y + 0, by, turn, see]).toEqual([0, 0, 1, 0, 1]);
    }
    for (const id of ['pulse', 'wiggle', 'rotate'] as const) {
      const of = (by: number) => at({ [id]: by }, 11);
      expect(of(1).by + of(1).turn).toBeGreaterThan(of(0.5).by + of(0.5).turn);
    }
  });

  it('comes in from the right side and ends where it was put', () => {
    const from = (way: 'up' | 'down' | 'left' | 'right') => at({ pan: { way, by: 1 } }, 0);
    expect([from('up').y, from('down').y]).toEqual([1080, -1080]);
    expect([from('left').x, from('right').x]).toEqual([1920, -1920]);
    const fx: Fx = { pan: { way: 'up', by: 1 }, scrap: 1, enter: { how: 'fade', len: 30 } };
    const there = at(fx, arrival(fx, 3998));
    expect([there.x + 0, there.y + 0, there.by, there.turn, there.see]).toEqual([0, 0, 1, 0, 1]);
    // Something short gets there too.
    const short = at(fx, 10, 20);
    expect([short.y + 0, short.by, short.see]).toEqual([0, 1, 1]);
  });
});

describe('a path of your own', () => {
  it('is where the mouse was at that moment, and stays at the end', () => {
    const of = (path: Partial<Path>, tick: number) => {
      const { x, y } = pathAt({ ...SQUARE, ...path }, tick, 'wide');
      return [x, y].map((n) => Math.round(n * 1000) / 1000);
    };
    expect([0, 30, 60, 120, 180, 900].map((tick) => of({}, tick))).toEqual([
      [0, 0],
      [0.25, 0],
      [0.5, 0],
      [0.5, 0.25],
      [0.5, 0.5],
      [0.5, 0.5],
    ]);
    expect(of({ again: true }, 210)).toEqual([0.25, 0]);
    expect(of({ by: 0.5 }, 180)).toEqual([0.25, 0.25]);
    // 960 wide and 540 high: after half the time it is 750 along.
    expect(of({ even: true }, 90)).toEqual([0.391, 0]);
    expect(of({ even: true }, 180)).toEqual([0.5, 0.5]);
    expect(of({ points: [[0, 0.2, 0.1]], again: true, even: true }, 50)).toEqual([0.2, 0.1]);
  });

  it('keeps the chosen point exactly on it, also while it turns and grows', () => {
    for (const pin of PINS) {
      const fx: Fx = { path: { ...SQUARE, pin }, rotate: 0.7, pulse: 1, wiggle: 0.4 };
      const home = pinOf(SPOT, pin);
      for (const tick of [0, 17, 60, 133, 400]) {
        const drift = driftAt(clip(fx), tick, 'wide');
        const now = drifted(SPOT, drift);
        const to = pathAt(SQUARE, tick, 'wide');
        const point = pinOf(now, pin);
        expect(point.x).toBeCloseTo(home.x + to.x * 1920, 5);
        expect(point.y).toBeCloseTo(home.y + to.y * 1080, 5);
        const back = undrifted(now, drift);
        for (const key of ['x', 'y', 'w', 'h', 'turn'] as const) {
          expect(back[key]).toBeCloseTo(SPOT[key], 5);
        }
      }
    }
  });

  it('is written down with few points that are still right', () => {
    const drawn = range(2000).map((i): [number, number, number] => [
      i,
      900 + 700 * Math.sin(i / 90),
      500 + 300 * Math.sin(i / 37),
    ]);
    const kept = thinned(drawn, 1, MAX_POINTS);
    expect(kept.length).toBeLessThanOrEqual(MAX_POINTS);
    expect([kept[0], kept[kept.length - 1]]).toEqual([drawn[0], drawn[1999]]);
    const path: Path = {
      points: kept.map(([t, x, y]) => [t, offBy(x / 1920), offBy(y / 1080)]),
      pin: 'c',
      by: 1,
    };
    for (const [t, x, y] of drawn) {
      const to = pathAt(path, t, 'wide');
      expect(Math.hypot(to.x * 1920 - x, to.y * 1080 - y)).toBeLessThan(6);
    }
    expect(docSchema.safeParse(doc(clip({ path }))).success).toBe(true);
    // Standing still halfway stays standing still.
    const waits = thinned(
      [...range(50), 300, 320].map((t) => [t, Math.min(t, 49) * 9, 0]),
      1,
      99,
    );
    expect(waits.map(([t]) => t)).toEqual([0, 49, 320]);
  });
});

describe('cutting something animated', () => {
  const fx: Fx = {
    pulse: 0.5,
    wiggle: 0.3,
    rotate: 0.2,
    scrap: 1,
    pan: { way: 'down', by: 1 },
    path: { ...SQUARE, pin: 'br', again: true },
  };

  it('changes nothing about what is seen', () => {
    const whole = doc(clip(fx));
    const cut = split(split(whole, 'sticker1', 25, 'piece1'), 'piece1', 300, 'piece2');
    expect(cut.clips).toHaveLength(3);
    for (const tick of range(500)) {
      const now = cut.clips.find((each) => each.start <= tick && endOf(each) > tick)!;
      expect(motionAt(now, tick, 'wide')).toEqual(motionAt(whole.clips[0]!, tick, 'wide'));
    }
  });

  it('lets a piece come in and go its own way', () => {
    const cut = split(doc(clip(fx)), 'sticker1', 200, 'piece1');
    const pan = { way: 'up', by: 1 } as const;
    const piece = setFx(cut, ['piece1'], { pan }, true).clips.find((c) => c.id === 'piece1')!;
    expect(piece.fx).toEqual({ pulse: 0.5, wiggle: 0.3, rotate: 0.2, pan });
    expect(motionAt(piece, 200, 'wide')!.y).toBe(1080);
  });
});
