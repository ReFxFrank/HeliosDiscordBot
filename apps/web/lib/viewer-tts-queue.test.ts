import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The queue page's server side: the access check asks the role helper
 * (fresh when asked), reads the broadcaster token's scopes, and the queue
 * lists only this server's waiting and approved messages.
 */

const GUILD = '1569957462147080303';

const db = vi.hoisted(() => ({
  account: null as { scopes: string[] } | null,
  findMany: vi.fn(),
  findFirst: vi.fn(),
  accountFind: vi.fn(),
  buffer: null as Buffer | null,
}));
vi.mock('@refx/database', () => ({
  TWITCH_BROADCASTER_ID_PREFIX: 'broadcaster:',
  prisma: {
    twitchAccount: { findFirst: db.accountFind },
    twitchTtsMessage: { findMany: db.findMany, findFirst: db.findFirst },
  },
}));
vi.mock('./redis', () => ({ getRedis: () => ({ getBuffer: async () => db.buffer }) }));
vi.mock('./viewer-roles', () => ({ viewerRewardRolesChecked: vi.fn() }));

const { loadTtsQueue, loadTtsQueueAccess, pendingTtsAudio, ttsModCheck } = await import('./viewer-tts-queue');

const NONE = { broadcaster: false, moderator: false, vip: false };
const NOW = Date.UTC(2026, 11, 16, 20, 0);

beforeEach(() => {
  vi.clearAllMocks();
  db.accountFind.mockImplementation(async () => db.account);
  db.account = { scopes: ['moderation:read', 'channel:read:vips'] };
  db.buffer = null;
});

describe('loadTtsQueueAccess', () => {
  it('asks nothing for a visitor who isn’t signed in', async () => {
    const roles = vi.fn();
    expect(await loadTtsQueueAccess(GUILD, 'thesleepyfroggo', null, { roles })).toEqual({ kind: 'signin' });
    expect(roles).not.toHaveBeenCalled();
  });

  it('asks the role helper, fresh for an action', async () => {
    const roles = vi.fn(async () => ({ ...NONE, moderator: true }));
    const access = await loadTtsQueueAccess(GUILD, 'thesleepyfroggo', { sub: '77' }, { roles, fresh: true });
    expect(access).toEqual({ kind: 'staff', role: 'moderator' });
    expect(roles).toHaveBeenCalledWith(GUILD, 'thesleepyfroggo', '77', { fresh: true });
  });

  it('lets the broadcaster in and keeps a non-mod out', async () => {
    const broadcaster = vi.fn(async () => ({ ...NONE, broadcaster: true }));
    expect((await loadTtsQueueAccess(GUILD, 'thesleepyfroggo', { sub: '1' }, { roles: broadcaster })).kind).toBe('staff');
    const viewer = vi.fn(async () => NONE);
    expect(await loadTtsQueueAccess(GUILD, 'thesleepyfroggo', { sub: '42' }, { roles: viewer })).toEqual({
      kind: 'denied',
    });
  });

  it('says mods can’t be checked when the token lacks the scope or is missing', async () => {
    const roles = vi.fn(async () => NONE);
    db.account = { scopes: ['channel:read:vips'] };
    expect(await loadTtsQueueAccess(GUILD, 'thesleepyfroggo', { sub: '42' }, { roles })).toEqual({
      kind: 'no-mod-check',
      check: 'reconnect',
    });
    db.account = null;
    expect(await loadTtsQueueAccess(GUILD, 'thesleepyfroggo', { sub: '42' }, { roles })).toEqual({
      kind: 'no-mod-check',
      check: 'missing',
    });
  });

  it('tells “Twitch didn’t answer” apart from “not a mod”, and lets neither in', async () => {
    const silent = vi.fn(async () => null);
    expect(await loadTtsQueueAccess(GUILD, 'thesleepyfroggo', { sub: '42' }, { roles: silent })).toEqual({
      kind: 'unchecked',
    });
    const throwing = vi.fn(async () => {
      throw new Error('boom');
    });
    expect(await loadTtsQueueAccess(GUILD, 'thesleepyfroggo', { sub: '42' }, { roles: throwing })).toEqual({
      kind: 'unchecked',
    });
  });

  it('reads only the broadcaster account bound to this server and channel', async () => {
    await ttsModCheck(GUILD, 'TheSleepyFroggo');
    expect(db.accountFind).toHaveBeenCalledWith({
      where: {
        id: { startsWith: 'broadcaster:' },
        guildId: GUILD,
        login: { equals: 'TheSleepyFroggo', mode: 'insensitive' },
      },
      select: { scopes: true },
    });
  });
});

describe('loadTtsQueue', () => {
  const message = (id: string, status: string, ageSeconds: number) => ({
    id,
    status,
    source: 'command',
    userName: 'FrogFan',
    userLogin: 'frogfan',
    text: `message ${id}`,
    voice: 'polly-brian',
    durationMs: 3000,
    createdAt: new Date(NOW - ageSeconds * 1000),
    cost: 2000,
    redemptionId: null,
    rewardId: null,
  });

  const byStatus = (rows: Record<string, ReturnType<typeof message>[]>) =>
    db.findMany.mockImplementation(async (args: { where: { status: string }; take: number }) =>
      (rows[args.where.status] ?? []).slice(0, args.take),
    );

  it('lists this server’s waiting messages oldest first, then what plays next', async () => {
    byStatus({
      pending: [message('p1', 'pending', 120), message('p2', 'pending', 10)],
      playing: [message('now', 'playing', 200)],
      queued: [message('q1', 'queued', 300)],
    });
    const queue = await loadTtsQueue(GUILD, 10, NOW);
    expect(queue.pending.map((item) => item.id)).toEqual(['p1', 'p2']);
    expect(queue.pending[0]?.expires).toBe('expires in 8m');
    expect(queue.pending[0]?.refund).toBe('points');
    // The one playing comes first; approved ones still show when they expire.
    expect(queue.upNext.map((item) => item.id)).toEqual(['now', 'q1']);
    expect(queue.upNext.map((item) => item.expires)).toEqual([null, 'expires in 5m']);
    for (const call of db.findMany.mock.calls) {
      expect(call[0].where.guildId).toBe(GUILD);
      expect(call[0].orderBy).toEqual({ createdAt: 'asc' });
    }
  });

  it('never drops what’s playing behind a long line of older approved messages', async () => {
    byStatus({
      playing: [message('now', 'playing', 5)],
      queued: Array.from({ length: 8 }, (_, i) => message(`q${i}`, 'queued', 300 - i)),
    });
    const queue = await loadTtsQueue(GUILD, 10, NOW);
    expect(queue.upNext[0]?.id).toBe('now');
    expect(queue.upNext).toHaveLength(6);
  });
});

describe('pendingTtsAudio', () => {
  it('only gives the clip of a message still waiting on this server', async () => {
    db.buffer = Buffer.from('wav');
    db.findFirst.mockResolvedValueOnce(null);
    expect(await pendingTtsAudio(GUILD, 'abc')).toBeNull();
    expect(db.findFirst).toHaveBeenCalledWith({ where: { id: 'abc', guildId: GUILD, status: 'pending' }, select: { id: true } });
    db.findFirst.mockResolvedValueOnce({ id: 'abc' });
    expect((await pendingTtsAudio(GUILD, 'abc'))?.toString()).toBe('wav');
    db.buffer = null;
    db.findFirst.mockResolvedValueOnce({ id: 'abc' });
    expect(await pendingTtsAudio(GUILD, 'abc')).toBeNull();
  });
});
