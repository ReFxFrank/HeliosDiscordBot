import { describe, expect, it, vi } from 'vitest';

// The real client is never used: every call below gets a fake one.
vi.mock('./index', () => ({ prisma: {} }));

const {
  claimTtsWebAnnouncement,
  claimTtsWebRequest,
  markTtsWebAnnounced,
  markTtsWebQueued,
  renewTtsWebRequest,
  TTS_WEB_ANNOUNCE_LEASE_MS,
  unannouncedTtsWebRequests,
  pruneTtsWebRequests,
  refundTtsWebRequest,
  ttsWebUsage,
  viewerTtsRequests,
  waitingTtsWebRequests,
} = await import('./twitchTtsWeb');

const NOW = new Date('2026-12-16T20:00:00Z');
const LEASE_FREE = { OR: [{ leaseUntil: null }, { leaseUntil: { lt: NOW } }] };

describe('ttsWebUsage', () => {
  it('counts the queue and unchecked web requests, and takes the newest of either for the cooldown', async () => {
    const count = vi.fn(async (args: { where: Record<string, unknown> }) => (args.where.userId ? 1 : 4));
    const webCount = vi.fn(async (args: { where: Record<string, unknown> }) => (args.where.userId ? 0 : 2));
    const db = {
      twitchTtsMessage: { count, findFirst: async () => ({ createdAt: new Date(NOW.getTime() - 90_000) }) },
      twitchTtsWebRequest: { count: webCount, findFirst: async () => ({ createdAt: new Date(NOW.getTime() - 30_000) }) },
    } as never;
    expect(await ttsWebUsage(db, 'g1', '42')).toEqual({
      active: 6,
      mine: 1,
      lastAt: new Date(NOW.getTime() - 30_000),
    });
    expect(count).toHaveBeenCalledWith({ where: { guildId: 'g1', status: { in: ['pending', 'queued', 'playing'] } } });
    expect(webCount).toHaveBeenCalledWith({ where: { guildId: 'g1', userId: '42', status: 'CHECKING' } });
  });

  it('has no cooldown for a viewer who never sent one (refunded requests don’t count)', async () => {
    const findFirst = vi.fn(async () => null);
    const db = {
      twitchTtsMessage: { count: async () => 0, findFirst },
      twitchTtsWebRequest: { count: async () => 0, findFirst },
    } as never;
    expect((await ttsWebUsage(db, 'g1', '42')).lastAt).toBeNull();
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { guildId: 'g1', userId: '42', status: { not: 'REFUNDED' } } }),
    );
  });
});

describe('the viewer’s own list', () => {
  it('shows only their own rows, and only messages of theirs in this server', async () => {
    const findMany = vi.fn(async () => [
      { id: 'w1', text: 'hi', voice: 'polly-amy', cost: 2000, status: 'QUEUED', refundReason: null, refundDetail: null, createdAt: NOW, ttsMessageId: 'm1' },
      { id: 'w2', text: 'yo', voice: 'polly-amy', cost: 2000, status: 'CHECKING', refundReason: null, refundDetail: null, createdAt: NOW, ttsMessageId: null },
    ]);
    const messages = vi.fn(async () => [{ id: 'm1', status: 'played', playedAt: NOW, voice: 'en_US-joe-medium' }]);
    const db = { twitchTtsWebRequest: { findMany }, twitchTtsMessage: { findMany: messages } } as never;
    const rows = await viewerTtsRequests('g1', '42', 20, db);
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { guildId: 'g1', userId: '42' }, take: 20 }));
    expect(messages).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: { in: ['m1'] }, guildId: 'g1', userId: '42' } }),
    );
    // With the voice it was really read in (the built-in one, when Polly couldn't be used).
    expect(rows[0]).toMatchObject({ id: 'w1', message: { status: 'played', voice: 'en_US-joe-medium' } });
    expect(rows[0]).not.toHaveProperty('ttsMessageId');
    expect(rows[1]?.message).toBeNull();
  });
});

