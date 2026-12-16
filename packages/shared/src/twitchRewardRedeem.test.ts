import { beforeEach, describe, expect, it } from 'vitest';
import {
  TWITCH_REWARD_INPUT_MAX,
  rewardInputTooLong,
  rewardOnWeb,
  twitchChatConfigSchema,
  twitchRewardRoles,
  viewerSiteOpen,
  webRewards,
  type TwitchPermission,
} from './config/twitchChat';
import {
  checkRewardRedeem,
  isRewardIdempotencyKey,
  redeemReward,
  type RewardRedeemRequest,
  type RewardRedeemStore,
  type RewardRedemptionInsert,
} from './twitchRewardRedeem';

/**
 * The shared redeem, chat and web, against an in-memory store that behaves
 * like the database one: a transaction rolls rows and balances back when it
 * throws, the per-reward lock is a real lock held until the transaction ends,
 * and the (guildId, idempotencyKey) unique index throws like Postgres does.
 */
interface Row extends RewardRedemptionInsert {
  id: string;
  status: 'PENDING' | 'DONE' | 'REFUNDED';
}

class DuplicateKeyError extends Error {
  code = 'P2002';
}

function makeStore() {
  const rows: Row[] = [];
  const balances = new Map<string, number>();
  const locks = new Map<string, Promise<void>>();
  let offlineSince: Date | null = null;
  const hooks = { failInsert: false };
  const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
  const byKey = (guildId: string, key: string) =>
    rows.find((row) => row.guildId === guildId && row.idempotencyKey === key) ?? null;
  const ref = (row: Row | null) =>
    row ? { id: row.id, rewardId: row.rewardId, userId: row.userId, status: row.status } : null;

  const store: RewardRedeemStore = {
    async transaction(fn) {
      // What this transaction did, undone if it throws (others may run meanwhile).
      const created: Row[] = [];
      const spent: [string, number][] = [];
      const release: (() => void)[] = [];
      try {
        return await fn({
          async lockReward(guildId, rewardId) {
            const key = `${guildId}:${rewardId}`;
            const held = locks.get(key) ?? Promise.resolve();
            let done!: () => void;
            const mine = new Promise<void>((resolve) => (done = resolve));
            locks.set(
              key,
              held.then(() => mine),
            );
            release.push(done);
            await held;
          },
          async findByKey(guildId, key) {
            await tick();
            return ref(byKey(guildId, key));
          },
          async rewardUsage(q) {
            await tick();
            const counted = rows.filter(
              (row) =>
                row.guildId === q.guildId && row.rewardId === q.rewardId && row.status !== 'REFUNDED',
            );
            const latest = (list: Row[]) =>
              list.reduce<Date | null>((at, row) => (!at || row.at > at ? row.at : at), null);
            const mine = counted.filter((row) => row.userId === q.userId);
            const inStream = (list: Row[]) =>
              list.filter((row) =>
                q.streamId
                  ? row.streamId === q.streamId
                  : row.streamId === null && (!offlineSince || row.at >= offlineSince),
              ).length;
            return {
              lastAt: latest(counted),
              userLastAt: latest(mine),
              streamCount: inStream(counted),
              userStreamCount: inStream(mine),
            };
          },
          async spendPoints(_guildId, userId, amount) {
            await tick();
            const have = balances.get(userId) ?? 0;
            if (have < amount) return null;
            balances.set(userId, have - amount);
            spent.push([userId, amount]);
            return have - amount;
          },
          async createRedemption(data) {
            await tick();
            if (hooks.failInsert) throw new Error('insert failed');
            if (data.idempotencyKey && byKey(data.guildId, data.idempotencyKey)) {
              throw new DuplicateKeyError('unique');
            }
            const row: Row = { ...data, id: `r${rows.length + 1}`, status: data.done ? 'DONE' : 'PENDING' };
            rows.push(row);
            created.push(row);
            return { id: row.id };
          },
        });
      } catch (err) {
        for (const row of created) rows.splice(rows.indexOf(row), 1);
        for (const [id, amount] of spent) balances.set(id, (balances.get(id) ?? 0) + amount);
        throw err;
      } finally {
        for (const done of release) done();
      }
    },
    async findByKey(guildId, key) {
      return ref(byKey(guildId, key));
    },
    isDuplicateKey: (err) => err instanceof DuplicateKeyError,
  };
  return {
    store,
    rows,
    balances,
    hooks,
    setOfflineSince: (at: Date | null) => (offlineSince = at),
  };
}

