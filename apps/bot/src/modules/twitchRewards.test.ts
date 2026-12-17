import { rewardsListMessage, twitchChatConfigSchema, type TwitchPermission } from '@refx/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { compileBlockedTerms } from '../lib/twitchChat/filters';
import type { ChannelState, ChatEvent, Chatter, ChatRuntime } from './twitchChatRuntime';
import { spendPoints } from './twitchPointsData';
import {
  formatWait,
  handleRewardCommand,
  rewardInputText,
  rewardsReply,
} from './twitchRewards';

/**
 * Rewards from chat. The database is an in-memory list of redemptions and
 * balances; a transaction puts both back when it throws (as Postgres rolls
 * back), and the per-reward lock is a real lock held until the transaction
 * ends, so two redemptions at once run one after the other.
 */
interface Row {
  id: string;
  guildId: string;
  rewardId: string;
  userId: string;
  cost: number;
  input: string | null;
  streamId: string | null;
  status: 'PENDING' | 'DONE' | 'REFUNDED';
  createdAt: Date;
}

const fake = vi.hoisted(() => ({
  rows: [] as Row[],
  balances: new Map<string, number>(),
  hooks: { failInsert: false },
  /** When the last stream ended: offline limits count from here. */
  offlineSince: null as Date | null,
  locks: new Map<string, Promise<void>>(),
}));

const spend = vi.hoisted(() =>
  vi.fn(async (_g: string, id: string, amount: number) => {
    const have = fake.balances.get(id) ?? 0;
    if (amount <= 0) return have;
    if (have < amount) return null;
    fake.balances.set(id, have - amount);
    return have - amount;
  }),
);

// The chat command redeems through the shared redeemReward with the
// database's rewardRedeemStore(): this is that store, over the fake above.
vi.mock('@refx/database', () => {
  type Release = () => void;
  const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
  const lockReward = async (release: Release[], guildId: string, rewardId: string) => {
    const key = `${guildId}:${rewardId}`;
    const held = fake.locks.get(key) ?? Promise.resolve();
    let done!: () => void;
    const mine = new Promise<void>((resolve) => (done = resolve));
    fake.locks.set(
      key,
      held.then(() => mine),
    );
    release.push(done);
    await held;
  };
  const rewardUsage = async (q: {
    guildId: string;
    rewardId: string;
    userId: string;
    streamId: string | null;
  }) => {
    // A real round trip yields, so another redemption could slip in here without the lock.
    await tick();
    const counted = fake.rows.filter(
      (row) =>
        row.guildId === q.guildId && row.rewardId === q.rewardId && row.status !== 'REFUNDED',
    );
    const latest = (rows: Row[]) =>
      rows.reduce<Date | null>((at, row) => (!at || row.createdAt > at ? row.createdAt : at), null);
    const mine = counted.filter((row) => row.userId === q.userId);
    const since = fake.offlineSince;
    const inStream = (rows: Row[]) =>
      rows.filter((row) =>
        q.streamId
          ? row.streamId === q.streamId
          : row.streamId === null && (!since || row.createdAt >= since),
      ).length;
    return {
      lastAt: latest(counted),
      userLastAt: latest(mine),
      streamCount: inStream(counted),
      userStreamCount: inStream(mine),
    };
  };
  const createRedemption = async (
    data: Omit<Row, 'id' | 'status' | 'createdAt'> & { done: boolean; at?: Date },
  ) => {
    await tick();
    if (fake.hooks.failInsert) throw new Error('insert failed');
    const row: Row = {
      id: `r${fake.rows.length + 1}`,
      guildId: data.guildId,
      rewardId: data.rewardId,
      userId: data.userId,
      cost: data.cost,
      input: data.input,
      streamId: data.streamId,
      status: data.done ? 'DONE' : 'PENDING',
      createdAt: data.at ?? new Date(),
    };
    fake.rows.push(row);
    return { id: row.id, createdAt: row.createdAt };
  };
  const store = {
    transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => {
      const rows = fake.rows.map((row) => ({ ...row }));
      const balances = new Map(fake.balances);
      const release: Release[] = [];
      try {
        return await fn({
          lockReward: (guildId: string, rewardId: string) => lockReward(release, guildId, rewardId),
          findByKey: async () => null,
          rewardUsage,
          spendPoints: spend,
          createRedemption,
        });
      } catch (err) {
        fake.rows.splice(0, fake.rows.length, ...rows);
        fake.balances.clear();
        for (const [id, points] of balances) fake.balances.set(id, points);
        throw err;
      } finally {
        for (const done of release) done();
      }
    },
    findByKey: async () => null,
    isDuplicateKey: () => false,
  };
  return { prisma: {}, rewardRedeemStore: () => store };
});
vi.mock('./twitchPointsData', () => ({ spendPoints: spend }));
// The on-screen alerts it pushes, instead of Redis.
const alerts = vi.hoisted(() => ({ sent: [] as Record<string, unknown>[] }));
vi.mock('./twitchRewardAlerts', () => ({
  sendRewardAlert: async (_rt: unknown, _state: unknown, redeem: Record<string, unknown>) =>
    void alerts.sent.push(redeem),
}));

