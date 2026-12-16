import { twitchChatConfigSchema } from '@refx/shared';
import { describe, expect, it } from 'vitest';
import {
  betProblem,
  formatWatchTime,
  intervalPoints,
  joinNames,
  parseAmount,
  pickWeighted,
  runHeist,
  spinSlots,
  splitByTickets,
  ticketRequest,
} from './points';

const config = twitchChatConfigSchema.parse({}).points;

/** A fixed sequence of random() values. */
const sequence = (...values: number[]) => {
  let i = 0;
  return () => values[i++ % values.length] ?? 0;
};

describe('parseAmount', () => {
  it('reads plain, shorthand and comma amounts', () => {
    expect(parseAmount('100', 0)).toBe(100);
    expect(parseAmount('1,500', 0)).toBe(1500);
    expect(parseAmount('2.5k', 0)).toBe(2500);
    expect(parseAmount('1m', 0)).toBe(1_000_000);
  });

  it('reads all and percentages from the balance', () => {
    expect(parseAmount('all', 777)).toBe(777);
    expect(parseAmount('50%', 301)).toBe(150);
    expect(parseAmount('100%', 42)).toBe(42);
  });

  it('rejects junk, negatives and silly percentages', () => {
    for (const bad of ['', 'abc', '-5', '0%', '150%', '1e9', '99999999999']) {
      expect(parseAmount(bad, 1000)).toBeNull();
    }
  });
});

describe('betProblem', () => {
  const limits = { min: 10, max: 500 };
  it('checks the limits and the balance', () => {
    expect(betProblem(5, 1000, limits, 'points')).toMatch(/smallest/);
    expect(betProblem(600, 1000, limits, 'points')).toMatch(/biggest/);
    expect(betProblem(100, 50, limits, 'points')).toMatch(/only have 50/);
    expect(betProblem(0, 50, limits, 'points')).toMatch(/need some/);
    expect(betProblem(100, 100, limits, 'points')).toBeNull();
  });

  it('treats max 0 as no limit', () => {
    expect(betProblem(1_000_000, 2_000_000, { min: 10, max: 0 }, 'points')).toBeNull();
  });

  it('refuses a bet whose win would pass the points cap instead of paying short', () => {
    const limits = { min: 1, max: 0 };
    // 1.9B, bet 1B, could win 2B back: 0.9B + 2B > 2B cap.
    expect(betProblem(1e9, 1.9e9, limits, 'points', 2e9)).toMatch(/limit/);
    expect(betProblem(100, 1000, limits, 'points', 200)).toBeNull();
  });
});

describe('game settings must not print points', () => {
  const withPoints = (points: Record<string, unknown>) =>
    twitchChatConfigSchema.safeParse({ points: { enabled: true, ...points } });

  it('accepts the defaults', () => {
    expect(withPoints({}).success).toBe(true);
  });

  it('rejects gamble odds over 50%', () => {
    expect(withPoints({ gamble: { winChance: 60 } }).success).toBe(false);
  });

  it('rejects heists with chance × payout over 1', () => {
    expect(withPoints({ heist: { successChance: 90, payout: 2 } }).success).toBe(false);
    expect(withPoints({ heist: { successChance: 50, payout: 2 } }).success).toBe(true);
  });

  it('rejects slots that pay back more than they take, or repeat symbols', () => {
    expect(withPoints({ slots: { symbols: ['a', 'b', 'c', 'd', 'e'] } }).success).toBe(false);
    expect(withPoints({ slots: { symbols: ['a', 'a', 'b', 'c', 'd', 'e'] } }).success).toBe(false);
  });
});

describe('spinSlots', () => {
  const slots = { symbols: ['A', 'B', 'C'], threeMultiplier: 10, twoMultiplier: 1.5 };
  it('pays the jackpot for three of a kind', () => {
    const spin = spinSlots(100, slots, sequence(0, 0, 0));
    expect(spin.reels).toEqual(['A', 'A', 'A']);
    expect(spin.match).toBe(3);
    expect(spin.payout).toBe(1000);
  });

  it('pays two of a kind and nothing for no match', () => {
    expect(spinSlots(100, slots, sequence(0, 0.5, 0)).payout).toBe(150);
    const miss = spinSlots(100, slots, sequence(0, 0.4, 0.9));
    expect(miss.match).toBe(1);
    expect(miss.payout).toBe(0);
  });

  it('defaults to a house edge (expected return under the bet)', () => {
    const n = config.slots.symbols.length;
    const three = 1 / (n * n);
    const two = (3 * (n - 1)) / (n * n);
    const expected = three * config.slots.threeMultiplier + two * config.slots.twoMultiplier;
    expect(expected).toBeLessThan(1);
  });
});

