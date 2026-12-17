import { describe, expect, it, vi } from 'vitest';

vi.mock('./redis', () => ({ getRedis: () => ({}) }));

const {
  VIEWER_REDEEM_LIMITS,
  deckPressAllowed,
  hashIp,
  takeViewerLimit,
  viewerActionAllowed,
  viewerLimitKey,
  viewerRedeemAllowed,
  viewerSignInAllowed,
} = await import('./viewer-rate-limit');

function counterStore() {
  const counts = new Map<string, number>();
  return {
    counts,
    incr: vi.fn(async (key: string) => {
      counts.set(key, (counts.get(key) ?? 0) + 1);
      return counts.get(key) as number;
    }),
    expire: vi.fn(async () => 1),
  };
}
const broken = { incr: async () => Promise.reject(new Error('down')), expire: async () => 1 };
const hanging = { incr: () => new Promise<number>(() => undefined), expire: async () => 1 };

const NOW = 1_700_000_000_000 - (1_700_000_000_000 % 3_600_000);

describe('takeViewerLimit', () => {
  it('counts every window and refuses when any is over', async () => {
    const store = counterStore();
    const windows = [
      { limit: 2, seconds: 60 },
      { limit: 3, seconds: 3600 },
    ];
    const take = (now: number) => takeViewerLimit(store, 's', 'id', windows, { failClosed: true, now });
    expect(await take(NOW)).toBe(true);
    expect(await take(NOW)).toBe(true);
    expect(await take(NOW)).toBe(false);
    // Next minute: the minute window is free, the hour one isn't.
    expect(await take(NOW + 60_000)).toBe(false);
    expect(await take(NOW + 3_600_000)).toBe(true);
    expect(store.expire).toHaveBeenCalledWith(viewerLimitKey('s', 'id', windows[0]!, NOW), 65);
  });

  it('fails closed or open as asked when Redis errors or hangs', async () => {
    const windows = [{ limit: 5, seconds: 60 }];
    expect(await takeViewerLimit(broken, 's', 'id', windows, { failClosed: true })).toBe(false);
    expect(await takeViewerLimit(broken, 's', 'id', windows, { failClosed: false })).toBe(true);
    expect(await takeViewerLimit(hanging, 's', 'id', windows, { failClosed: true })).toBe(false);
    expect(await takeViewerLimit(hanging, 's', 'id', windows, { failClosed: false })).toBe(true);
  });

  it('buckets keys by window', () => {
    const minute = { limit: 1, seconds: 60 };
    expect(viewerLimitKey('viewer-redeem', 'g:1', minute, NOW)).toBe(
      `ratelimit:viewer-redeem:g:1:60:${NOW / 60_000}`,
    );
  });
});

describe('viewer limits', () => {
  it('allows 6 redeems a minute per viewer, and refuses when Redis is down', async () => {
    const store = counterStore();
    expect(VIEWER_REDEEM_LIMITS).toEqual([
      { limit: 6, seconds: 60 },
      { limit: 30, seconds: 3600 },
    ]);
    const results = [];
    for (let i = 0; i < 7; i++) results.push(await viewerRedeemAllowed('g1', '42', '1.2.3.4', store));
    expect(results).toEqual([true, true, true, true, true, true, false]);
    // Another viewer on the same IP still has their own allowance.
    expect(await viewerRedeemAllowed('g1', '43', '1.2.3.4', store)).toBe(true);
    expect(await viewerRedeemAllowed('g1', '42', '1.2.3.4', broken)).toBe(false);
  });

  it('caps redeems per IP across viewers', async () => {
    const store = counterStore();
    const results = [];
    for (let i = 0; i < 21; i++) results.push(await viewerRedeemAllowed('g1', `v${i}`, '9.9.9.9', store));
    expect(results.filter(Boolean)).toHaveLength(20);
  });

  it('counts every redeem action call per IP, signed in or not, and fails closed', async () => {
    const store = counterStore();
    const results = [];
    for (let i = 0; i < 61; i++) results.push(await viewerActionAllowed('5.6.7.8', store));
    expect(results.filter(Boolean)).toHaveLength(60);
    expect(results.at(-1)).toBe(false);
    expect(await viewerActionAllowed('5.6.7.9', store)).toBe(true);
    expect(await viewerActionAllowed('5.6.7.8', broken)).toBe(false);
    expect([...store.counts.keys()].some((key) => key.includes('5.6.7.8'))).toBe(false);
  });

  it('allows 10 sign-ins a minute per IP, fails open, and never stores the IP', async () => {
    const store = counterStore();
    const results = [];
    for (let i = 0; i < 11; i++) results.push(await viewerSignInAllowed('login', '1.2.3.4', store));
    expect(results.filter(Boolean)).toHaveLength(10);
    // The callback counts on its own.
    expect(await viewerSignInAllowed('callback', '1.2.3.4', store)).toBe(true);
    expect(await viewerSignInAllowed('login', '1.2.3.4', broken)).toBe(true);
    expect([...store.counts.keys()].some((key) => key.includes('1.2.3.4'))).toBe(false);
    expect([...store.counts.keys()][0]).toContain(hashIp('1.2.3.4'));
  });

  it('keeps the streamer’s Frog Deck presses apart from the mods’, and fails closed', async () => {
    const store = counterStore();
    const mods = [];
    for (let i = 0; i < 11; i++) mods.push(await deckPressAllowed('g1', 'mod', store));
    expect(mods.filter(Boolean)).toHaveLength(10);
    // The mods used up their window; the dashboard still has all of its own.
    expect(await deckPressAllowed('g1', 'dashboard', store)).toBe(true);
    expect(await deckPressAllowed('g1', 'dashboard', broken)).toBe(false);
  });
});