const person = (id: string, level: TwitchPermission = 'everyone'): Chatter => ({
  id,
  login: id,
  name: id.toUpperCase(),
  level,
  messageId: `m-${id}`,
});
const MOD = person('mod', 'moderator');
const VIP = person('vip', 'vip');
const OWNER = person('owner', 'broadcaster');

const HYDRATE = {
  id: 'hydrate',
  title: 'Hydrate🫗',
  command: 'hydrate',
  aliases: ['water'],
  cost: 250,
  cooldown: 300,
};
const SURVIVOR = {
  id: 'survivor',
  title: 'Choose My Survivor!🔦',
  command: 'survivor',
  cost: 1500,
  input: 'required',
  inputHint: 'survivor’s name',
  message: '$(user) picked $(input) for $(cost) $(currency)!',
  cooldown: 0,
  perStream: 2,
  perUserPerStream: 1,
};

function setup(rewards: Record<string, unknown>[] = [HYDRATE, SURVIVOR], extra: Record<string, unknown> = {}) {
  const replies: string[] = [];
  const said: string[] = [];
  const config = twitchChatConfigSchema.parse({
    channel: 'chan',
    points: { enabled: true, name: 'Ribbits' },
    blockedTerms: { terms: [{ id: 't1', phrase: 'badword' }] },
    rewards: { rewards },
    ...extra,
  });
  const state = {
    guildId: 'g1',
    broadcasterId: 'b1',
    login: 'chan',
    live: true,
    liveStream: { id: 's1', at: Date.now() },
    cooldowns: new Map(),
    config,
    blocked: compileBlockedTerms(config.blockedTerms),
  } as unknown as ChannelState;
  const warn = vi.fn();
  const rt = {
    ctx: { logger: { warn, error: vi.fn() } },
    say: vi.fn(async (_s: unknown, message: string) => void said.push(message)),
    respond: vi.fn(
      async (_s: unknown, c: Chatter, message: string) => void replies.push(`${c.id}: ${message}`),
    ),
    stream: vi.fn(async () => null),
  } as unknown as ChatRuntime;
  const reward = (id: string) => state.config.rewards.rewards.find((entry) => entry.id === id)!;
  const run = (who: Chatter, id: string, input = '') =>
    handleRewardCommand(rt, state, who, reward(id), input);
  return { rt, state, replies, said, warn, run };
}

/** Move the clock on (past the reply and repeat gaps unless told otherwise). */
const later = (ms = 11_000) => vi.setSystemTime(Date.now() + ms);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-16T20:00:00Z'));
  fake.rows.length = 0;
  fake.balances.clear();
  fake.locks.clear();
  fake.hooks.failInsert = false;
  fake.offlineSince = null;
  alerts.sent.length = 0;
  vi.mocked(spendPoints).mockClear();
});
afterEach(() => vi.useRealTimers());

