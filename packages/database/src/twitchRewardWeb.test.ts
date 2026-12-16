import { describe, expect, it, vi } from 'vitest';

// The real client is never used: every call below gets a fake one.
vi.mock('./index', () => ({ prisma: {} }));

const {
  claimWebAnnouncement,
  claimWebRedemption,
  markRedemptionAnnounced,
  passWebRedemption,
  redemptionBeingChecked,
  refundWebRedemption,
  rewardSiteUsage,
  unannouncedWebRedemptions,
  unscreenedWebRedemptions,
  viewerRedemptionStatuses,
  viewerRedemptions,
  viewerStanding,
} = await import('./twitchRewardWeb');

const NOW = new Date('2026-12-16T20:00:00Z');
const LEASE_FREE = { OR: [{ leaseUntil: null }, { leaseUntil: { lt: NOW } }] };

describe('the catalogue counts', () => {
  it('counts every reward at once, live in this stream, refunded rows left out', async () => {
    const groupBy = vi.fn(async (args: { where: Record<string, unknown>; _max?: unknown }) => {
      if (args._max) return [{ rewardId: 'hug', _max: { createdAt: NOW } }];
      return [{ rewardId: 'hug', _count: { _all: args.where.userId ? 1 : 3 } }];
    });
    const db = { twitchRewardRedemption: { groupBy } } as never;
    const usage = await rewardSiteUsage(
      { guildId: 'g1', rewardIds: ['hug', 'wave'], userId: '42', live: true, streamId: 's1' },
      db,
    );
    expect(usage.get('hug')).toEqual({ lastAt: NOW, userLastAt: NOW, streamCount: 3, userStreamCount: 1 });
    expect(usage.get('wave')).toEqual({ lastAt: null, userLastAt: null, streamCount: 0, userStreamCount: 0 });
    expect(groupBy).toHaveBeenCalledTimes(4);
    expect(groupBy.mock.calls[1]?.[0].where).toEqual({
      guildId: 'g1',
      rewardId: { in: ['hug', 'wave'] },
      status: { in: ['PENDING', 'DONE'] },
      streamId: 's1',
    });
  });

  it('counts offline rows since the last stream ended, and skips viewer queries for anyone browsing', async () => {
    const ended = new Date('2026-12-16T18:00:00Z');
    const groupBy = vi.fn(async () => []);
    const findFirst = vi.fn(async () => ({ startedAt: new Date(0), endedAt: ended }));
    const db = { twitchRewardRedemption: { groupBy }, twitchStream: { findFirst } } as never;
    await rewardSiteUsage({ guildId: 'g1', rewardIds: ['hug'], userId: null, live: false, streamId: null }, db);
    expect(groupBy).toHaveBeenCalledTimes(2);
    expect((groupBy.mock.calls[1] as unknown as [{ where: unknown }])[0].where).toMatchObject({
      streamId: null,
      createdAt: { gte: ended },
    });
  });

  it('leaves per-stream counts at 0 while live with no stream id yet', async () => {
    const groupBy = vi.fn(async () => []);
    const db = { twitchRewardRedemption: { groupBy } } as never;
    await rewardSiteUsage({ guildId: 'g1', rewardIds: ['hug'], userId: '42', live: true, streamId: null }, db);
    // Only the two "last redemption" queries: no window to count in.
    expect(groupBy).toHaveBeenCalledTimes(2);
  });

  it('reads nothing for an empty catalogue', async () => {
    const groupBy = vi.fn();
    const usage = await rewardSiteUsage(
      { guildId: 'g1', rewardIds: [], userId: null, live: true, streamId: 's1' },
      { twitchRewardRedemption: { groupBy } } as never,
    );
    expect(usage.size).toBe(0);
    expect(groupBy).not.toHaveBeenCalled();
  });
});

describe('a viewer’s own page', () => {
  it('lists only their own redemptions, newest first', async () => {
    const findMany = vi.fn(async () => []);
    await viewerRedemptions('g1', '42', 50, { twitchRewardRedemption: { findMany } } as never);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { guildId: 'g1', userId: '42' }, orderBy: { createdAt: 'desc' }, take: 50 }),
    );
  });

  it('ranks by points, skipping ignored logins, and has no rank at 0', async () => {
    const count = vi.fn(async () => 4);
    const db = (row: unknown) =>
      ({ twitchViewer: { findUnique: async () => row, count } }) as never;
    expect(await viewerStanding('g1', '42', ['NightBot'], db({ points: 90, watchSeconds: 60, login: 'frogfan' }))).toEqual({
      points: 90,
      watchSeconds: 60,
      rank: 5,
    });
    expect(count).toHaveBeenCalledWith({
      where: { guildId: 'g1', points: { gt: 90 }, login: { notIn: ['nightbot'] } },
    });
    expect(await viewerStanding('g1', '42', [], db(null))).toEqual({ points: 0, watchSeconds: 0, rank: null });
    expect((await viewerStanding('g1', '42', ['frogfan'], db({ points: 9, watchSeconds: 0, login: 'FrogFan' }))).rank).toBeNull();
  });
});

