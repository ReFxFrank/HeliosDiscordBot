import { describe, expect, it, vi } from 'vitest';

// The real client is never used: every call below gets a fake one.
vi.mock('./index', () => ({ prisma: {} }));

const {
  createRedemption,
  findRedemptionByKey,
  isUniqueViolation,
  openTwitchStream,
  resolveRedemption,
  rewardRedeemStore,
} = await import('./twitchRewards');
const { signOutAllViewers, viewerSessionsSince } = await import('./twitchViewerSessions');
const { grantPoints, spendPoints } = await import('./twitchPoints');

const ROW = {
  guildId: 'g1',
  rewardId: 'hug',
  rewardTitle: 'Hug',
  command: 'hug',
  cost: 250,
  userId: '42',
  login: 'Viewer',
  displayName: 'Viewer',
  input: null,
  streamId: null,
  done: false,
};

describe('web redemption rows', () => {
  it('keeps chat rows screened from the start, with no key', async () => {
    const create = vi.fn(async () => ({ id: 'x', createdAt: new Date() }));
    const at = new Date('2026-12-16T20:00:00Z');
    await createRedemption({ twitchRewardRedemption: { create } } as never, { ...ROW, at });
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          source: 'CHAT',
          idempotencyKey: null,
          screenedAt: at,
          status: 'PENDING',
        }),
      }),
    );
  });

  it('saves web rows unscreened with their key, for the bot to check', async () => {
    const create = vi.fn(async () => ({ id: 'x', createdAt: new Date() }));
    await createRedemption({ twitchRewardRedemption: { create } } as never, {
      ...ROW,
      source: 'WEB',
      idempotencyKey: 'k'.repeat(36),
    });
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          source: 'WEB',
          idempotencyKey: 'k'.repeat(36),
          screenedAt: null,
        }),
      }),
    );
    expect(create.mock.calls[0]).not.toHaveProperty('0.data.screened');
  });

  it('finds a redemption by its key within one server only', async () => {
    const findUnique = vi.fn(async () => null);
    await findRedemptionByKey({ twitchRewardRedemption: { findUnique } } as never, 'g1', 'key');
    expect(findUnique).toHaveBeenCalledWith({
      where: { guildId_idempotencyKey: { guildId: 'g1', idempotencyKey: 'key' } },
      select: { id: true, rewardId: true, userId: true, status: true },
    });
  });

  it('recognises a unique violation and nothing else', () => {
    expect(isUniqueViolation(Object.assign(new Error('x'), { code: 'P2002' }))).toBe(true);
    expect(isUniqueViolation(Object.assign(new Error('x'), { code: 'P2025' }))).toBe(false);
    expect(isUniqueViolation('P2002')).toBe(false);
    expect(isUniqueViolation(null)).toBe(false);
  });

  it('reads the open stream (live with Twitch’s id, or offline)', async () => {
    const findFirst = vi.fn(async () => ({ streamId: 's9' }));
    expect(await openTwitchStream('g1', { twitchStream: { findFirst } } as never)).toEqual({
      live: true,
      streamId: 's9',
    });
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { guildId: 'g1', endedAt: null } }),
    );
    const none = { twitchStream: { findFirst: async () => null } } as never;
    expect(await openTwitchStream('g1', none)).toEqual({ live: false, streamId: null });
  });

  it('records why a redemption was refunded (a mod, unless told otherwise)', async () => {
    const updateMany = vi.fn(async () => ({ count: 0 }));
    const db = {
      $transaction: async (fn: (tx: unknown) => unknown) => fn({ twitchRewardRedemption: { updateMany } }),
    } as never;
    const base = { guildId: 'g1', id: 'r1', by: 'dashboard:1', pointsMax: 100 };
    await resolveRedemption({ ...base, status: 'REFUNDED' }, db);
    await resolveRedemption({ ...base, status: 'REFUNDED', refundReason: 'blocked' }, db);
    await resolveRedemption({ ...base, status: 'DONE' }, db);
    const data = updateMany.mock.calls.map((call) => (call as unknown as [{ data: object }])[0].data);
    expect(data[0]).toMatchObject({ refundReason: 'mod' });
    expect(data[1]).toMatchObject({ refundReason: 'blocked' });
    expect(data[2]).not.toHaveProperty('refundReason');
  });
});