describe('redeeming a reward', () => {
  it('charges, puts it in the queue for this stream and announces it', async () => {
    const { replies, said, run } = setup();
    fake.balances.set('a', 1000);
    await run(person('a'), 'hydrate', 'ignored words');
    expect(fake.balances.get('a')).toBe(750);
    expect(fake.rows).toEqual([
      expect.objectContaining({
        rewardId: 'hydrate',
        userId: 'a',
        status: 'PENDING',
        streamId: 's1',
        // A reward without text ignores what comes after the command.
        input: null,
      }),
    ]);
    expect(said).toEqual(['A redeemed Hydrate🫗!']);
    expect(replies).toEqual([]);
  });

  it('marks it done straight away when it skips the queue', async () => {
    const { run } = setup([{ ...HYDRATE, skipQueue: true }]);
    fake.balances.set('a', 1000);
    await run(person('a'), 'hydrate');
    expect(fake.rows[0]?.status).toBe('DONE');
  });

  it('asks for the text when it needs some, without charging', async () => {
    const { replies, said, run } = setup();
    fake.balances.set('a', 5000);
    await run(person('a'), 'survivor', '   ');
    expect(replies).toEqual(['a: Usage: !survivor <survivor’s name> (costs 1,500 Ribbits)']);
    expect(fake.balances.get('a')).toBe(5000);
    expect(fake.rows).toEqual([]);
    later();
    await run(person('a'), 'survivor', '  Meg   Thomas ');
    expect(fake.rows[0]?.input).toBe('Meg Thomas');
    expect(said).toEqual(['A picked Meg Thomas for 1,500 Ribbits!']);
    expect(fake.balances.get('a')).toBe(3500);
  });

  it('never lets the text be a chat command, and refuses blocked terms', async () => {
    const { replies, said, run } = setup();
    fake.balances.set('a', 5000);
    fake.balances.set('b', 5000);
    await run(person('a'), 'survivor', '/ban someone');
    expect(said).toEqual(['A picked ban someone for 1,500 Ribbits!']);
    await run(person('b'), 'survivor', 'my badword');
    expect(replies).toEqual(['b: that text isn’t allowed here. Nothing was charged.']);
    expect(fake.balances.get('b')).toBe(5000);
  });

  it('says how many points it needs when they’re short', async () => {
    const { replies, said, run } = setup();
    fake.balances.set('a', 100);
    await run(person('a'), 'survivor', 'Meg');
    expect(replies).toEqual(['a: you need 1,500 Ribbits to redeem Choose My Survivor!🔦.']);
    expect(fake.balances.get('a')).toBe(100);
    expect(fake.rows).toEqual([]);
    expect(said).toEqual([]);
  });

  it('gives the points back when the redemption can’t be saved', async () => {
    const { replies, said, warn, run } = setup();
    fake.balances.set('a', 1000);
    fake.hooks.failInsert = true;
    await run(person('a'), 'hydrate');
    expect(fake.balances.get('a')).toBe(1000);
    expect(fake.rows).toEqual([]);
    expect(replies).toEqual(['a: Hydrate🫗 didn’t go through. Nothing was charged.']);
    expect(said).toEqual([]);
    expect(warn).toHaveBeenCalled();
  });

  it('only works while live (or offline when allowed)', async () => {
    const { state, replies, run } = setup([HYDRATE, { ...HYDRATE, id: 'nap', command: 'nap', title: 'Nap', aliases: [], whenLive: false, whenOffline: true }]);
    fake.balances.set('a', 1000);
    state.live = false;
    await run(person('a'), 'hydrate');
    later();
    state.live = true;
    await run(person('a'), 'nap');
    expect(replies).toEqual([
      'a: Hydrate🫗 can only be redeemed while the stream is live.',
      'a: Nap can only be redeemed while the stream is offline.',
    ]);
    expect(fake.balances.get('a')).toBe(1000);
    // Offline redemptions have no stream.
    later();
    state.live = false;
    await run(person('a'), 'nap');
    expect(fake.rows[0]).toMatchObject({ rewardId: 'nap', streamId: null });
  });

  it('refuses a paid reward while Points are off', async () => {
    const { state, replies, run } = setup();
    state.config.points.enabled = false;
    fake.balances.set('a', 1000);
    await run(person('a'), 'hydrate');
    expect(replies).toEqual(['a: !hydrate needs Points switched on.']);
    expect(fake.rows).toEqual([]);
  });
});

