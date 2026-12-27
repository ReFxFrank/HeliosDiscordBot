/**
 * The frog blind box's catalogue: which frogs exist, how rare they are, and
 * how one is picked. Data only; the drawings live in the web app, one per id
 * (apps/web/components/twitch/frogs/drawings.tsx).
 *
 * IDS ARE PERMANENT. Viewers' collections are saved by id, so never renumber
 * or reuse one. To take a frog out of the boxes set `retired`: owners keep it.
 */

export const FROG_RARITIES = ['common', 'rare', 'epic', 'legendary'] as const;
export type FrogRarity = (typeof FROG_RARITIES)[number];

export const FROG_RARITY_LABELS: Readonly<Record<FrogRarity, string>> = {
  common: 'Common',
  rare: 'Rare',
  epic: 'Epic',
  legendary: 'Legendary',
};

export interface Frog {
  id: number;
  name: string;
  rarity: FrogRarity;
  /** No longer in boxes; whoever has one keeps it. */
  retired?: boolean;
}

/** Regular copies of one frog that become a Shiny. */
export const FROG_COPIES_PER_SHINY = 5;

export const FROGS: readonly Frog[] = [
  { id: 1, name: 'Puddle', rarity: 'common' },
  { id: 2, name: 'Clover', rarity: 'common' },
  { id: 3, name: 'Pebble', rarity: 'common' },
  { id: 4, name: 'Biscuit', rarity: 'common' },
  { id: 5, name: 'Dewdrop', rarity: 'common' },
  { id: 6, name: 'Fern', rarity: 'common' },
  { id: 7, name: 'Muddle', rarity: 'common' },
  { id: 8, name: 'Button', rarity: 'common' },
  { id: 9, name: 'Drizzle', rarity: 'common' },
  { id: 10, name: 'Snooze', rarity: 'common' },
  { id: 11, name: 'Gingham', rarity: 'rare' },
  { id: 12, name: 'Toadstool', rarity: 'rare' },
  { id: 13, name: 'Marmalade', rarity: 'rare' },
  { id: 14, name: 'Parcel', rarity: 'rare' },
  { id: 15, name: 'Bluebell', rarity: 'rare' },
  { id: 16, name: 'Mocha', rarity: 'rare' },
  { id: 17, name: 'Lantern', rarity: 'rare' },
  { id: 18, name: 'Stargazer', rarity: 'epic' },
  { id: 19, name: 'Captain Reed', rarity: 'epic' },
  { id: 20, name: 'Tealeaf', rarity: 'epic' },
  { id: 21, name: 'Snowdrop', rarity: 'epic' },
  { id: 22, name: 'Boogie', rarity: 'epic' },
  { id: 23, name: 'Moonpond', rarity: 'legendary' },
  { id: 24, name: 'Lotus Regent', rarity: 'legendary' },
];

export const frogById = (id: number): Frog | null => FROGS.find((frog) => frog.id === id) ?? null;

/** "#18": how an id is written everywhere. */
export const frogTag = (id: number): string => `#${id}`;

/** The id in "7", "#7" or "#007"; null when it isn't one. */
export function parseFrogId(text: string): number | null {
  const match = /^#?0*([1-9]\d{0,5})$/.exec(text.trim());
  return match ? Number(match[1]) : null;
}

/** What a viewer has of one frog. */
export interface FrogHolding {
  frogId: number;
  /** Regular copies, 0 to 4. */
  copies: number;
  shinies: number;
}

/** The one rule for "owns it": a row can be left at 0 and 0 after a remove. */
export const ownsFrog = (holding: Pick<FrogHolding, 'copies' | 'shinies'>): boolean =>
  holding.copies > 0 || holding.shinies > 0;

/**
 * The "24" in "12 of 24" for this viewer: every frog still in boxes, plus the
 * retired ones they own.
 */
export function frogTotal(ownedIds: readonly number[], frogs: readonly Frog[] = FROGS): number {
  const owned = new Set(ownedIds);
  return frogs.filter((frog) => !frog.retired || owned.has(frog.id)).length;
}

// ── Odds ────────────────────────────────────────────────────────────────────

/** Percent per rarity, with at most one decimal. */
export type FrogOdds = Record<FrogRarity, number>;
export const FROG_DEFAULT_ODDS: Readonly<FrogOdds> = {
  common: 60,
  rare: 27,
  epic: 10,
  legendary: 3,
};

/** Odds as whole tenths of a percent, so 33.3 + 33.3 + 33.3 + 0.1 is exactly 1000. */
export const frogOddsTenths = (odds: FrogOdds): number[] =>
  FROG_RARITIES.map((rarity) => Math.round(odds[rarity] * 10));

export const frogOddsTotal = (odds: FrogOdds): number =>
  frogOddsTenths(odds).reduce((sum, part) => sum + part, 0) / 10;

/** "Common 60%, Rare 27%, Epic 10%, Legendary 3%". */
export const frogOddsText = (odds: FrogOdds): string =>
  FROG_RARITIES.map((rarity) => `${FROG_RARITY_LABELS[rarity]} ${odds[rarity]}%`).join(', ');

/**
 * Pick a frog: first the rarity by its odds, then evenly among that rarity's
 * frogs. `random(n)` returns a whole number from 0 to n - 1; the bot passes
 * crypto.randomInt, tests pass their own.
 */
export function rollFrog(
  odds: FrogOdds,
  random: (max: number) => number,
  frogs: readonly Frog[] = FROGS,
): Frog {
  let at = random(1_000);
  for (const [index, tenths] of frogOddsTenths(odds).entries()) {
    if (at >= tenths) {
      at -= tenths;
      continue;
    }
    const pool = frogs.filter((frog) => frog.rarity === FROG_RARITIES[index] && !frog.retired);
    const frog = pool[random(pool.length)];
    if (frog) return frog;
    break;
  }
  // Odds that don't total 100 or a rarity without frogs: refused by the
  // settings and the catalogue's tests. Failing beats a wrong frog.
  throw new Error('No frog for this roll: check the odds and the catalogue.');
}
