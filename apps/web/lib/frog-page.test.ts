import { FROGS, twitchChatConfigSchema } from '@refx/shared';
import { describe, expect, it } from 'vitest';
import { priceAndNotes } from '../components/pond/commands/model';
import {
  frogAltText,
  frogBook,
  frogBoxTerms,
  frogPageOpen,
  frogProgressText,
  type FrogEntry,
} from './frog-page';
import { buildSections } from './twitch-public-commands';

const config = (raw: Record<string, unknown> = {}) =>
  twitchChatConfigSchema.parse({
    channel: 'somechannel',
    points: { enabled: true, name: 'Ribbits' },
    ...raw,
    frogBox: { enabled: true, ...(raw.frogBox as object) },
  });
const { odds } = config().frogBox;
const all = (book: ReturnType<typeof frogBook>) => book.groups.flatMap((group) => group.frogs);

describe('frogPageOpen', () => {
  it('needs a channel and the box switched on, and nothing else', () => {
    expect(frogPageOpen(config())).toBe(true);
    expect(frogPageOpen(config({ points: { enabled: false } }))).toBe(true);
    expect(frogPageOpen(config({ frogBox: { enabled: false } }))).toBe(false);
    expect(frogPageOpen(config({ channel: null }))).toBe(false);
    expect(frogPageOpen(twitchChatConfigSchema.parse({ channel: 'somechannel' }))).toBe(false);
  });
});

describe('frogBook', () => {
  it('is a catalogue for anyone signed out: every frog, nobody’s', () => {
    const book = frogBook(odds, null);
    expect(book.signedIn).toBe(false);
    expect(all(book)).toHaveLength(FROGS.filter((frog) => !frog.retired).length);
    expect(all(book).every((frog) => frog.state === 'catalogue')).toBe(true);
    expect(book.groups.map((group) => [group.label, group.odds])).toEqual([
      ['Common', 60],
      ['Rare', 27],
      ['Epic', 10],
      ['Legendary', 3],
    ]);
  });

  it('marks what a signed-in viewer has and misses', () => {
    const book = frogBook(odds, [
      { frogId: 1, copies: 2, shinies: 1 },
      { frogId: 12, copies: 0, shinies: 1 },
      { frogId: 3, copies: 0, shinies: 0 }, // taken back: a row at zero is not a frog
    ]);
    expect(frogProgressText(book)).toBe(`2 of ${book.total}, 2 Shiny`);
    expect(book.groups.map((group) => group.owned)).toEqual([1, 1, 0, 0]);
    const state = (id: number) => all(book).find((frog) => frog.id === id)?.state;
    expect([state(1), state(12), state(3)]).toEqual(['owned', 'owned', 'missing']);
    // Signed in with nothing yet is not the catalogue.
    expect(all(frogBook(odds, [])).every((frog) => frog.state === 'missing')).toBe(true);
    expect(frogProgressText(frogBook(odds, []))).toBe(`0 of ${book.total}`);
  });

  it('lists a retired frog only for somebody who has it', () => {
    const clover = FROGS.find((frog) => frog.id === 2) as { retired?: boolean };
    clover.retired = true;
    try {
      const without = frogBook(odds, [{ frogId: 1, copies: 1, shinies: 0 }]);
      expect(all(without).some((frog) => frog.id === 2)).toBe(false);
      expect(frogProgressText(without)).toBe(`1 of ${FROGS.length - 1}`);
      expect(all(frogBook(odds, null)).some((frog) => frog.id === 2)).toBe(false);
      const owner = frogBook(odds, [{ frogId: 2, copies: 1, shinies: 0 }]);
      expect(all(owner).find((frog) => frog.id === 2)).toMatchObject({
        state: 'owned',
        retired: true,
      });
      expect(frogProgressText(owner)).toBe(`1 of ${FROGS.length}`);
    } finally {
      delete clover.retired;
    }
  });

  it('says it all in words, for a picture that can’t be seen', () => {
    const frog: FrogEntry = {
      id: 7,
      name: 'Muddle',
      rarity: 'common',
      retired: false,
      state: 'owned',
      copies: 3,
      shinies: 1,
    };
    expect(frogAltText(frog)).toBe('Muddle, #7, Common. You have 3 copies, 1 Shiny.');
    expect(frogAltText({ ...frog, copies: 1, shinies: 0 })).toMatch(/You have 1 copy\.$/);
    expect(frogAltText({ ...frog, state: 'missing' })).toMatch(/Not found yet\.$/);
    expect(frogAltText({ ...frog, state: 'catalogue' })).toBe('Muddle, #7, Common.');
    expect(frogAltText({ ...frog, retired: true })).toMatch(/No longer in boxes\.$/);
  });
});

describe('frogBoxTerms', () => {
  it('says the price and the rules that are on', () => {
    expect(frogBoxTerms(config())).toEqual({
      price: '150 Ribbits',
      rules: ['Boxes open while the stream is live.', 'Wait 1 minute between yours.'],
    });
    expect(
      frogBoxTerms(
        config({
          frogBox: { cost: 0, cooldown: 5400, perStream: 1, liveOnly: false, permission: 'vip' },
        }),
      ),
    ).toEqual({
      price: 'free',
      rules: [
        'They’re for VIPs and up.',
        'Wait 1 hour 30 minutes between yours.',
        'Up to 1 box each per stream.',
      ],
    });
  });

  it('is closed while Points are off, unless boxes are free', () => {
    const points = { enabled: false };
    expect(frogBoxTerms(config({ points }))).toEqual({ price: null, rules: [] });
    expect(frogBoxTerms(config({ points, frogBox: { cost: 0 } })).price).toBe('free');
  });
});

describe('the box on the commands page', () => {
  it('shows its price with the coin, as a reward does', () => {
    const box = buildSections(config())
      .flatMap((section) => section.commands)
      .find((command) => command.key === 'frog:open');
    expect(priceAndNotes(box!, 'Ribbits')).toMatchObject({ cost: '150' });
    expect(priceAndNotes(box!, 'Ribbits').notes).not.toContain('150 Ribbits');
  });
});