describe('on-screen alerts', () => {
  it('shows one alert per redeem, with what they paid and typed', async () => {
    const { run } = setup([{ ...SURVIVOR, color: '#FF6905' }, HYDRATE]);
    fake.balances.set('a', 5000);
    await run(person('a'), 'survivor', '  Meg   Thomas ');
    expect(alerts.sent).toEqual([
      {
        id: 'r1',
        source: 'chat',
        viewer: 'A',
        reward: expect.objectContaining({ id: 'survivor', color: '#FF6905' }),
        title: 'Choose My Survivor!🔦',
        cost: 1500,
        input: 'Meg Thomas',
      },
    ]);
  });

  it('sends the price actually paid: 0 for a mod who redeems free', async () => {
    const { run } = setup();
    await run(MOD, 'hydrate');
    expect(alerts.sent).toEqual([expect.objectContaining({ cost: 0, viewer: 'MOD', input: null })]);
  });

  it('never shows one for a refused or failed redeem', async () => {
    const { run } = setup();
    fake.balances.set('a', 100);
    fake.balances.set('b', 5000);
    // Short of points.
    await run(person('a'), 'survivor', 'Meg');
    // A blocked term.
    await run(person('b'), 'survivor', 'my badword');
    // No text where some is needed.
    later();
    await run(person('b'), 'survivor', '  ');
    // The row couldn't be saved (rolled back).
    later();
    fake.hooks.failInsert = true;
    await run(person('b'), 'hydrate');
    expect(alerts.sent).toEqual([]);
    // On cooldown after one that went through.
    fake.hooks.failInsert = false;
    later();
    await run(person('b'), 'hydrate');
    later();
    await run(person('a'), 'hydrate');
    expect(alerts.sent).toHaveLength(1);
  });
});

describe('role pricing', () => {
  const priced = (rewards: Record<string, unknown>[], pricing: Record<string, unknown>) =>
    setup(rewards, { rewards: { rewards, pricing } });
  const ANNOUNCED = { ...HYDRATE, message: '$(user) paid $(cost) $(currency)' };

  it('charges a VIP the discounted price, stores it on the row and announces it', async () => {
    const { said, run } = priced([ANNOUNCED], { vipDiscount: 20 });
    fake.balances.set('vip', 1000);
    await run(VIP, 'hydrate');
    expect(fake.balances.get('vip')).toBe(800);
    expect(fake.rows).toEqual([expect.objectContaining({ userId: 'vip', cost: 200 })]);
    expect(said).toEqual(['VIP paid 200 Ribbits']);
  });

  it('tells a VIP who’s short what they would pay', async () => {
    const { replies, run } = priced([SURVIVOR], { vipDiscount: 50 });
    fake.balances.set('vip', 100);
    await run(VIP, 'survivor', 'Meg');
    expect(replies).toEqual(['vip: you need 750 Ribbits to redeem Choose My Survivor!🔦.']);
    expect(fake.balances.get('vip')).toBe(100);
    expect(fake.rows).toEqual([]);
  });

  it('lets mods and the broadcaster redeem free without touching their points', async () => {
    const { said, run } = priced([{ ...ANNOUNCED, cooldown: 0 }], { vipDiscount: 20 });
    await run(MOD, 'hydrate');
    await run(OWNER, 'hydrate');
    expect(spendPoints).not.toHaveBeenCalled();
    expect(fake.rows.map((row) => [row.userId, row.cost])).toEqual([
      ['mod', 0],
      ['owner', 0],
    ]);
    expect(said).toEqual(['MOD paid 0 Ribbits', 'OWNER paid 0 Ribbits']);
  });

  it('doesn’t need Points on when the redemption is free for a mod', async () => {
    const { state, replies, run } = priced([HYDRATE], {});
    state.config.points.enabled = false;
    fake.balances.set('a', 1000);
    await run(MOD, 'hydrate');
    later();
    await run(person('a'), 'hydrate');
    expect(fake.rows.map((row) => row.userId)).toEqual(['mod']);
    expect(replies).toEqual(['a: !hydrate needs Points switched on.']);
    expect(spendPoints).not.toHaveBeenCalled();
  });

  it('charges mods the full cost when mods free is off', async () => {
    const { run } = priced([HYDRATE], { modsFree: false });
    fake.balances.set('mod', 1000);
    await run(MOD, 'hydrate');
    expect(fake.balances.get('mod')).toBe(750);
    expect(fake.rows[0]?.cost).toBe(250);
  });

  it('charges everyone the base cost on a reward with discounts off', async () => {
    const { run } = priced([{ ...HYDRATE, cooldown: 0, discounts: false }], { vipDiscount: 50 });
    fake.balances.set('vip', 1000);
    fake.balances.set('mod', 1000);
    await run(VIP, 'hydrate');
    await run(MOD, 'hydrate');
    expect(fake.balances.get('vip')).toBe(750);
    expect(fake.balances.get('mod')).toBe(750);
    expect(fake.rows.map((row) => row.cost)).toEqual([250, 250]);
  });

  it('still holds the limits for mods who redeem free', async () => {
    const { replies, run } = priced([{ ...SURVIVOR, perUserPerStream: 0, perStream: 1 }], {});
    await run(MOD, 'survivor', 'Meg');
    later();
    await run(OWNER, 'survivor', 'Jake');
    expect(fake.rows).toHaveLength(1);
    expect(replies).toEqual(['owner: Choose My Survivor!🔦 can’t be redeemed again this stream.']);
  });

  it('shows the viewer’s own price in the usage reply', async () => {
    const { replies, run } = priced([SURVIVOR], { vipDiscount: 10 });
    await run(VIP, 'survivor');
    later();
    await run(MOD, 'survivor');
    expect(replies).toEqual([
      'vip: Usage: !survivor <survivor’s name> (costs 1,350 Ribbits)',
      'mod: Usage: !survivor <survivor’s name>',
    ]);
  });
});

