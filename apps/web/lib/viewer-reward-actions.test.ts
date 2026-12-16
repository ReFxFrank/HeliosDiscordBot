import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TWITCH_REWARD_NUDGE_CHANNEL, twitchChatConfigSchema } from '@refx/shared';

/**
 * The viewer site's redeem action: its gates in order, then the shared
 * redeemReward over an in-memory store, then the nudge to the bot.
 */

const GUILD = '1569957462147080303';
const KEY = '0f6b2a8e-5d7c-4b1e-9a3f-2c8d1e6b7a90';

const fake = vi.hoisted(() => ({
  site: null as unknown,
  viewer: null as unknown,
  allowed: true,
  actionAllowed: true,
  roles: { broadcaster: false, moderator: false, vip: false },
  stream: { live: true, streamId: 's1' as string | null },
  balances: new Map<string, number>(),
  rows: [] as { id: string; rewardId: string; userId: string; key: string | null; source: string; screened: boolean; cost: number }[],
  failInsert: false,
  published: [] as [string, string][],
}));

vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'cf-connecting-ip': '203.0.113.9' }),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('./redis', () => ({
  getRedis: () => ({
    publish: async (channel: string, message: string) => {
      fake.published.push([channel, message]);
      return 1;
    },
  }),
}));
const loadSite = vi.fn(async () => fake.site);
vi.mock('./viewer-site', () => ({
  loadViewerSite: loadSite,
  viewerSitePath: (channel: string, page?: string) => `/c/${channel}${page === 'me' ? '/me' : ''}`,
}));
const readViewer = vi.fn(async () => fake.viewer);
vi.mock('./viewer-session', () => ({ readViewer }));
const allowed = vi.fn(async () => fake.allowed);
const actionAllowed = vi.fn(async () => fake.actionAllowed);
vi.mock('./viewer-rate-limit', () => ({ viewerRedeemAllowed: allowed, viewerActionAllowed: actionAllowed }));
const roles = vi.fn(async () => fake.roles);
vi.mock('./viewer-roles', () => ({ viewerRewardRoles: roles }));
vi.mock('@refx/database', () => {
  const findByKey = async (_guildId: string, key: string) => {
    const row = fake.rows.find((r) => r.key === key);
    return row ? { id: row.id, rewardId: row.rewardId, userId: row.userId, status: 'PENDING' as const } : null;
  };
  const store = {
    transaction: async <T,>(fn: (tx: unknown) => Promise<T>) => {
      const balances = new Map(fake.balances);
      const rows = [...fake.rows];
      try {
        return await fn({
          lockReward: async () => undefined,
          findByKey,
          rewardUsage: async () => ({ lastAt: null, userLastAt: null, streamCount: 0, userStreamCount: 0 }),
          spendPoints: async (_g: string, userId: string, amount: number) => {
            const have = fake.balances.get(userId) ?? 0;
            if (have < amount) return null;
            fake.balances.set(userId, have - amount);
            return have - amount;
          },
          createRedemption: async (row: {
            rewardId: string;
            userId: string;
            idempotencyKey: string | null;
            source: string;
            screened: boolean;
            cost: number;
          }) => {
            if (fake.failInsert) throw new Error('insert failed');
            const id = `r${fake.rows.length + 1}`;
            fake.rows.push({
              id,
              rewardId: row.rewardId,
              userId: row.userId,
              key: row.idempotencyKey,
              source: row.source,
              screened: row.screened,
              cost: row.cost,
            });
            return { id };
          },
        });
      } catch (err) {
        fake.balances.clear();
        for (const [id, points] of balances) fake.balances.set(id, points);
        fake.rows.splice(0, fake.rows.length, ...rows);
        throw err;
      }
    },
    findByKey,
    isDuplicateKey: () => false,
  };
  return {
    rewardRedeemStore: () => store,
    openTwitchStream: async () => fake.stream,
  };
});

const { redeemRewardAction } = await import('./viewer-reward-actions');

const config = (rewards: Record<string, unknown>[] = [{}], extra: Record<string, unknown> = {}) =>
  twitchChatConfigSchema.parse({
    channel: 'thesleepyfroggo',
    points: { enabled: true, name: 'Ribbits', ignored: ['nightbot'] },
    rewards: {
      viewerSite: true,
      pricing: { vipDiscount: 20 },
      rewards: rewards.map((r) => ({
        id: 'hug',
        title: 'Hug',
        command: 'hug',
        cost: 250,
        allowWeb: true,
        input: 'optional',
        ...r,
      })),
    },
    ...extra,
  });

const viewer = (login = 'frogfan') => ({ v: 1, sub: '42', login, name: 'FrogFan', iat: 0, exp: 0 });

