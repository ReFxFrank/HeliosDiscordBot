import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The viewer site's polling endpoint, /api/viewer/rewards/<guildId>/state:
 * the same 404 gates as the pages, its own per-IP limit, never cached, the
 * viewer's own numbers only when signed in, and only what the asking page
 * needs read from the database.
 */

const GUILD = '1569957462147080303';
const BASE = 'https://thesleepyfroggo.com';
const LAST = new Date('2026-12-16T19:59:00Z');

const site = vi.hoisted(() => ({ config: {} as Record<string, unknown>, enabled: true }));
let cookieValue = '';
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => (cookieValue ? { value: cookieValue } : undefined) }),
}));
const db = vi.hoisted(() => ({
  openTwitchStream: vi.fn(async () => ({ live: true, streamId: 's1' })),
  balanceOf: vi.fn(async () => 1370),
  rewardSiteUsage: vi.fn(),
  viewerRedemptionStatuses: vi.fn(async () => [
    { id: 'r1', status: 'PENDING', source: 'WEB', screenedAt: null },
    { id: 'r2', status: 'DONE', source: 'CHAT', screenedAt: new Date() },
  ]),
  viewerSessionsSince: vi.fn(async () => null),
}));
vi.mock('@refx/database', () => ({
  ...db,
  prisma: {
    guild: { findUnique: async () => ({ id: GUILD, name: 'Froggo', icon: null }) },
    guildModuleConfig: {
      findUnique: async () => ({ config: site.config, enabled: site.enabled }),
    },
  },
  twitchChannelLogin: (value: string) => value,
  // This server holds the channel (another server naming it gets no site: viewer-site.test).
  twitchChannelOwner: async () => ({ guildId: GUILD }),
  TWITCH_BROADCASTER_ID_PREFIX: 'broadcaster:',
}));
const roles = vi.hoisted(() => vi.fn(async () => ({ broadcaster: false, moderator: false, vip: true })));
vi.mock('./viewer-roles', () => ({
  NO_ROLES: { broadcaster: false, moderator: false, vip: false },
  viewerRewardRoles: roles,
}));
const counts = new Map<string, number>();
vi.mock('./redis', () => ({
  getRedis: () => ({
    incr: async (key: string) => {
      counts.set(key, (counts.get(key) ?? 0) + 1);
      return counts.get(key) as number;
    },
    expire: async () => 1,
  }),
}));

const route = await import('../app/api/viewer/rewards/[guildId]/state/route');
const { signViewerSession } = await import('./viewer-session');
const { viewerStateKey, rewardStateEntries } = await import('./viewer-rewards');
const { twitchChatConfigSchema, webRewards } = await import('@refx/shared');

const OPEN = {
  channel: 'thesleepyfroggo',
  points: { enabled: true, name: 'Ribbits' },
  rewards: {
    viewerSite: true,
    pricing: { vipDiscount: 20 },
    rewards: [
      { id: 'hug', title: 'Hug', command: 'hug', cost: 250, cooldown: 300, perStream: 5, allowWeb: true },
      { id: 'hidden', title: 'Hidden', command: 'hidden', cost: 10 },
    ],
  },
};

const get = (guildId: string, query = '', ip = '1.2.3.4') =>
  route.GET(
    new Request(`${BASE}/api/viewer/rewards/${guildId}/state${query}`, {
      headers: { 'cf-connecting-ip': ip },
    }),
    { params: Promise.resolve({ guildId }) },
  );

beforeEach(() => {
  process.env.AUTH_SECRET = 'viewer-state-test-secret';
  site.config = OPEN;
  site.enabled = true;
  cookieValue = '';
  counts.clear();
  db.rewardSiteUsage.mockReset();
  db.rewardSiteUsage.mockImplementation(
    async () =>
      new Map([['hug', { lastAt: LAST, userLastAt: null, streamCount: 2, userStreamCount: 0 }]]),
  );
  db.viewerRedemptionStatuses.mockClear();
  db.balanceOf.mockClear();
  roles.mockClear();
});

const signIn = () => {
  cookieValue = signViewerSession({ id: '42', login: 'frogfan', name: 'FrogFan' }) ?? '';
};