describe('reward cooldowns', () => {
  it('holds the channel cooldown for everyone, mods included', async () => {
    const { replies, run } = setup();
    for (const id of ['a', 'b', 'mod']) fake.balances.set(id, 1000);
    await run(person('a'), 'hydrate');
    later(30_000);
    await run(person('b'), 'hydrate');
    await run(MOD, 'hydrate');
    expect(replies).toEqual([
      'b: Hydrate🫗 is on cooldown. Try again in 4m 30s.',
      'mod: Hydrate🫗 is on cooldown. Try again in 4m 30s.',
    ]);
    later(270_000);
    await run(person('b'), 'hydrate');
    expect(fake.rows.map((row) => row.userId)).toEqual(['a', 'b']);
  });

  it('holds the per-viewer cooldown, which mods and the broadcaster skip', async () => {
    const { replies, run } = setup([{ ...HYDRATE, cooldown: 0, userCooldown: 600 }]);
    for (const id of ['a', 'b', 'mod']) fake.balances.set(id, 5000);
    await run(person('a'), 'hydrate');
    later(60_000);
    await run(person('a'), 'hydrate');
    await run(person('b'), 'hydrate');
    await run(MOD, 'hydrate');
    later(3_000);
    await run(MOD, 'hydrate');
    expect(replies).toEqual(['a: you can redeem Hydrate🫗 again in 9m.']);
    expect(fake.rows.map((row) => row.userId)).toEqual(['a', 'b', 'mod', 'mod']);
  });

  it('drops a viewer’s quick repeats without asking the database', async () => {
    const { run } = setup([{ ...HYDRATE, cooldown: 0 }]);
    fake.balances.set('a', 5000);
    await run(person('a'), 'hydrate');
    await run(person('a'), 'hydrate');
    expect(fake.rows).toHaveLength(1);
    later(2_500);
    await run(person('a'), 'hydrate');
    expect(fake.rows).toHaveLength(2);
  });

  it('replies to the same viewer at most once every few seconds', async () => {
    const { replies, run } = setup();
    fake.balances.set('a', 0);
    await run(person('a'), 'survivor', 'Meg');
    later(3_000);
    await run(person('a'), 'survivor', 'Meg');
    expect(replies).toHaveLength(1);
    later(11_000);
    await run(person('a'), 'survivor', 'Meg');
    expect(replies).toHaveLength(2);
  });
});