beforeEach(() => {
  fake.site = { guild: { id: GUILD, name: 'Froggo', icon: null }, config: config(), channel: 'thesleepyfroggo' };
  fake.viewer = viewer();
  fake.allowed = true;
  fake.actionAllowed = true;
  fake.roles = { broadcaster: false, moderator: false, vip: false };
  fake.stream = { live: true, streamId: 's1' };
  fake.balances = new Map([['42', 1000]]);
  fake.rows = [];
  fake.failInsert = false;
  fake.published = [];
  allowed.mockClear();
  actionAllowed.mockClear();
  loadSite.mockClear();
  readViewer.mockClear();
  roles.mockClear();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('redeemRewardAction', () => {
  it('charges, saves an unscreened web row with the key, and nudges the bot', async () => {
    const result = await redeemRewardAction(GUILD, 'hug', '  hi  pond ', KEY);
    expect(result).toEqual({
      ok: true,
      balance: 750,
      message:
        'You redeemed Hug for 250 Ribbits. It’s in the streamer’s queue. You have 750 Ribbits left. The bot checks it before it’s announced in chat. If it’s refused, you get your Ribbits back.',
    });
    expect(fake.rows).toEqual([
      { id: 'r1', rewardId: 'hug', userId: '42', key: KEY, source: 'WEB', screened: false, cost: 250 },
    ]);
    expect(fake.published).toEqual([
      [TWITCH_REWARD_NUDGE_CHANNEL, JSON.stringify({ guildId: GUILD, redemptionId: 'r1' })],
    ]);
    expect(allowed).toHaveBeenCalledWith(GUILD, '42', '203.0.113.9');
    expect(actionAllowed).toHaveBeenCalledWith('203.0.113.9');
    // Pricing never trusts a kept mod or VIP answer.
    expect(roles).toHaveBeenCalledWith(GUILD, 'thesleepyfroggo', '42', { fresh: true });
  });

  it('limits every call per IP, signed in or not, before reading anything', async () => {
    fake.actionAllowed = false;
    fake.viewer = null;
    expect(await redeemRewardAction(GUILD, 'hug', '', KEY)).toMatchObject({ ok: false, reason: 'rate_limited' });
    expect(loadSite).not.toHaveBeenCalled();
    expect(readViewer).not.toHaveBeenCalled();
  });

  it('charges the same click once, however often it arrives', async () => {
    await redeemRewardAction(GUILD, 'hug', '', KEY);
    const again = await redeemRewardAction(GUILD, 'hug', '', KEY);
    expect(again).toEqual({ ok: true, message: 'That redeem already went through.' });
    expect(fake.balances.get('42')).toBe(750);
    expect(fake.rows).toHaveLength(1);
  });

  it('prices by the roles Twitch reports', async () => {
    fake.roles = { broadcaster: false, moderator: false, vip: true };
    expect((await redeemRewardAction(GUILD, 'hug', '', KEY)).balance).toBe(800);
  });

  it('answers a closed site or an unknown reward the same way', async () => {
    fake.site = null;
    const closed = await redeemRewardAction(GUILD, 'hug', '', KEY);
    fake.site = { guild: { id: GUILD }, config: config(), channel: 'thesleepyfroggo' };
    const unknown = await redeemRewardAction(GUILD, 'nope', '', KEY);
    const badGuild = await redeemRewardAction('../etc', 'hug', '', KEY);
    expect(closed).toEqual(unknown);
    expect(badGuild).toEqual(unknown);
    expect(closed).toMatchObject({ ok: false, reason: 'unavailable' });
  });

  it('answers a hidden reward exactly like an unknown one, signed in or not, asking nothing', async () => {
    fake.site = {
      guild: { id: GUILD },
      config: config([
        {},
        { id: 'secret', title: 'Secret Surprise', command: 'secret', allowWeb: false },
        { id: 'off', title: 'Switched Off', command: 'off', enabled: false },
      ]),
      channel: 'thesleepyfroggo',
    };
    const unknown = await redeemRewardAction(GUILD, 'nope', '', KEY);
    expect(await redeemRewardAction(GUILD, 'secret', '', KEY)).toEqual(unknown);
    expect(await redeemRewardAction(GUILD, 'off', '', KEY)).toEqual(unknown);
    fake.viewer = null;
    expect(await redeemRewardAction(GUILD, 'secret', '', KEY)).toEqual(unknown);
    expect(JSON.stringify(unknown)).not.toContain('Secret');
    expect(readViewer).not.toHaveBeenCalled();
    expect(allowed).not.toHaveBeenCalled();
    expect(roles).not.toHaveBeenCalled();
    expect(fake.rows).toEqual([]);
  });

  it('needs a signed-in viewer, before any limit is counted', async () => {
    fake.viewer = null;
    expect(await redeemRewardAction(GUILD, 'hug', '', KEY)).toMatchObject({ ok: false, reason: 'signin' });
    expect(allowed).not.toHaveBeenCalled();
  });

  it('stops at the redeem limits (which fail closed) before touching points', async () => {
    fake.allowed = false;
    expect(await redeemRewardAction(GUILD, 'hug', '', KEY)).toMatchObject({ ok: false, reason: 'rate_limited' });
    expect(fake.balances.get('42')).toBe(1000);
  });

  it('refuses ignored logins, text that is too long, and a missing key', async () => {
    fake.viewer = viewer('nightbot');
    expect(await redeemRewardAction(GUILD, 'hug', '', KEY)).toMatchObject({ reason: 'ignored' });
    fake.viewer = viewer();
    expect(await redeemRewardAction(GUILD, 'hug', 'x'.repeat(10_000), KEY)).toMatchObject({
      reason: 'input_too_long',
    });
    expect(await redeemRewardAction(GUILD, 'hug', '', 'short')).toMatchObject({ reason: 'invalid_key' });
    expect(fake.rows).toEqual([]);
    expect(fake.published).toEqual([]);
  });

  it('says nothing was charged when the database fails', async () => {
    fake.failInsert = true;
    const result = await redeemRewardAction(GUILD, 'hug', '', KEY);
    expect(result).toMatchObject({ ok: false, reason: 'error' });
    expect(result.message).toContain('Nothing was charged');
    expect(fake.balances.get('42')).toBe(1000);
  });

  it('refuses a live-only reward while offline, and a short balance', async () => {
    fake.stream = { live: false, streamId: null };
    expect(await redeemRewardAction(GUILD, 'hug', '', KEY)).toMatchObject({ reason: 'live_only' });
    fake.stream = { live: true, streamId: 's1' };
    fake.balances.set('42', 10);
    expect(await redeemRewardAction(GUILD, 'hug', '', KEY)).toMatchObject({ reason: 'short' });
  });
});
