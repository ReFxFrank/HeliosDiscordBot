import { describe, expect, it } from 'vitest';
import {
  FROGS,
  FROG_DEFAULT_ODDS,
  FROG_RARITIES,
  frogOddsText,
  frogOddsTotal,
  frogTotal,
  parseFrogId,
  rollFrog,
  type Frog,
  type FrogOdds,
} from './frogs';

const odds = (common: number, rare: number, epic: number, legendary: number): FrogOdds => ({
  common,
  rare,
  epic,
  legendary,
});
/** Answers the first question with `at`, then always picks the first frog. */
const at = (value: number) => {
  const answers = [value];
  return () => answers.shift() ?? 0;
};

describe('the catalogue', () => {
  // Collections are saved by these ids: a change here takes viewers' frogs away.
  it('never changes an id, name or rarity', () => {
    expect(FROGS.map((frog) => `${frog.id} ${frog.name} ${frog.rarity[0]}`)).toEqual([
      '1 Puddle c',
      '2 Clover c',
      '3 Pebble c',
      '4 Biscuit c',
      '5 Dewdrop c',
      '6 Fern c',
      '7 Muddle c',
      '8 Button c',
      '9 Drizzle c',
      '10 Snooze c',
      '11 Gingham r',
      '12 Toadstool r',
      '13 Marmalade r',
      '14 Parcel r',
      '15 Bluebell r',
      '16 Mocha r',
      '17 Lantern r',
      '18 Stargazer e',
      '19 Captain Reed e',
      '20 Tealeaf e',
      '21 Snowdrop e',
      '22 Boogie e',
      '23 Moonpond l',
      '24 Lotus Regent l',
    ]);
  });

  it('has a frog to give for every rarity', () => {
    for (const rarity of FROG_RARITIES) {
      expect(FROGS.some((frog) => frog.rarity === rarity && !frog.retired)).toBe(true);
    }
  });

  it('counts a retired frog only for whoever owns it', () => {
    const frogs: Frog[] = [
      { id: 1, name: 'A', rarity: 'common' },
      { id: 2, name: 'B', rarity: 'common', retired: true },
    ];
    expect(frogTotal([1], frogs)).toBe(1);
    expect(frogTotal([2], frogs)).toBe(2);
  });
});

describe('ids in chat', () => {
  it.each([
    ['7', 7],
    ['#7', 7],
    ['#007', 7],
    [' 24 ', 24],
    ['0', null],
    ['#', null],
    ['-7', null],
    ['7.5', null],
    ['seven', null],
    ['7x', null],
  ])('reads %s', (text, id) => expect(parseFrogId(text)).toBe(id));
});

describe('odds', () => {
  it('add up in whole tenths', () => {
    expect(frogOddsTotal(FROG_DEFAULT_ODDS)).toBe(100);
    expect(frogOddsTotal(odds(33.3, 33.3, 33.3, 0.1))).toBe(100);
    expect(frogOddsTotal(odds(60, 27, 10, 2.9))).toBe(99.9);
    expect(frogOddsTotal(odds(60, 27, 10, 3.1))).toBe(100.1);
  });

  it('are said in full', () => {
    expect(frogOddsText(FROG_DEFAULT_ODDS)).toBe('Common 60%, Rare 27%, Epic 10%, Legendary 3%');
  });
});

describe('the roll', () => {
  it.each([
    [0, 'common'],
    [599, 'common'],
    [600, 'rare'],
    [869, 'rare'],
    [870, 'epic'],
    [969, 'epic'],
    [970, 'legendary'],
    [999, 'legendary'],
  ])('%i is %s', (value, rarity) => {
    expect(rollFrog(FROG_DEFAULT_ODDS, at(value)).rarity).toBe(rarity);
  });

  it('gives exactly the odds over every possible roll', () => {
    const counts = { common: 0, rare: 0, epic: 0, legendary: 0 };
    for (let value = 0; value < 1_000; value++) {
      counts[rollFrog(odds(33.3, 33.3, 33.3, 0.1), at(value)).rarity] += 1;
    }
    expect(counts).toEqual({ common: 333, rare: 333, epic: 333, legendary: 1 });
  });

  it('never gives a rarity set to 0', () => {
    for (let value = 0; value < 1_000; value++) {
      expect(rollFrog(odds(50, 0, 50, 0), at(value)).rarity).toMatch(/common|epic/);
    }
  });

  it('can give every frog of a rarity, and never a retired one', () => {
    const frogs: Frog[] = [
      { id: 1, name: 'A', rarity: 'common' },
      { id: 2, name: 'B', rarity: 'common', retired: true },
      { id: 3, name: 'C', rarity: 'common' },
    ];
    const asked: number[] = [];
    const got = [0, 1].map((pick) => {
      const answers = [0, pick];
      return rollFrog(
        odds(100, 0, 0, 0),
        (max) => {
          asked.push(max);
          return answers.shift() ?? 0;
        },
        frogs,
      ).id;
    });
    expect(got).toEqual([1, 3]);
    expect(asked).toEqual([1_000, 2, 1_000, 2]);
  });

  it('fails instead of giving the wrong frog', () => {
    expect(() => rollFrog(odds(50, 0, 0, 0), at(700))).toThrow();
  });
});