const HUG = {
  id: 'hug',
  title: 'Hug',
  command: 'hug',
  cost: 250,
  allowWeb: true,
};
const SHOUT = {
  id: 'shout',
  title: 'Shout',
  command: 'shout',
  cost: 100,
  input: 'required',
  allowWeb: true,
};

function config(overrides: Record<string, unknown> = {}, rewards: Record<string, unknown>[] = [HUG, SHOUT]) {
  return twitchChatConfigSchema.parse({
    channel: 'froggo',
    points: { enabled: true, name: 'Ribbits', ignored: ['nightbot'] },
    rewards: { viewerSite: true, rewards, ...overrides },
  });
}

const T0 = new Date('2026-12-16T20:00:00Z').getTime();
let keys = 0;
const freshKey = () => `key-${String(++keys).padStart(16, '0')}`;

function request(
  rewardId: string,
  over: Partial<RewardRedeemRequest> & { level?: TwitchPermission; userId?: string } = {},
): RewardRedeemRequest {
  const { level = 'everyone', userId = 'v1', ...rest } = over;
  const cfg = rest.config ?? config();
  const reward = cfg.rewards.rewards.find((entry) => entry.id === rewardId)!;
  return {
    guildId: 'g1',
    config: cfg,
    reward,
    viewer: { userId, login: userId, displayName: userId.toUpperCase() },
    roles: twitchRewardRoles(level),
    input: null,
    source: 'WEB',
    live: true,
    streamId: 's1',
    idempotencyKey: freshKey(),
    now: T0,
    ...rest,
  };
}

let db: ReturnType<typeof makeStore>;
beforeEach(() => {
  db = makeStore();
});

