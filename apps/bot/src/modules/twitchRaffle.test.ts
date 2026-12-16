import { twitchChatConfigSchema, type TwitchPermission } from '@refx/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handlePointsCommand } from './twitchChatPoints';
import type { ChannelState, Chatter, ChatRuntime } from './twitchChatRuntime';
import { TwitchPoints } from './twitchPoints';

// In-memory balances standing in for the TwitchViewer table.
const db = vi.hoisted(() => {
  const balances = new Map<string, number>();
  /** Runs inside the next spend, before it lands (to race a command against it). */
  const hooks: { beforeSpend: (() => Promise<void>) | null; failGrantFor: string | null } = {
    beforeSpend: null,
    /** The next grant to this viewer throws (a database blip). */
    failGrantFor: null,
  };
  return { balances, hooks };
});

vi.mock('../services/redis', () => ({ redis: {} }));
vi.mock('./twitchPointsData', () => ({
  balanceOf: vi.fn(async (_g: string, id: string) => db.balances.get(id) ?? 0),
  spendPoints: vi.fn(async (_g: string, id: string, amount: number) => {
    const hook = db.hooks.beforeSpend;
    db.hooks.beforeSpend = null;
    if (hook) await hook();
    const have = db.balances.get(id) ?? 0;
    if (have < amount) return null;
    db.balances.set(id, have - amount);
    return have - amount;
  }),
  grantPoints: vi.fn(async (_g: string, viewer: { id: string }, delta: number) => {
    if (db.hooks.failGrantFor === viewer.id) {
      db.hooks.failGrantFor = null;
      throw new Error('connection reset');
    }
    // Clamped like the real SQL (2,000,000,000 cap).
    const now = Math.min(2_000_000_000, Math.max(0, (db.balances.get(viewer.id) ?? 0) + delta));
    db.balances.set(viewer.id, now);
    return now;
  }),
  awardMany: vi.fn(),
  findViewerByLogin: vi.fn(),
  getViewer: vi.fn(),
  pointsRank: vi.fn(),
  setPoints: vi.fn(),
  spendBoth: vi.fn(),
  topViewers: vi.fn(),
}));

const person = (id: string, level: TwitchPermission = 'everyone'): Chatter => ({
  id,
  login: id,
  name: id.toUpperCase(),
  level,
});
const MOD = person('mod', 'moderator');

function setup(raffle: Record<string, unknown> = {}) {
  const said: string[] = [];
  const replies: string[] = [];
  const state = {
    guildId: 'g1',
    broadcasterId: 'b1',
    login: 'chan',
    cooldowns: new Map(),
    config: twitchChatConfigSchema.parse({
      channel: 'chan',
      points: { enabled: true, name: 'Ribbits', raffle },
    }),
  } as unknown as ChannelState;
  const rt = {
    ctx: { logger: { warn: vi.fn(), error: vi.fn() } },
    bot: { id: 'bot', login: 'hopps' },
    say: vi.fn(async (_s: unknown, message: string) => void said.push(message)),
    respond: vi.fn(async (_s: unknown, c: Chatter, message: string) =>
      void replies.push(`${c.id}: ${message}`),
    ),
    log: vi.fn(async () => null),
    channelState: () => state,
  } as unknown as ChatRuntime & { points: TwitchPoints };
  (rt as { points: TwitchPoints }).points = new TwitchPoints(rt);
  const run = (chatter: Chatter, key: 'raffle' | 'join', ...args: string[]) =>
    handlePointsCommand(rt, state, chatter, key, args);
  const total = () => [...db.balances.values()].reduce((a, b) => a + b, 0);
  return { rt, state, run, said, replies, total };
}