describe('the bot’s outbox', () => {
  it('reads unchecked requests with a free lease, oldest first', async () => {
    const findMany = vi.fn(async () => []);
    await waitingTtsWebRequests({ guildIds: ['g1'], now: NOW, take: 10 }, { twitchTtsWebRequest: { findMany } } as never);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { status: 'CHECKING', ...LEASE_FREE, guildId: { in: ['g1'] } },
        orderBy: { createdAt: 'asc' },
        take: 10,
      }),
    );
  });

  it('claims with a lease and counts the attempt, once', async () => {
    const updateMany = vi.fn(async () => ({ count: 1 }));
    const db = { twitchTtsWebRequest: { updateMany } } as never;
    expect(await claimTtsWebRequest('w1', NOW, 120_000, db)).toBe(true);
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 'w1', status: 'CHECKING', ...LEASE_FREE },
      data: { leaseUntil: new Date(NOW.getTime() + 120_000), attempts: { increment: 1 } },
    });
    updateMany.mockResolvedValueOnce({ count: 0 });
    expect(await claimTtsWebRequest('w1', NOW, 120_000, db)).toBe(false);
  });

  it('renews a lease only while the request is still unchecked', async () => {
    const updateMany = vi.fn(async () => ({ count: 1 }));
    const db = { twitchTtsWebRequest: { updateMany } } as never;
    expect(await renewTtsWebRequest('w1', NOW, 120_000, db)).toBe(true);
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 'w1', status: 'CHECKING' },
      data: { leaseUntil: new Date(NOW.getTime() + 120_000) },
    });
  });

  it('marks a request queued only while it’s still unchecked, held for its chat line', async () => {
    const updateMany = vi.fn(async () => ({ count: 1 }));
    const tx = { twitchTtsWebRequest: { updateMany } } as never;
    expect(await markTtsWebQueued(tx, 'w1', 'm1', NOW)).toBe(true);
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 'w1', status: 'CHECKING' },
      data: {
        status: 'QUEUED',
        ttsMessageId: 'm1',
        resolvedAt: NOW,
        leaseUntil: new Date(NOW.getTime() + TTS_WEB_ANNOUNCE_LEASE_MS),
      },
    });
    updateMany.mockResolvedValueOnce({ count: 0 });
    expect(await markTtsWebQueued(tx, 'w1', 'm1', NOW)).toBe(false);
  });

  it('refunds once, giving back what was charged in the same transaction', async () => {
    const updateMany = vi.fn(async () => ({ count: 1 }));
    const queryRaw = vi.fn(async (strings: TemplateStringsArray) =>
      strings.join('?').includes('FOR UPDATE') ? [{ points: 100 }] : [{ points: 2100 }],
    );
    const tx = {
      twitchTtsWebRequest: {
        updateMany,
        findUnique: async () => ({
          id: 'w1',
          guildId: 'g1',
          cost: 2000,
          userId: '42',
          login: 'frogfan',
          displayName: 'FrogFan',
          text: 'hi',
        }),
      },
      $queryRaw: queryRaw,
    };
    const db = { $transaction: async (fn: (t: typeof tx) => unknown) => fn(tx) } as never;
    const refunded = await refundTtsWebRequest(
      { id: 'w1', reason: 'refused', detail: 'Text to speech is off.', pointsMax: 1_000_000, now: NOW },
      db,
    );
    expect(refunded).toMatchObject({ id: 'w1', cost: 2000, refunded: 2000, balance: 2100 });
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 'w1', status: 'CHECKING' },
      data: {
        status: 'REFUNDED',
        refundReason: 'refused',
        refundDetail: 'Text to speech is off.',
        resolvedAt: NOW,
        leaseUntil: null,
      },
    });
    // Already queued or refunded: nothing given back.
    updateMany.mockResolvedValueOnce({ count: 0 });
    queryRaw.mockClear();
    expect(await refundTtsWebRequest({ id: 'w1', reason: 'blocked', pointsMax: 1_000_000 }, db)).toBeNull();
    expect(queryRaw).not.toHaveBeenCalled();
  });

  it('finds queued requests whose chat line didn’t go out, with their message’s status', async () => {
    const since = new Date(NOW.getTime() - 300_000);
    const findMany = vi.fn(async () => [
      { id: 'w1', guildId: 'g1', login: 'frogfan', displayName: 'FrogFan', ttsMessageId: 'm1' },
      { id: 'w2', guildId: 'g1', login: 'frogfan', displayName: 'FrogFan', ttsMessageId: 'gone' },
    ]);
    const messages = vi.fn(async () => [{ id: 'm1', status: 'pending' }]);
    const db = { twitchTtsWebRequest: { findMany }, twitchTtsMessage: { findMany: messages } } as never;
    const rows = await unannouncedTtsWebRequests({ guildIds: ['g1'], now: NOW, since, take: 10 }, db);
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          status: 'QUEUED',
          announcedAt: null,
          resolvedAt: { gte: since },
          ...LEASE_FREE,
          guildId: { in: ['g1'] },
        },
      }),
    );
    expect(rows.map((row) => row.messageStatus)).toEqual(['pending', null]);
    expect(rows[0]).not.toHaveProperty('ttsMessageId');
  });

  it('claims an announcement under a lease, and marks it sent once', async () => {
    const since = new Date(NOW.getTime() - 300_000);
    const updateMany = vi.fn(async () => ({ count: 1 }));
    const db = { twitchTtsWebRequest: { updateMany } } as never;
    expect(await claimTtsWebAnnouncement('w1', NOW, since, 15_000, db)).toBe(true);
    expect(updateMany).toHaveBeenLastCalledWith({
      where: { id: 'w1', status: 'QUEUED', announcedAt: null, resolvedAt: { gte: since }, ...LEASE_FREE },
      data: { leaseUntil: new Date(NOW.getTime() + 15_000) },
    });
    await markTtsWebAnnounced('w1', NOW, db);
    expect(updateMany).toHaveBeenLastCalledWith({
      where: { id: 'w1', status: 'QUEUED', announcedAt: null },
      data: { announcedAt: NOW, leaseUntil: null },
    });
  });

  it('prunes only finished requests', async () => {
    const deleteMany = vi.fn(async () => ({ count: 3 }));
    expect(await pruneTtsWebRequests(NOW, { twitchTtsWebRequest: { deleteMany } } as never)).toBe(3);
    expect(deleteMany).toHaveBeenCalledWith({
      where: { status: { in: ['QUEUED', 'REFUNDED'] }, createdAt: { lt: NOW } },
    });
  });
});