describe('rewardRedeemStore', () => {
  it('runs every step on the one transaction client', async () => {
    const tx = {
      $executeRaw: vi.fn(async () => 0),
      $queryRaw: vi.fn(async () => [{ points: 750 }]),
      twitchRewardRedemption: {
        findUnique: vi.fn(async () => null),
        findFirst: vi.fn(async () => null),
        count: vi.fn(async () => 0),
        create: vi.fn(async () => ({ id: 'r1', createdAt: new Date() })),
      },
      twitchStream: { findFirst: vi.fn(async () => null) },
    };
    const db = { $transaction: vi.fn(async (fn: (t: typeof tx) => unknown) => fn(tx)) };
    const store = rewardRedeemStore(db as never);
    const out = await store.transaction(async (t) => {
      await t.lockReward('g1', 'hug');
      await t.findByKey('g1', 'key');
      await t.rewardUsage({ guildId: 'g1', rewardId: 'hug', userId: '42', streamId: 's1' });
      const balance = await t.spendPoints('g1', '42', 250);
      await t.createRedemption({ ...ROW, at: new Date() });
      return balance;
    });
    expect(out).toBe(750);
    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.$executeRaw).toHaveBeenCalledTimes(1);
    expect(tx.twitchRewardRedemption.findUnique).toHaveBeenCalledTimes(1);
    expect(tx.twitchRewardRedemption.create).toHaveBeenCalledTimes(1);
    // The conditional spend: only when the balance covers it.
    const spendSql = (tx.$queryRaw.mock.calls[0] as unknown as [string[]])[0].join('?');
    expect(spendSql).toContain('"points" >= ?');
    expect(store.isDuplicateKey(Object.assign(new Error(), { code: 'P2002' }))).toBe(true);
  });
});

describe('points', () => {
  it('spends only what the balance covers, and caps grants at the maximum given', async () => {
    const queryRaw = vi.fn(async () => [] as { points: number }[]);
    expect(await spendPoints('g1', '42', 100, { $queryRaw: queryRaw } as never)).toBeNull();
    queryRaw.mockResolvedValueOnce([{ points: 5 }]);
    await grantPoints('g1', { id: '42', login: 'V', name: 'V' }, 10, 1234, { $queryRaw: queryRaw } as never);
    const values = (queryRaw.mock.calls[1] as unknown as unknown[]).slice(1);
    expect(values).toContain(1234);
    expect(values).toContain('v');
  });
});

describe('viewer session epoch', () => {
  it('is null until the first sign-out, then the time of the latest', async () => {
    const findUnique = vi.fn(async () => null as { since: Date } | null);
    const db = { twitchViewerSessionEpoch: { findUnique } } as never;
    expect(await viewerSessionsSince('g1', db)).toBeNull();
    findUnique.mockResolvedValueOnce({ since: new Date(5000) });
    expect(await viewerSessionsSince('g1', db)).toBe(5000);
  });

  it('moves the epoch to now for one server', async () => {
    const now = new Date('2026-12-16T20:00:00Z');
    const upsert = vi.fn(async () => ({ since: now }));
    const at = await signOutAllViewers('g1', 'dashboard:1', { twitchViewerSessionEpoch: { upsert } } as never, now);
    expect(at).toBe(now.getTime());
    expect(upsert).toHaveBeenCalledWith({
      where: { guildId: 'g1' },
      create: { guildId: 'g1', since: now, updatedBy: 'dashboard:1' },
      update: { since: now, updatedBy: 'dashboard:1' },
      select: { since: true },
    });
  });
});
