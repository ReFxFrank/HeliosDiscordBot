import type { Racer } from './model';

/**
 * Where everybody is across the water, in percent. A frog's place follows its
 * score against the leader's, held apart far enough that a close race (or a
 * runaway leader) never stacks one frog on another. The marker buoys go
 * through the same bends, so a frog is always on the right side of them.
 */

const LEFT = 6;
const RIGHT = 89;
/** How many swim behind the top three; everyone is in the table. */
export const PACK = 9;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const straight = (share: number) => LEFT + share * (RIGHT - LEFT);

export interface Buoy {
  label: string;
  x: number;
  /** Hidden on a phone, where there is only room for a few. */
  far: boolean;
  /** Right behind one of the top frogs. */
  near: boolean;
}

export interface Positions {
  /** By rank, first place at index 0: the top three, then the pack. */
  x: number[];
  buoys: Buoy[];
}

/** The smallest "round" number of at least `rough`: 1, 2, 2.5 or 5, times a power of ten. */
function round(rough: number): number {
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].find((m) => m * power >= rough) ?? 10;
  return step * power;
}

/** The buoys' values and labels: whole points, or whole hours (minutes early on). */
function marks(max: number, watch: boolean): { value: number; label: string }[] {
  if (max <= 0) return [];
  const unit = !watch ? 1 : max >= 4 * 3600 ? 3600 : 60;
  const step = Math.max(1, Math.ceil(round(max / unit / 5))) * unit;
  const all: { value: number; label: string }[] = [];
  for (let value = step; value < max * 0.98; value += step) {
    const count = (value / unit).toLocaleString('en-US');
    all.push({ value, label: !watch ? count : `${count}${unit === 3600 ? 'h' : 'm'}` });
  }
  return all;
}

export function positions(racers: Racer[], watch: boolean): Positions {
  const max = racers[0]?.score ?? 0;
  const share = (i: number) => (max > 0 ? clamp((racers[i]?.score ?? 0) / max, 0, 1) : 0);
  const second = racers[1] ? clamp(straight(share(1)), 47, 62) : null;
  const third =
    racers[2] && second !== null ? clamp(straight(share(2)), 30, Math.min(41, second - 21)) : null;

  // The water as a bent line: from the bank, through third and second, to the leader.
  const bends: [number, number][] = [[0, LEFT]];
  if (third !== null) bends.push([share(2), third]);
  if (second !== null) bends.push([share(1), second]);
  bends.push([1, RIGHT]);
  const across = (at: number) => {
    const i = bends.findIndex(([s], k) => k > 0 && at <= s);
    const [s0, x0] = bends[i - 1] ?? [0, LEFT];
    const [s1, x1] = bends[i] ?? [1, RIGHT];
    return s1 > s0 ? x0 + ((at - s0) / (s1 - s0)) * (x1 - x0) : x1;
  };

  const x = [RIGHT, second, third].slice(0, racers.length).map((v) => v ?? RIGHT);
  const behind = (third ?? 41) - 15;
  // The pack is drawn in closer when it would swim into the third pad.
  const squeeze = Math.min(1, behind / Math.max(1, across(share(3))));
  racers.slice(3, 3 + PACK).forEach((_, k) => {
    const at = across(share(k + 3)) * squeeze;
    // Five to a column of lanes; a sixth swims behind the first, never on top of it.
    const ahead = k >= 5 ? (x[k - 2] ?? behind) - 9 : behind;
    x.push(clamp(at, k >= 5 ? 2 : 11, ahead));
  });

  const buoys: Buoy[] = [];
  let last = 0;
  for (const mark of marks(max, watch)) {
    const at = across(mark.value / max);
    if (at - last < 7) continue;
    last = at;
    buoys.push({
      label: mark.label,
      x: at,
      far: at > 60,
      near: x.slice(0, 2).some((frog) => Math.abs(at - frog) < 8),
    });
  }
  return { x, buoys };
}