describe('redeemReward', () => {
  it('charges, records a web row waiting for the bot and returns the balance', async () => {
    db.balances.set('v1', 1000);
    const result = await redeemReward(db.store, request('hug'));
    expect(result).toEqual({
      ok: true,
      redemption: { id: 'r1', status: 'PENDING' },
      price: 250,
      balance: 750,
      input: null,
    });
    expect(db.rows[0]).toMatchObject({
      source: 'WEB',
      screened: false,
      cost: 250,
      streamId: 's1',
      at: new Date(T0),
    });
  });

  it('marks chat rows screened and keeps no key for them', async () => {
    db.balances.set('v1', 1000);
    await redeemReward(db.store, request('hug', { source: 'CHAT', idempotencyKey: 'ignored-key-000000' }));
    expect(db.rows[0]).toMatchObject({ source: 'CHAT', screened: true, idempotencyKey: null });
  });

  it('records a skip-the-queue reward as done', async () => {
    db.balances.set('v1', 1000);
    const result = await redeemReward(
      db.store,
      request('hug', { config: config({}, [{ ...HUG, skipQueue: true }]) }),
    );
    expect(result.ok && result.redemption.status).toBe('DONE');
  });

  it('charges the role price: VIP discount, mods free without spending', async () => {
    const cfg = config({ pricing: { vipDiscount: 20 } });
    db.balances.set('vip', 1000);
    const vip = await redeemReward(db.store, request('hug', { config: cfg, level: 'vip', userId: 'vip' }));
    expect(vip).toMatchObject({ ok: true, price: 200, balance: 800 });
    const mod = await redeemReward(
      db.store,
      request('hug', { config: cfg, level: 'moderator', userId: 'mod', now: T0 + 1 }),
    );
    expect(mod).toMatchObject({ ok: true, price: 0, balance: null });
    expect(db.rows.map((row) => row.cost)).toEqual([200, 0]);
  });

  it('refuses when short, and nothing is recorded', async () => {
    db.balances.set('v1', 100);
    expect(await redeemReward(db.store, request('hug'))).toEqual({ ok: false, reason: 'short' });
    expect(db.rows).toEqual([]);
    expect(db.balances.get('v1')).toBe(100);
  });

  it('rolls the charge back when the insert fails', async () => {
    db.balances.set('v1', 1000);
    db.hooks.failInsert = true;
    await expect(redeemReward(db.store, request('hug'))).rejects.toThrow('insert failed');
    expect(db.balances.get('v1')).toBe(1000);
    expect(db.rows).toEqual([]);
  });

  it('holds the channel cooldown to the millisecond, and says how long is left', async () => {
    const cfg = config({}, [{ ...HUG, cooldown: 60 }]);
    db.balances.set('v1', 5000);
    db.balances.set('v2', 5000);
    await redeemReward(db.store, request('hug', { config: cfg }));
    expect(
      await redeemReward(db.store, request('hug', { config: cfg, userId: 'v2', now: T0 + 59_999 })),
    ).toEqual({ ok: false, reason: 'cooldown', retryAfterMs: 1 });
    expect(
      await redeemReward(db.store, request('hug', { config: cfg, userId: 'v2', now: T0 + 60_000 })),
    ).toMatchObject({ ok: true });
  });

  it('holds the per-viewer cooldown, which mods skip', async () => {
    const cfg = config({}, [{ ...HUG, userCooldown: 600 }]);
    db.balances.set('v1', 5000);
    await redeemReward(db.store, request('hug', { config: cfg }));
    expect(await redeemReward(db.store, request('hug', { config: cfg, now: T0 + 1000 }))).toEqual({
      ok: false,
      reason: 'user_cooldown',
      retryAfterMs: 599_000,
    });
    await redeemReward(db.store, request('hug', { config: cfg, level: 'moderator', userId: 'm' }));
    expect(
      await redeemReward(db.store, request('hug', { config: cfg, level: 'moderator', userId: 'm', now: T0 + 1 })),
    ).toMatchObject({ ok: true });
  });

  it('caps per stream and per viewer per stream, and refunded rows don’t count', async () => {
    const cfg = config({}, [{ ...HUG, perStream: 2, perUserPerStream: 1 }]);
    for (const id of ['v1', 'v2', 'v3']) db.balances.set(id, 5000);
    await redeemReward(db.store, request('hug', { config: cfg }));
    expect(await redeemReward(db.store, request('hug', { config: cfg }))).toEqual({
      ok: false,
      reason: 'user_stream_limit',
    });
    await redeemReward(db.store, request('hug', { config: cfg, userId: 'v2' }));
    expect(await redeemReward(db.store, request('hug', { config: cfg, userId: 'v3' }))).toEqual({
      ok: false,
      reason: 'stream_limit',
    });
    db.rows[0]!.status = 'REFUNDED';
    expect(await redeemReward(db.store, request('hug', { config: cfg, userId: 'v3' }))).toMatchObject({
      ok: true,
    });
    // A new stream starts the counts again.
    expect(
      await redeemReward(db.store, request('hug', { config: cfg, streamId: 's2' })),
    ).toMatchObject({ ok: true });
  });

  it('won’t guess the stream for a limited reward while live', async () => {
    const cfg = config({}, [{ ...HUG, perStream: 5 }]);
    db.balances.set('v1', 5000);
    expect(await redeemReward(db.store, request('hug', { config: cfg, streamId: null }))).toEqual({
      ok: false,
      reason: 'no_stream',
    });
    expect(await redeemReward(db.store, request('hug', { streamId: null }))).toMatchObject({ ok: true });
  });

  it('lets exactly one of two redeems through when one balance covers one', async () => {
    db.balances.set('v1', 300);
    const [a, b] = await Promise.all([
      redeemReward(db.store, request('hug')),
      redeemReward(db.store, request('shout', { input: 'hi' })),
    ]);
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
    expect(db.rows).toHaveLength(1);
    expect(db.balances.get('v1')).toBe(a.ok ? 50 : 200);
  });

  it('lets exactly one of two through the last per-stream slot (chat and web at once)', async () => {
    const cfg = config({}, [{ ...HUG, perStream: 1 }]);
    db.balances.set('v1', 5000);
    db.balances.set('v2', 5000);
    const results = await Promise.all([
      redeemReward(db.store, request('hug', { config: cfg, source: 'CHAT' })),
      redeemReward(db.store, request('hug', { config: cfg, userId: 'v2' })),
    ]);
    expect(results.filter((result) => result.ok)).toHaveLength(1);
    expect(results.find((result) => !result.ok)).toEqual({ ok: false, reason: 'stream_limit' });
    expect(db.balances.get('v1')! + db.balances.get('v2')!).toBe(9750);
  });

  describe('idempotency', () => {
    it('answers a replayed key with the first redemption and charges once', async () => {
      db.balances.set('v1', 1000);
      const key = freshKey();
      const first = await redeemReward(db.store, request('hug', { idempotencyKey: key }));
      const again = await redeemReward(db.store, request('hug', { idempotencyKey: key, now: T0 + 5 }));
      expect(first).toMatchObject({ ok: true, redemption: { id: 'r1' } });
      expect(again).toEqual({ ok: false, reason: 'duplicate', redemption: { id: 'r1', status: 'PENDING' } });
      expect(db.balances.get('v1')).toBe(750);
    });

    it('charges once for a double click racing itself', async () => {
      db.balances.set('v1', 1000);
      const key = freshKey();
      const results = await Promise.all([
        redeemReward(db.store, request('hug', { idempotencyKey: key })),
        redeemReward(db.store, request('hug', { idempotencyKey: key })),
      ]);
      expect(results.map((result) => result.ok).sort()).toEqual([false, true]);
      expect(db.rows).toHaveLength(1);
      expect(db.balances.get('v1')).toBe(750);
    });

    it('refuses a key replayed for another reward, without showing that redemption', async () => {
      db.balances.set('v1', 1000);
      const key = freshKey();
      await redeemReward(db.store, request('hug', { idempotencyKey: key }));
      expect(
        await redeemReward(db.store, request('shout', { idempotencyKey: key, input: 'hi' })),
      ).toEqual({ ok: false, reason: 'duplicate' });
      // Another viewer's key: same.
      db.balances.set('v2', 1000);
      expect(
        await redeemReward(db.store, request('hug', { idempotencyKey: key, userId: 'v2', now: T0 + 1 })),
      ).toEqual({ ok: false, reason: 'duplicate' });
      expect(db.balances.get('v1')).toBe(750);
      expect(db.balances.get('v2')).toBe(1000);
    });

    it('falls back to the unique index when two rewards race one key', async () => {
      db.balances.set('v1', 1000);
      const key = freshKey();
      const results = await Promise.all([
        redeemReward(db.store, request('hug', { idempotencyKey: key })),
        redeemReward(db.store, request('shout', { idempotencyKey: key, input: 'hi' })),
      ]);
      expect(results.filter((result) => result.ok)).toHaveLength(1);
      expect(results.find((result) => !result.ok)).toMatchObject({ ok: false, reason: 'duplicate' });
      expect(db.rows).toHaveLength(1);
      // Only the redemption that was saved was paid for.
      expect(db.balances.get('v1')).toBe(1000 - db.rows[0]!.cost);
    });
  });
});