describe('ticket pot raffles', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    db.balances.clear();
    db.hooks.beforeSpend = null;
  });
  afterEach(() => vi.useRealTimers());

  it('sells tickets, then pays the whole pot to one ticket holder', async () => {
    const { run, said, replies, total } = setup();
    db.balances.set('a', 200);
    db.balances.set('b', 120);
    const before = total();
    await run(MOD, 'raffle', '50');
    expect(said.at(-1)).toContain('Tickets are 50 Ribbits each');
    await run(person('a'), 'join', '3');
    await run(person('b'), 'join', 'max');
    expect(db.balances.get('a')).toBe(50);
    expect(db.balances.get('b')).toBe(20);
    // Purchases are confirmed together a few seconds later, not one by one.
    expect(replies).toEqual([]);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(said.at(-1)).toBe('🎟️ A (3 tickets), B (2 tickets) · the pot is 250 Ribbits.');
    await run(MOD, 'raffle', 'end');
    expect(said.at(-1)).toMatch(/won the raffle pot of 250 Ribbits with \d of 5 tickets! \(2 entered\)/);
    // Points only moved between players.
    expect(total()).toBe(before);
    expect([db.balances.get('a'), db.balances.get('b')]).toContainEqual(250 + (said.at(-1)?.includes('A won') ? 50 : 20));
  });

  it('caps tickets per viewer and checks they can pay', async () => {
    const { run, replies } = setup({ maxTickets: 3 });
    db.balances.set('a', 1000);
    db.balances.set('poor', 30);
    await run(MOD, 'raffle', '50');
    await run(person('a'), 'join', '4');
    expect(replies.at(-1)).toContain('you can buy 3 more tickets');
    await run(person('a'), 'join', '3');
    vi.advanceTimersByTime(11_000); // past the complaint gap
    await run(person('a'), 'join');
    expect(replies.at(-1)).toContain('you already have the most tickets (3)');
    expect(db.balances.get('a')).toBe(850);
    await run(person('poor'), 'join');
    expect(replies.at(-1)).toBe('poor: a ticket costs 50 Ribbits; you have 30.');
    expect(db.balances.get('poor')).toBe(30);
  });

  it('refunds every ticket when cancelled', async () => {
    const { run, said } = setup();
    db.balances.set('a', 200);
    db.balances.set('b', 100);
    await run(MOD, 'raffle', '25');
    await run(person('a'), 'join', '4');
    await run(person('b'), 'join', '2');
    await run(MOD, 'raffle', 'cancel');
    expect(said.at(-1)).toBe('The raffle was cancelled. Everyone got their Ribbits back (150 in all).');
    expect(db.balances.get('a')).toBe(200);
    expect(db.balances.get('b')).toBe(100);
  });

  it('refunds every ticket when the bot shuts down mid-raffle', async () => {
    vi.useRealTimers();
    const { rt, run } = setup();
    db.balances.set('a', 200);
    await run(MOD, 'raffle', '50');
    await run(person('a'), 'join', '2');
    expect(db.balances.get('a')).toBe(100);
    await rt.points.shutdown(200);
    expect(db.balances.get('a')).toBe(200);
  });

  it('hands back a ticket bought as the raffle ends', async () => {
    const { run, replies } = setup();
    db.balances.set('a', 100);
    db.balances.set('late', 100);
    await run(MOD, 'raffle', '50');
    await run(person('a'), 'join');
    // The raffle is cancelled while late's payment is going through.
    db.hooks.beforeSpend = () => run(MOD, 'raffle', 'cancel');
    await run(person('late'), 'join');
    expect(db.balances.get('late')).toBe(100);
    expect(replies.at(-1)).toContain('too late, the raffle is over');
  });

  it('gives a lone buyer their points back', async () => {
    const { run, said } = setup();
    db.balances.set('a', 100);
    await run(MOD, 'raffle', '50');
    await run(person('a'), 'join', '2');
    await run(MOD, 'raffle', 'end');
    expect(said.at(-1)).toBe('Only A bought tickets, so they get their 100 Ribbits back.');
    expect(db.balances.get('a')).toBe(100);
  });

  it('refunds everyone when paying the winner fails', async () => {
    const { run, said } = setup();
    db.balances.set('a', 100);
    db.balances.set('b', 100);
    await run(MOD, 'raffle', '50');
    await run(person('a'), 'join');
    await run(person('b'), 'join');
    db.hooks.failGrantFor = 'a';
    const realRandom = Math.random;
    Math.random = () => 0; // a holds the first ticket
    try {
      await run(MOD, 'raffle', 'end');
    } finally {
      Math.random = realRandom;
    }
    expect(said.at(-1)).toBe('The raffle draw went wrong, so everyone got their Ribbits back.');
    expect(db.balances.get('a')).toBe(100);
    expect(db.balances.get('b')).toBe(100);
  });

  it('gives back what a winner at the points cap can’t hold', async () => {
    const { run, said, total } = setup();
    db.balances.set('a', 1_999_999_950);
    db.balances.set('b', 1000);
    await run(MOD, 'raffle', '100');
    await run(person('a'), 'join');
    await run(person('b'), 'join', '3');
    const before = total();
    const realRandom = Math.random;
    Math.random = () => 0; // a wins: room for 150 of the 400 pot
    try {
      await run(MOD, 'raffle', 'end');
    } finally {
      Math.random = realRandom;
    }
    expect(db.balances.get('a')).toBe(2_000_000_000);
    expect(db.balances.get('b')).toBe(700 + 250);
    expect(total()).toBe(before + 400);
    expect(said.at(-1)).toContain('won the raffle pot of 150 Ribbits');
    expect(said.at(-1)).toContain('the other 250 went back to the others');
  });

  it('keeps a raffle in the guild that started it', async () => {
    const { run, state } = setup();
    db.balances.set('a', 100);
    await run(MOD, 'raffle', '50');
    // Another guild takes over the channel mid-raffle.
    (state as { guildId: string }).guildId = 'g2';
    await run(person('a'), 'join');
    expect(db.balances.get('a')).toBe(100);
  });

  it('only lets mods start one', async () => {
    const { run, said } = setup();
    await run(person('a'), 'raffle', '50');
    expect(said).toEqual([]);
  });
});

describe('free raffles', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    db.balances.clear();
  });
  afterEach(() => vi.useRealTimers());

  it('still run with !raffle free <prize>: joining costs nothing', async () => {
    const { run, said } = setup();
    db.balances.set('a', 10);
    await run(MOD, 'raffle', 'free', '500');
    expect(said.at(-1)).toContain('Raffle for 500 Ribbits! Type !join');
    await run(person('a'), 'join');
    expect(db.balances.get('a')).toBe(10);
    await run(MOD, 'raffle', 'end');
    expect(db.balances.get('a')).toBe(510);
  });

  it('are what !raffle <amount> starts in free mode', async () => {
    const { run, said } = setup({ mode: 'free' });
    await run(MOD, 'raffle', '500');
    expect(said.at(-1)).toContain('Raffle for 500 Ribbits!');
  });
});
