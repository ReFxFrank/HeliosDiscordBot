import { describe, expect, it, vi } from 'vitest';

// The real client is never used: every call below gets a fake one.
vi.mock('./index', () => ({ prisma: {} }));

const { createRedemption, pruneRewardRedemptions, resolveRedemption, rewardUsage } = await import(
  './twitchRewards'
);

const ROW = {
  id: 'cm0000000000000000000001',
  rewardTitle: 'Hydrate',
  cost: 250,
  userId: '42',
  login: 'viewer',
  displayName: 'Viewer',
  input: null,
};

/** A client whose redemption is PENDING until the first update takes it. */
function fakeClient(
  status: { value: string } = { value: 'PENDING' },
  points = { before: 1000, after: 1250 },
  row: typeof ROW = ROW,
) {
  const refunds: unknown[][] = [];
  const updateMany = vi.fn(async ({ where }: { where: { status: string } }) => {
    if (status.value !== where.status) return { count: 0 };
    status.value = 'TAKEN';
    return { count: 1 };
  });
  const tx = {
    twitchRewardRedemption: { updateMany, findUnique: vi.fn(async () => row) },
    $queryRaw: vi.fn(async (...args: unknown[]) => {
      // The locked read of the balance before, then the refund itself.
      if ((args[0] as string[]).join('?').includes('FOR UPDATE')) return [{ points: points.before }];
      refunds.push(args);
      return [{ points: points.after }];
    }),
  };
  const db = { $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)) };
  return { db: db as never, tx, refunds, updateMany };
}

const input = (status: 'DONE' | 'REFUNDED') => ({
  guildId: 'g1',
  id: ROW.id,
  status,
  by: 'dashboard:1',
  pointsMax: 2_000_000_000,
});

describe('resolveRedemption', () => {
  it('moves only a pending redemption, scoped to the server', async () => {
    const { db, updateMany, refunds } = fakeClient();
    const done = await resolveRedemption(input('DONE'), db);
    expect(done).toMatchObject({ id: ROW.id, balance: null, refunded: 0 });
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: ROW.id, guildId: 'g1', status: 'PENDING' },
      data: expect.objectContaining({ status: 'DONE', resolvedBy: 'dashboard:1' }),
    });
    // Marking done never gives points back.
    expect(refunds).toHaveLength(0);
  });

  it('only marks a checked redemption done when asked (chat, or web the bot screened)', async () => {
    const { db, updateMany } = fakeClient();
    await resolveRedemption({ ...input('DONE'), onlyScreened: true }, db);
    expect(updateMany).toHaveBeenCalledWith({
      where: {
        id: ROW.id,
        guildId: 'g1',
        status: 'PENDING',
        OR: [{ source: 'CHAT' }, { screenedAt: { not: null } }],
      },
      data: expect.objectContaining({ status: 'DONE' }),
    });
  });

  it('gives the points back once, however many times refund is clicked', async () => {
    const status = { value: 'PENDING' };
    const { db, refunds } = fakeClient(status);
    const [first, second] = await Promise.all([
      resolveRedemption(input('REFUNDED'), db),
      resolveRedemption(input('REFUNDED'), db),
    ]);
    expect([first?.balance, first?.refunded, second]).toEqual([1250, 250, null]);
    expect(refunds).toHaveLength(1);
    // The refund is the redemption's own cost, to the viewer who paid.
    expect(refunds[0]).toEqual(expect.arrayContaining(['g1', '42', 'viewer', 'Viewer', 250]));
  });

  it('reports what really went back when the points cap cuts the refund', async () => {
    const { db } = fakeClient({ value: 'PENDING' }, { before: 1_999_999_900, after: 2_000_000_000 });
    expect(await resolveRedemption(input('REFUNDED'), db)).toMatchObject({
      balance: 2_000_000_000,
      refunded: 100,
    });
  });

  it('refunds what the viewer was charged, not the reward’s base cost', async () => {
    // A VIP paid 200 for a 250 reward (20% off): 200 goes back.
    const vip = fakeClient({ value: 'PENDING' }, { before: 800, after: 1000 }, { ...ROW, cost: 200 });
    expect(await resolveRedemption(input('REFUNDED'), vip.db)).toMatchObject({
      balance: 1000,
      refunded: 200,
    });
    expect(vip.refunds[0]).toEqual(expect.arrayContaining(['g1', '42', 200]));
    // A mod redeemed it free: nothing to give back, and points aren't touched.
    const mod = fakeClient({ value: 'PENDING' }, undefined, { ...ROW, cost: 0 });
    expect(await resolveRedemption(input('REFUNDED'), mod.db)).toMatchObject({
      balance: null,
      refunded: 0,
    });
    expect(mod.tx.$queryRaw).not.toHaveBeenCalled();
  });

  it('doesn’t refund one that was already marked done', async () => {
    const { db, refunds } = fakeClient({ value: 'DONE' });
    expect(await resolveRedemption(input('REFUNDED'), db)).toBeNull();
    expect(refunds).toHaveLength(0);
  });
});