describe('checkRewardRedeem', () => {
  const reason = (req: RewardRedeemRequest) => {
    const checked = checkRewardRedeem(req);
    return checked.ok ? 'ok' : checked.reason;
  };

  it('refuses switched-off rewards and Rewards being off', () => {
    expect(reason(request('hug', { config: config({}, [{ ...HUG, enabled: false }]) }))).toBe('disabled');
    expect(reason(request('hug', { config: config({ enabled: false }) }))).toBe('disabled');
  });

  it('keeps the web to the site’s rewards', () => {
    expect(reason(request('hug', { config: config({ viewerSite: false }) }))).toBe('not_on_web');
    expect(reason(request('hug', { config: config({}, [{ ...HUG, allowWeb: false }, SHOUT]) }))).toBe(
      'not_on_web',
    );
    // Chat doesn't care about the site.
    expect(
      reason(request('hug', { source: 'CHAT', config: config({ viewerSite: false }, [{ ...HUG, allowWeb: false }]) })),
    ).toBe('ok');
  });

  it('refuses ignored logins and a missing key on the web only', () => {
    expect(reason(request('hug', { userId: 'NightBot' }))).toBe('ignored');
    expect(reason(request('hug', { userId: 'nightbot', source: 'CHAT' }))).toBe('ok');
    expect(reason(request('hug', { idempotencyKey: null }))).toBe('invalid_key');
    expect(reason(request('hug', { idempotencyKey: 'short' }))).toBe('invalid_key');
    expect(reason(request('hug', { idempotencyKey: '../../etc/passwd/xxxxxxxx' }))).toBe('invalid_key');
  });

  it('checks live and offline', () => {
    expect(reason(request('hug', { live: false }))).toBe('live_only');
    const nap = config({}, [{ ...HUG, whenLive: false, whenOffline: true }]);
    expect(reason(request('hug', { config: nap }))).toBe('offline_only');
    expect(reason(request('hug', { config: nap, live: false }))).toBe('ok');
  });

  it('checks the text: required, too long on the web, cut in chat, invisible characters gone', () => {
    expect(reason(request('shout', { input: '  ​ ' }))).toBe('input_required');
    const long = 'x'.repeat(TWITCH_REWARD_INPUT_MAX + 1);
    expect(reason(request('shout', { input: long }))).toBe('input_too_long');
    expect(reason(request('shout', { input: 'y'.repeat(10_000) }))).toBe('input_too_long');
    const chat = checkRewardRedeem(request('shout', { input: long, source: 'CHAT' }));
    expect(chat.ok && chat.plan.input?.length).toBe(TWITCH_REWARD_INPUT_MAX);
    const rtl = checkRewardRedeem(request('shout', { input: 'hi‮ there‍' }));
    expect(rtl.ok && rtl.plan.input).toBe('hi there');
    // A reward without text ignores what was typed.
    const none = checkRewardRedeem(request('hug', { input: 'whatever' }));
    expect(none.ok && none.plan.input).toBeNull();
  });

  it('runs the caller’s screen on the cleaned text, after the text checks', () => {
    const screen = (text: string) => text.includes('badword');
    expect(reason(request('shout', { input: 'a badword', screen }))).toBe('blocked');
    expect(reason(request('shout', { input: '', screen: () => true }))).toBe('input_required');
  });

  it('needs Points on only when something is charged', () => {
    const on = config();
    // Saved settings refuse paid rewards with Points off, but they can still
    // be switched off on the Points page afterwards.
    const off = { ...on, points: { ...on.points, enabled: false } };
    expect(reason(request('hug', { config: off, source: 'CHAT' }))).toBe('points_off');
    expect(reason(request('hug', { config: off, source: 'CHAT', level: 'moderator' }))).toBe('ok');
  });

  it('accepts random UUIDs as keys', () => {
    expect(isRewardIdempotencyKey('0b6b9a8e-3f5e-4a52-9a43-5a4d1a2b3c4d')).toBe(true);
    expect(isRewardIdempotencyKey(42)).toBe(false);
  });
});