describe('the bot’s outbox', () => {
  it('finds unscreened web rows whose lease is free, oldest first', async () => {
    const findMany = vi.fn(async () => []);
    await unscreenedWebRedemptions(
      { guildIds: ['g1'], now: NOW, take: 25, before: new Date(0) },
      { twitchRewardRedemption: { findMany } } as never,
    );
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          source: 'WEB',
          screenedAt: null,
          status: { in: ['PENDING', 'DONE'] },
          ...LEASE_FREE,
          guildId: { in: ['g1'] },
          createdAt: { lt: new Date(0) },
        },
        orderBy: { createdAt: 'asc' },
        take: 25,
      }),
    );
  });

  it('claims a row only while its lease is free, counting the attempt', async () => {
    const updateMany = vi.fn(async () => ({ count: 1 }));
    expect(await claimWebRedemption('r1', NOW, 60_000, { twitchRewardRedemption: { updateMany } } as never)).toBe(true);
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 'r1', source: 'WEB', screenedAt: null, status: { in: ['PENDING', 'DONE'] }, ...LEASE_FREE },
      data: { leaseUntil: new Date(NOW.getTime() + 60_000), attempts: { increment: 1 } },
    });
    updateMany.mockResolvedValueOnce({ count: 0 });
    expect(await claimWebRedemption('r1', NOW, 60_000, { twitchRewardRedemption: { updateMany } } as never)).toBe(false);
  });

  it('passes a row once, holding it while it is announced', async () => {
    const updateMany = vi.fn(async () => ({ count: 1 }));
    const db = { twitchRewardRedemption: { updateMany } } as never;
    expect(await passWebRedemption('r1', NOW, 15_000, db)).toBe(true);
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 'r1', source: 'WEB', screenedAt: null, status: { in: ['PENDING', 'DONE'] } },
      data: { screenedAt: NOW, leaseUntil: new Date(NOW.getTime() + 15_000) },
    });
    updateMany.mockResolvedValueOnce({ count: 0 });
    expect(await passWebRedemption('r1', NOW, 15_000, db)).toBe(false);
  });

  it('finds and claims screened rows whose announcement did not go out, within the window', async () => {
    const since = new Date(NOW.getTime() - 600_000);
    const where = {
      source: 'WEB',
      screenedAt: { gte: since },
      announcedAt: null,
      status: { in: ['PENDING', 'DONE'] },
      ...LEASE_FREE,
    };
    const findMany = vi.fn(async () => []);
    await unannouncedWebRedemptions({ guildIds: ['g1'], now: NOW, since, take: 25 }, {
      twitchRewardRedemption: { findMany },
    } as never);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { ...where, guildId: { in: ['g1'] } }, take: 25 }),
    );
    const updateMany = vi.fn(async () => ({ count: 1 }));
    const db = { twitchRewardRedemption: { updateMany } } as never;
    expect(await claimWebAnnouncement('r1', NOW, since, 15_000, db)).toBe(true);
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 'r1', ...where },
      data: { leaseUntil: new Date(NOW.getTime() + 15_000), attempts: { increment: 1 } },
    });
    await markRedemptionAnnounced('r1', NOW, db);
    expect(updateMany).toHaveBeenLastCalledWith({
      where: { id: 'r1' },
      data: { announcedAt: NOW, leaseUntil: null },
    });
  });

  it('refunds with a reason and gives the points back, only when it changed the row', async () => {
    const queryRaw = vi.fn(async () => [{ points: 100 }]);
    queryRaw.mockResolvedValueOnce([{ points: 100 }]).mockResolvedValueOnce([{ points: 350 }]);
    const tx = {
      twitchRewardRedemption: {
        updateMany: vi.fn(async () => ({ count: 1 })),
        findUnique: async () => ({
          id: 'r1',
          rewardTitle: 'Hug',
          cost: 250,
          userId: '42',
          login: 'frogfan',
          displayName: 'FrogFan',
          input: null,
        }),
      },
      $queryRaw: queryRaw,
    };
    const db = { $transaction: (fn: (t: typeof tx) => unknown) => fn(tx) } as never;
    const result = await refundWebRedemption({ guildId: 'g1', id: 'r1', reason: 'blocked', pointsMax: 1e9, now: NOW }, db);
    expect(result).toMatchObject({ balance: 350, refunded: 250 });
    expect(tx.twitchRewardRedemption.updateMany).toHaveBeenCalledWith({
      where: { id: 'r1', guildId: 'g1', source: 'WEB', screenedAt: null, status: { in: ['PENDING', 'DONE'] } },
      data: { status: 'REFUNDED', refundReason: 'blocked', resolvedAt: NOW, resolvedBy: 'bot', leaseUntil: null },
    });

    tx.twitchRewardRedemption.updateMany.mockResolvedValueOnce({ count: 0 });
    queryRaw.mockClear();
    expect(await refundWebRedemption({ guildId: 'g1', id: 'r1', reason: 'blocked', pointsMax: 1e9 }, db)).toBeNull();
    expect(queryRaw).not.toHaveBeenCalled();
  });
});

describe('polling and the dashboard queue', () => {
  it('reads only the ids and states of one viewer’s newest redemptions', async () => {
    const findMany = vi.fn(async () => []);
    await viewerRedemptionStatuses('g1', '42', 50, { twitchRewardRedemption: { findMany } } as never);
    expect(findMany).toHaveBeenCalledWith({
      where: { guildId: 'g1', userId: '42' },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: { id: true, status: true, source: true, screenedAt: true },
    });
  });

  it('knows a pending web redemption the bot hasn’t checked, in this server only', async () => {
    const findFirst = vi.fn(async () => ({ id: 'r1' }));
    const db = { twitchRewardRedemption: { findFirst } } as never;
    expect(await redemptionBeingChecked('g1', 'r1', db)).toBe(true);
    expect(findFirst).toHaveBeenCalledWith({
      where: { id: 'r1', guildId: 'g1', status: 'PENDING', source: 'WEB', screenedAt: null },
      select: { id: true },
    });
    findFirst.mockResolvedValueOnce(null as never);
    expect(await redemptionBeingChecked('g1', 'r1', db)).toBe(false);
  });
});
