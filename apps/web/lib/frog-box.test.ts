import { describe, expect, it } from 'vitest';
import { FROG_MERGE_MS, FROG_RARITIES, frogBoxRattles, frogBoxTiming, frogPlace } from './frog-box';

const all = FROG_RARITIES.flatMap((rarity) =>
  [false, true].flatMap((quick) => [false, true].map((merged) => ({ rarity, quick, merged }))),
);

describe('frogBoxTiming', () => {
  it('runs every step in order', () => {
    for (const box of all) {
      const t = frogBoxTiming(box);
      const steps = [t.rattleAt, t.popAt, t.revealAt, t.cardAt, t.leaveAt, t.endAt];
      expect(steps, JSON.stringify(box)).toEqual([...steps].sort((a, b) => a - b));
    }
  });

  it('never gives the rarity or a Shiny away before the lid is off', () => {
    for (const quick of [false, true]) {
      const starts = all
        .filter((box) => box.quick === quick)
        .map((box) => frogBoxTiming(box))
        .map((t) => `${t.rattleAt} ${t.popAt}`);
      expect(new Set(starts).size).toBe(1);
    }
  });

  it('stops shaking before the lid moves, one shake at a time', () => {
    for (const box of all) {
      const t = frogBoxTiming(box);
      let free = t.rattleAt;
      for (const shake of frogBoxRattles(t)) {
        expect(shake.at).toBeGreaterThanOrEqual(free);
        free = shake.at + shake.ms;
      }
      expect(free).toBeLessThanOrEqual(t.popAt - (box.quick ? 0 : 1_120));
    }
  });

  it('takes about 8 seconds, 3 in a rush, and longer for a merge', () => {
    const common = { rarity: 'common', merged: false } as const;
    expect(frogBoxTiming({ ...common, quick: false }).endAt).toBe(8_000);
    expect(frogBoxTiming({ ...common, quick: true }).endAt).toBe(3_000);
    expect(frogBoxTiming({ ...common, merged: true, quick: false }).endAt).toBe(
      8_000 + FROG_MERGE_MS,
    );
  });
});

describe('frogPlace', () => {
  it('keeps the name card and the longest name on screen at every side and size', () => {
    for (const position of ['left', 'center', 'right'] as const) {
      for (let size = 50; size <= 100; size += 5) {
        const { x, scale } = frogPlace({ position, size });
        const middle = 960 + x;
        // The label with a very long name is the widest: 1280 across.
        expect(middle - 640 * scale, `${position} ${size}`).toBeGreaterThanOrEqual(0);
        expect(middle + 640 * scale, `${position} ${size}`).toBeLessThanOrEqual(1_920);
      }
    }
  });

  it('puts left and right at the same distance from the edge', () => {
    const at = (position: 'left' | 'right') => frogPlace({ position, size: 70 }).x;
    expect(at('left')).toBe(-at('right'));
    expect(at('right')).toBeGreaterThan(400);
    expect(frogPlace({ position: 'center', size: 70 })).toEqual({ x: 0, scale: 0.7 });
  });
});