describe('runHeist', () => {
  it('rolls each member on their own and pays the multiplier', () => {
    const crew = [
      { id: '1', name: 'a', login: 'a', bet: 100 },
      { id: '2', name: 'b', login: 'b', bet: 50 },
    ];
    // 0.1*100 = 10 < 45 → away; 0.9*100 = 90 → caught.
    const result = runHeist(crew, { successChance: 45, payout: 2 }, sequence(0.1, 0.9));
    expect(result.winners).toEqual([{ ...crew[0], payout: 200 }]);
    expect(result.caught).toEqual([crew[1]]);
  });
});

describe('intervalPoints', () => {
  const earn = { perInterval: 10, offlinePerInterval: 2, activeBonus: 5, subMultiplier: 2 };
  it('pays the base, the sub multiplier and the chat bonus while live', () => {
    expect(intervalPoints(earn, { live: true, active: false, subscriber: false })).toBe(10);
    expect(intervalPoints(earn, { live: true, active: true, subscriber: false })).toBe(15);
    expect(intervalPoints(earn, { live: true, active: true, subscriber: true })).toBe(25);
  });

  it('pays the offline rate and no chat bonus while offline', () => {
    expect(intervalPoints(earn, { live: false, active: true, subscriber: false })).toBe(2);
    expect(intervalPoints(earn, { live: false, active: true, subscriber: true })).toBe(4);
  });
});

describe('formatting', () => {
  it('formats watch time', () => {
    expect(formatWatchTime(0)).toBe('0m');
    expect(formatWatchTime(45 * 60)).toBe('45m');
    expect(formatWatchTime(12 * 3600 + 5 * 60)).toBe('12h 05m');
    expect(formatWatchTime(1234 * 3600)).toBe('1,234h 00m');
  });

  it('joins names under a limit', () => {
    expect(joinNames(['a', 'b', 'c'])).toBe('a, b, c');
    expect(joinNames(['alpha', 'bravo', 'charlie'], 12)).toBe('alpha, bravo and 1 more');
  });
});

describe('points config', () => {
  it('is off by default with sane game defaults', () => {
    expect(config.enabled).toBe(false);
    expect(config.name).toBe('points');
    expect(config.ignored).toContain('streamelements');
    expect(config.gamble.winChance).toBe(50);
  });

  it('lets a custom !points exist while points are off, and flags it once on', () => {
    const custom = {
      commands: [{ id: 'c1', name: 'points', response: 'hi' }],
    };
    expect(twitchChatConfigSchema.safeParse(custom).success).toBe(true);
    const on = twitchChatConfigSchema.safeParse({ ...custom, points: { enabled: true } });
    expect(on.success).toBe(false);
  });
});

describe('pickWeighted', () => {
  const holders = [
    { name: 'a', count: 1 },
    { name: 'b', count: 3 },
  ];

  it('gives each ticket one chance', () => {
    // 4 tickets: index 0 is a's, 1-3 are b's.
    expect(pickWeighted(holders, () => 0)?.name).toBe('a');
    expect(pickWeighted(holders, () => 0.24)?.name).toBe('a');
    expect(pickWeighted(holders, () => 0.25)?.name).toBe('b');
    expect(pickWeighted(holders, () => 0.999)?.name).toBe('b');
  });

  it('is null with no tickets', () => {
    expect(pickWeighted([])).toBeNull();
    expect(pickWeighted([{ count: 0 }])).toBeNull();
  });
});

describe('ticketRequest', () => {
  it('buys one by default, n when asked, and max as many as allowed and affordable', () => {
    expect(ticketRequest(undefined, 10, 5)).toEqual({ ok: true, count: 1 });
    expect(ticketRequest('3', 10, 5)).toEqual({ ok: true, count: 3 });
    expect(ticketRequest('max', 10, 5)).toEqual({ ok: true, count: 5 });
    expect(ticketRequest('all', 2, 5)).toEqual({ ok: true, count: 2 });
  });

  it('says why it can’t', () => {
    expect(ticketRequest('11', 10, 50)).toEqual({ ok: false, reason: 'limit' });
    expect(ticketRequest(undefined, 0, 50)).toEqual({ ok: false, reason: 'limit' });
    expect(ticketRequest('4', 10, 3)).toEqual({ ok: false, reason: 'afford' });
    expect(ticketRequest('max', 10, 0)).toEqual({ ok: false, reason: 'afford' });
    expect(ticketRequest('0', 10, 5)).toEqual({ ok: false, reason: 'usage' });
    expect(ticketRequest('lots', 10, 5)).toEqual({ ok: false, reason: 'usage' });
  });
});

describe('splitByTickets', () => {
  it('shares by ticket count and hands out every point', () => {
    const holders = [
      { id: 'a', count: 1 },
      { id: 'b', count: 2 },
    ];
    const split = splitByTickets(holders, 100);
    expect(split.map((s) => [s.holder.id, s.amount])).toEqual([
      ['a', 33],
      ['b', 67],
    ]);
    expect(split.reduce((n, s) => n + s.amount, 0)).toBe(100);
  });

  it('is empty with nothing to split or nobody to split it between', () => {
    expect(splitByTickets([{ count: 1 }], 0)).toEqual([]);
    expect(splitByTickets([], 50)).toEqual([]);
  });
});