describe('per-stream limits', () => {
  it('caps redemptions per stream and per viewer, and starts again next stream', async () => {
    const { state, replies, run } = setup();
    for (const id of ['a', 'b', 'c']) fake.balances.set(id, 10_000);
    await run(person('a'), 'survivor', 'Meg');
    later();
    await run(person('a'), 'survivor', 'Dwight');
    await run(person('b'), 'survivor', 'Claudette');
    await run(person('c'), 'survivor', 'Jake');
    expect(replies).toEqual([
      'a: you’ve redeemed Choose My Survivor!🔦 as many times as you can this stream.',
      'c: Choose My Survivor!🔦 can’t be redeemed again this stream.',
    ]);
    expect(fake.balances.get('c')).toBe(10_000);
    state.liveStream = { id: 's2', at: Date.now() };
    later();
    await run(person('c'), 'survivor', 'Jake');
    expect(fake.rows.filter((row) => row.streamId === 's2')).toHaveLength(1);
  });

  it('doesn’t count refunded redemptions', async () => {
    const { run } = setup();
    fake.balances.set('a', 10_000);
    await run(person('a'), 'survivor', 'Meg');
    fake.rows[0]!.status = 'REFUNDED';
    later();
    await run(person('a'), 'survivor', 'Dwight');
    expect(fake.rows.map((row) => row.input)).toEqual(['Meg', 'Dwight']);
  });

  it('lets only one of two viewers through when one redemption is left', async () => {
    const { replies, said, run } = setup([{ ...SURVIVOR, perStream: 1 }]);
    fake.balances.set('a', 5000);
    fake.balances.set('b', 5000);
    await Promise.all([run(person('a'), 'survivor', 'Meg'), run(person('b'), 'survivor', 'Jake')]);
    expect(fake.rows).toHaveLength(1);
    expect(said).toHaveLength(1);
    expect(replies).toHaveLength(1);
    expect(replies[0]).toMatch(/can’t be redeemed again this stream/);
    // Only the one that got through paid.
    expect(fake.balances.get('a')! + fake.balances.get('b')!).toBe(8500);
  });

  it('holds the limits offline too, counted since the last stream ended', async () => {
    const offline = { ...SURVIVOR, whenOffline: true, cooldown: 0 };
    const { state, replies, run } = setup([offline]);
    state.live = false;
    state.liveStream = null;
    for (const id of ['a', 'b', 'c']) fake.balances.set(id, 10_000);
    await run(person('a'), 'survivor', 'Meg');
    later();
    await run(person('a'), 'survivor', 'Dwight');
    await run(person('b'), 'survivor', 'Claudette');
    await run(person('c'), 'survivor', 'Jake');
    expect(replies).toEqual([
      'a: you’ve redeemed Choose My Survivor!🔦 as many times as you can until after the next stream.',
      'c: Choose My Survivor!🔦 can’t be redeemed again until after the next stream.',
    ]);
    expect(fake.rows.map((row) => row.streamId)).toEqual([null, null]);
    // A stream came and went: the offline counts start again.
    later();
    fake.offlineSince = new Date(Date.now());
    later();
    await run(person('c'), 'survivor', 'Jake');
    expect(fake.rows.map((row) => row.userId)).toEqual(['a', 'b', 'c']);
  });

  it('records the time on the clock the cooldowns were checked against', async () => {
    const { run } = setup();
    fake.balances.set('a', 1000);
    await run(person('a'), 'hydrate');
    expect(fake.rows[0]?.createdAt.getTime()).toBe(new Date('2026-12-16T20:00:00Z').getTime());
  });

  it('waits for the stream id before a limited reward, and asks Twitch when no event came', async () => {
    const { state, rt, replies, run } = setup();
    state.liveStream = null;
    fake.balances.set('a', 5000);
    await run(person('a'), 'survivor', 'Meg');
    expect(replies).toEqual(['a: I can’t see the stream yet, try again in a minute.']);
    expect(fake.rows).toEqual([]);
    vi.mocked(rt.stream).mockResolvedValue({ id: 's9' } as never);
    later();
    await run(person('a'), 'survivor', 'Meg');
    expect(fake.rows[0]?.streamId).toBe('s9');
  });
});

