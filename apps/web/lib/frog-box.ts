import type { FrogOverlaySettings, FrogRarity } from '@refx/shared';

/**
 * The frog box on stream: what is shown and when. Pure, so the overlay, the
 * preview page and the tests all go by the same numbers.
 */

export { FROG_COPIES_PER_SHINY, FROG_RARITIES, type FrogRarity } from '@refx/shared';

export interface FrogRarityLook {
  label: string;
  /** Blossoms on its ribbon, so a rarity never depends on colour alone. */
  pips: number;
  /** The ribbon and the thick ring. */
  main: string;
  /** The sunburst behind the frog: its two flat tints. */
  disc: string;
  rays: string;
  confetti: readonly string[];
}

export const FROG_RARITY_LOOK: Readonly<Record<FrogRarity, FrogRarityLook>> = {
  common: {
    label: 'Common',
    pips: 1,
    main: '#8dbb73',
    disc: '#e4efd6',
    rays: '#d3e4c0',
    confetti: ['#8dbb73', '#a9cf8f', '#fffaf0'],
  },
  rare: {
    label: 'Rare',
    pips: 2,
    main: '#7fbdd2',
    disc: '#dff0f5',
    rays: '#c6e3ec',
    confetti: ['#7fbdd2', '#a9d8e8', '#fffaf0', '#8dbb73'],
  },
  epic: {
    label: 'Epic',
    pips: 3,
    main: '#b79ad6',
    disc: '#eee4f7',
    rays: '#dccbed',
    confetti: ['#b79ad6', '#e9a595', '#fffaf0', '#f3c969'],
  },
  legendary: {
    label: 'Legendary',
    pips: 4,
    main: '#f3c969',
    disc: '#fff1c9',
    rays: '#fbdd8e',
    confetti: ['#f3c969', '#e9a595', '#fffaf0', '#8dbb73', '#b79ad6'],
  },
};

export interface FrogBoxTiming {
  /** The box starts to rattle. */
  rattleAt: number;
  /** The lid flies off and the frog jumps out. */
  popAt: number;
  /** From here chat may name the frog: it has been seen. */
  revealAt: number;
  /** The name card comes up. */
  cardAt: number;
  /** Everything starts to leave. */
  leaveAt: number;
  endAt: number;
}

const POP_MS = 4_000;
const QUICK_POP_MS = 1_200;
/** Five copies hopping together, after the pop. */
export const FROG_MERGE_MS = 2_500;
/** How much longer a Legendary or a new Shiny stays in a rush. */
const RUSH_BONUS_MS = 2_000;

/**
 * One box's times, in ms. `quick` is the short version for when several are
 * waiting. The build-up never depends on what's inside: a longer wait would
 * give a Legendary away before it's out.
 */
export function frogBoxTiming({
  quick,
  merged,
  rarity,
}: {
  quick: boolean;
  merged: boolean;
  rarity: FrogRarity;
}): FrogBoxTiming {
  const popAt = quick ? QUICK_POP_MS : POP_MS;
  const extra = merged ? FROG_MERGE_MS : 0;
  const bonus = quick && (merged || rarity === 'legendary') ? RUSH_BONUS_MS : 0;
  const endAt = (quick ? 3_000 : 8_000) + extra + bonus;
  return {
    rattleAt: quick ? 420 : 1_000,
    popAt,
    revealAt: popAt + (merged ? FROG_MERGE_MS : 300),
    cardAt: popAt + extra + (quick ? 300 : 550),
    leaveAt: endAt - (quick ? 300 : 500),
    endAt,
  };
}

/** When the box shakes, and for how long: the picture and the sound both use this. */
export function frogBoxRattles(t: FrogBoxTiming): { at: number; ms: number }[] {
  const span = t.popAt - t.rattleAt;
  // The last one is over before the lid lifts for a peek.
  return span > 2_000
    ? [0, 800, 1_450].map((after, i) => ({ at: t.rattleAt + after, ms: 540 - i * 60 }))
    : [0, 380].map((after) => ({ at: t.rattleAt + after, ms: 340 }));
}

/** Boxes play quickly while more than this many wait behind them. */
export const FROG_QUICK_ABOVE = 2;

/** How long a card from chat stays, in ms: !frogs and !showfrog. */
export function frogCardMs(card: 'collection' | 'show', quick: boolean): number {
  if (card === 'collection') return quick ? 4_000 : 8_000;
  return quick ? 3_000 : 5_000;
}

/**
 * Half the width a box needs around its middle, in 1080p pixels: the name
 * card, the copies that hop in and the confetti while it's solid.
 */
const BOX_REACH = 680;

/**
 * Where a box or a single frog plays: the scene's middle moves `x` 1080p
 * pixels from the screen's and it shrinks toward the bottom edge, so at a
 * side it stands in the corner with nothing cut off.
 */
export function frogPlace({ position, size }: Pick<FrogOverlaySettings, 'position' | 'size'>): {
  x: number;
  scale: number;
} {
  const scale = size / 100;
  const aside = 960 - BOX_REACH * scale;
  return { x: position === 'center' ? 0 : position === 'left' ? -aside : aside, scale };
}