describe('/api/viewer/rewards/<guildId>/state', () => {
  it('answers anyone browsing with the catalogue’s state, never cached, and no viewer numbers', async () => {
    const res = await get(GUILD);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('x-robots-tag')).toBe('noindex');
    const body = await res.json();
    expect(body).toMatchObject({ live: true, signedIn: false });
    expect(body).not.toHaveProperty('balance');
    expect(body).not.toHaveProperty('recent');
    // Only the rewards allowed on the web, at the base price.
    expect(body.rewards).toEqual([
      {
        id: 'hug',
        price: 250,
        cooldownEndsAt: LAST.getTime() + 300_000,
        userCooldownEndsAt: null,
        streamLeft: 3,
        userStreamLeft: null,
        available: expect.any(Boolean),
      },
    ]);
    expect(db.rewardSiteUsage).toHaveBeenCalledWith(
      expect.objectContaining({ guildId: GUILD, rewardIds: ['hug'], userId: null }),
    );
    expect(db.balanceOf).not.toHaveBeenCalled();
    expect(roles).not.toHaveBeenCalled();
  });

  it('adds the balance and this viewer’s price when signed in', async () => {
    signIn();
    const body = await (await get(GUILD, '?view=rewards')).json();
    expect(body).toMatchObject({ signedIn: true, balance: 1370, rewards: [{ id: 'hug', price: 200 }] });
    expect(roles).toHaveBeenCalledWith(GUILD, 'thesleepyfroggo', '42');
    expect(db.viewerRedemptionStatuses).not.toHaveBeenCalled();
  });

  it('gives the viewer’s page their balance and their own redemptions’ states, nothing else', async () => {
    signIn();
    const body = await (await get(GUILD, '?view=me')).json();
    expect(body).toMatchObject({
      signedIn: true,
      balance: 1370,
      recent: [
        { id: 'r1', status: 'CHECKING' },
        { id: 'r2', status: 'DONE' },
      ],
    });
    expect(body).not.toHaveProperty('rewards');
    expect(db.viewerRedemptionStatuses).toHaveBeenCalledWith(GUILD, '42', 50);
    expect(db.rewardSiteUsage).not.toHaveBeenCalled();
    expect(roles).not.toHaveBeenCalled();
  });

  it('reads no history signed out', async () => {
    const body = await (await get(GUILD, '?view=me')).json();
    expect(body).toMatchObject({ signedIn: false });
    expect(body).not.toHaveProperty('recent');
    expect(db.viewerRedemptionStatuses).not.toHaveBeenCalled();
  });

  it('matches the key the catalogue page renders for the same data', async () => {
    signIn();
    const body = await (await get(GUILD)).json();
    const config = twitchChatConfigSchema.parse(OPEN);
    const rendered = viewerStateKey(
      {
        now: 0,
        live: true,
        signedIn: true,
        balance: 1370,
        rewards: rewardStateEntries({
          rewards: webRewards(config.rewards),
          pricing: config.rewards.pricing,
          viewer: { balance: 1370, roles: { broadcaster: false, moderator: false, vip: true } },
          live: true,
          usage: new Map([['hug', { lastAt: LAST, userLastAt: null, streamCount: 2, userStreamCount: 0 }]]),
          now: Date.now(),
        }),
      },
      'rewards',
    );
    expect(viewerStateKey(body, 'rewards')).toBe(rendered);
  });

  it('gives the same plain 404 for a bad id, a server without the site, and the site off', async () => {
    expect((await get('evil.com')).status).toBe(404);
    expect((await get('123')).status).toBe(404);
    site.config = { ...OPEN, rewards: { ...OPEN.rewards, viewerSite: false } };
    expect((await get(GUILD)).status).toBe(404);
    // No reward allowed on the web: closed too.
    site.config = { ...OPEN, rewards: { ...OPEN.rewards, rewards: [OPEN.rewards.rewards[1]] } };
    expect((await get(GUILD)).status).toBe(404);
    site.config = OPEN;
    site.enabled = false;
    const res = await get(GUILD);
    expect(res.status).toBe(404);
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('limits polls per IP, above the pages’ limit', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 241; i++) statuses.push((await get(GUILD, '', '9.9.9.9')).status);
    expect(statuses.slice(0, 240).every((status) => status === 200)).toBe(true);
    expect(statuses[240]).toBe(429);
    expect((await get(GUILD, '', '5.6.7.8')).status).toBe(200);
  });

  it('answers 503 (and logs on the server) when the database fails', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    db.rewardSiteUsage.mockRejectedValueOnce(new Error('db down'));
    const res = await get(GUILD);
    expect(res.status).toBe(503);
    expect(await res.text()).not.toContain('db down');
    expect(errors).toHaveBeenCalledWith('Viewer rewards state failed', expect.objectContaining({ guildId: GUILD }));
    errors.mockRestore();
  });
});