describe('reward helpers', () => {
  it('reads the text after the command, without a reply’s @mention', () => {
    const event = (text: string, reply = false) =>
      ({
        message: { text },
        reply: reply ? { parent_user_login: 'someone' } : null,
      }) as unknown as ChatEvent;
    expect(rewardInputText(event('!survivor Meg Thomas'), [])).toBe('Meg Thomas');
    expect(rewardInputText(event('@someone !survivor Meg', true), [])).toBe('Meg');
    expect(rewardInputText(event('!hydrate'), [])).toBe('');
    expect(rewardInputText(undefined, ['Meg', 'Thomas'])).toBe('Meg Thomas');
  });

  it('formats waits', () => {
    expect([0.2, 45, 60, 272, 3600, 5400, 90_000, 86_400].map(formatWait)).toEqual([
      '1s',
      '45s',
      '1m',
      '4m 32s',
      '1h 00m',
      '1h 30m',
      '1d 1h',
      '1d',
    ]);
  });

  it('lists the switched-on rewards for !rewards', () => {
    const { state } = setup([HYDRATE, SURVIVOR, { ...HYDRATE, id: 'off', command: 'off', aliases: [], enabled: false }]);
    // Base prices, then the perks.
    expect(rewardsReply(state.config)).toBe(
      'Rewards (Ribbits): !hydrate (250) · !survivor (1,500). Mods free.',
    );
    const vip = setup([HYDRATE], { rewards: { rewards: [HYDRATE], pricing: { vipDiscount: 20 } } });
    expect(rewardsReply(vip.state.config)).toBe(
      'Rewards (Ribbits): !hydrate (250). VIPs 20% off, mods free.',
    );
  });

  it('adds the viewer site link to !rewards only while the site is open', () => {
    const url = (path: string) => `https://thesleepyfroggo.com${path}`;
    const web = { ...HYDRATE, allowWeb: true };
    // Site on with a reward allowed on it: the link goes on the end.
    const open = setup([web, SURVIVOR], { rewards: { viewerSite: true, rewards: [web, SURVIVOR] } });
    expect(rewardsReply(open.state.config, url)).toBe(
      'Rewards (Ribbits): !hydrate (250) · !survivor (1,500). Mods free. Or redeem at https://thesleepyfroggo.com/c/chan',
    );
    // No perks line: a full stop before the link.
    const plain = setup([web], {
      rewards: { viewerSite: true, rewards: [web], pricing: { modsFree: false } },
    });
    expect(rewardsReply(plain.state.config, url)).toBe(
      'Rewards (Ribbits): !hydrate (250). Or redeem at https://thesleepyfroggo.com/c/chan',
    );
    // Site off, no reward allowed on it, or no dashboard address: no link.
    const off = setup([web], { rewards: { viewerSite: false, rewards: [web] } });
    expect(rewardsReply(off.state.config, url)).not.toContain('redeem at');
    const none = setup([HYDRATE], { rewards: { viewerSite: true, rewards: [HYDRATE] } });
    expect(rewardsReply(none.state.config, url)).not.toContain('redeem at');
    expect(rewardsReply(open.state.config, () => null)).not.toContain('redeem at');
    expect(rewardsReply(open.state.config)).not.toContain('redeem at');
  });

  it('shortens a long !rewards list so the site link always fits', () => {
    const many = Array.from({ length: 40 }, (_, i) => ({
      ...HYDRATE,
      id: `r${i}`,
      command: `reward${i}`,
      aliases: [],
      allowWeb: true,
    }));
    const { state } = setup(many, { rewards: { viewerSite: true, rewards: many } });
    const reply = rewardsReply(state.config, (path) => `https://thesleepyfroggo.com${path}`);
    expect(reply.length).toBeLessThanOrEqual(480);
    expect(reply).toMatch(/ and \d+ more(\. Mods free)?\. Or redeem at https:\/\/thesleepyfroggo\.com\/c\/chan$/);
    // Without a link the list keeps its full usual length, as before the site.
    const closed = setup(many, { rewards: { viewerSite: false, rewards: many } });
    expect(rewardsReply(closed.state.config, (path) => `https://thesleepyfroggo.com${path}`)).toBe(
      rewardsListMessage(many, 'Ribbits', undefined, closed.state.config.rewards.pricing),
    );
  });
});