describe('viewer site settings', () => {
  it('is open only with a channel, Points on, the site on and a reward allowed on it', () => {
    expect(viewerSiteOpen(config())).toBe(true);
    expect(viewerSiteOpen(config({ viewerSite: false }))).toBe(false);
    expect(viewerSiteOpen(config({}, [{ ...HUG, allowWeb: false }]))).toBe(false);
    expect(viewerSiteOpen(config({}, [{ ...HUG, enabled: false }]))).toBe(false);
    expect(viewerSiteOpen(config({ enabled: false }))).toBe(false);
    expect(viewerSiteOpen({ ...config(), channel: null })).toBe(false);
    const cfg = config();
    expect(viewerSiteOpen({ ...cfg, points: { ...cfg.points, enabled: false } })).toBe(false);
  });

  it('lists the rewards allowed on the web, in order', () => {
    const cfg = config({}, [SHOUT, { ...HUG, allowWeb: false }, { ...HUG, id: 'h2', command: 'h2' }]);
    expect(webRewards(cfg.rewards).map((reward) => reward.id)).toEqual(['shout', 'h2']);
    expect(rewardOnWeb(cfg.rewards, cfg.rewards.rewards[1]!)).toBe(false);
  });

  it('counts text length after tidying, like the cleaner', () => {
    expect(rewardInputTooLong(`${'a'.repeat(TWITCH_REWARD_INPUT_MAX)}   `)).toBe(false);
    expect(rewardInputTooLong(`a${' '.repeat(50)}${'b'.repeat(TWITCH_REWARD_INPUT_MAX - 2)}`)).toBe(false);
    expect(rewardInputTooLong('🐸'.repeat(TWITCH_REWARD_INPUT_MAX))).toBe(false);
    expect(rewardInputTooLong('🐸'.repeat(TWITCH_REWARD_INPUT_MAX + 1))).toBe(true);
  });
});