describe('redemption rows', () => {
  it('records a queue-skipping redemption as done, with a lower-case login', async () => {
    const create = vi.fn(async () => ({ id: 'x', createdAt: new Date() }));
    await createRedemption({ twitchRewardRedemption: { create } } as never, {
      guildId: 'g1',
      rewardId: 'hydrate',
      rewardTitle: 'Hydrate',
      command: 'hydrate',
      cost: 250,
      userId: '42',
      login: 'Viewer',
      displayName: 'Viewer',
      input: null,
      streamId: 's1',
      done: true,
    });
    expect(create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        login: 'viewer',
        status: 'DONE',
        resolvedBy: 'auto',
        resolvedAt: expect.any(Date),
      }),
      select: { id: true, createdAt: true },
    });
    expect(create.mock.calls[0]).not.toHaveProperty('0.data.done');
  });

  it('stamps it with the time the cooldowns were checked at', async () => {
    const create = vi.fn(async () => ({ id: 'x', createdAt: new Date() }));
    const at = new Date('2026-12-16T20:00:00Z');
    await createRedemption({ twitchRewardRedemption: { create } } as never, {
      guildId: 'g1',
      rewardId: 'hydrate',
      rewardTitle: 'Hydrate',
      command: 'hydrate',
      cost: 250,
      userId: '42',
      login: 'viewer',
      displayName: 'Viewer',
      input: null,
      streamId: null,
      done: true,
      at,
    });
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ createdAt: at, resolvedAt: at }),
      }),
    );
    expect(create.mock.calls[0]).not.toHaveProperty('0.data.at');
  });

  it('counts every offline redemption when no stream was ever recorded', async () => {
    const count = vi.fn(async () => 1);
    await rewardUsage(
      {
        twitchRewardRedemption: { findFirst: vi.fn(async () => null), count },
        twitchStream: { findFirst: vi.fn(async () => null) },
      } as never,
      { guildId: 'g1', rewardId: 'hydrate', userId: '42', streamId: null },
    );
    expect(count).toHaveBeenCalledWith({
      where: {
        guildId: 'g1',
        rewardId: 'hydrate',
        streamId: null,
        status: { in: ['PENDING', 'DONE'] },
      },
    });
  });

  it('counts only pending and done redemptions, in this stream or since the last one', async () => {
    const findFirst = vi.fn(async () => null);
    const count = vi.fn(async () => 3);
    const endedAt = new Date('2026-12-15T23:00:00Z');
    const streamFind = vi.fn(async () => ({ startedAt: new Date('2026-12-15T20:00:00Z'), endedAt }));
    const client = {
      twitchRewardRedemption: { findFirst, count },
      twitchStream: { findFirst: streamFind },
    } as never;
    const usage = await rewardUsage(client, {
      guildId: 'g1',
      rewardId: 'hydrate',
      userId: '42',
      streamId: null,
    });
    expect(usage).toEqual({ lastAt: null, userLastAt: null, streamCount: 3, userStreamCount: 3 });
    // Offline: the offline redemptions since the channel's last stream ended.
    expect(streamFind).toHaveBeenCalledWith(expect.objectContaining({ where: { guildId: 'g1' } }));
    expect(count).toHaveBeenCalledWith({
      where: {
        guildId: 'g1',
        rewardId: 'hydrate',
        streamId: null,
        createdAt: { gte: endedAt },
        userId: '42',
        status: { in: ['PENDING', 'DONE'] },
      },
    });
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { guildId: 'g1', rewardId: 'hydrate', status: { in: ['PENDING', 'DONE'] } },
      }),
    );
    count.mockClear();
    streamFind.mockClear();
    await rewardUsage(client, {
      guildId: 'g1',
      rewardId: 'hydrate',
      userId: '42',
      streamId: 's1',
    });
    expect(streamFind).not.toHaveBeenCalled();
    expect(count).toHaveBeenCalledWith({
      where: {
        guildId: 'g1',
        rewardId: 'hydrate',
        streamId: 's1',
        userId: '42',
        status: { in: ['PENDING', 'DONE'] },
      },
    });
  });

  it('prunes only resolved redemptions', async () => {
    const deleteMany = vi.fn(async () => ({ count: 2 }));
    const cutoff = new Date('2026-11-16T00:00:00Z');
    expect(
      await pruneRewardRedemptions(cutoff, { twitchRewardRedemption: { deleteMany } } as never),
    ).toBe(2);
    expect(deleteMany).toHaveBeenCalledWith({
      where: { status: { in: ['DONE', 'REFUNDED'] }, createdAt: { lt: cutoff } },
    });
  });
});
