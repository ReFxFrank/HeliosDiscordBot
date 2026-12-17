import {
  BONK_OVERLAY_FRESH_MS,
  BONK_PUSH_LUA,
  bonkEventsKey,
  bonkOverlayKey,
  bonkSeqKey,
  twitchChatConfigSchema,
  type TwitchBonkThrow,
  type TwitchPermission,
} from '@refx/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChannelState, ChatEvent, Chatter, ChatRuntime } from './twitchChatRuntime';
import {
  bonkFollowedKey,
  bonkOnChannelEvent,
  bonkOnCheer,
  bonkOnNotification,
  handleBonkCommand,
} from './twitchBonk';

// In-memory Redis and balances standing in for the real ones.
const fake = vi.hoisted(() => {
  const store = new Map<string, string>();
  const pushed: { guildId: string; body: Record<string, unknown> }[] = [];
  const balances = new Map<string, number>();
  const hooks = { failPush: false, failGrant: false };
  return { store, pushed, balances, hooks };
});

vi.mock('../services/redis', () => ({
  redis: {
    get: vi.fn(async (key: string) => fake.store.get(key) ?? null),
    set: vi.fn(async (key: string, value: string, ...args: unknown[]) => {
      if (args.includes('NX') && fake.store.has(key)) return null;
      fake.store.set(key, value);
      return 'OK';
    }),
    eval: vi.fn(async (script: string, numKeys: number, ...args: (string | number)[]) => {
      if (fake.hooks.failPush) throw new Error('redis down');
      expect(script).toBe(BONK_PUSH_LUA);
      expect(numKeys).toBe(2);
      const [events, seq, body] = args as [string, string, string];
      const guildId = events.slice('twitchbonk:events:'.length);
      expect(events).toBe(bonkEventsKey(guildId));
      expect(seq).toBe(bonkSeqKey(guildId));
      fake.pushed.push({ guildId, body: JSON.parse(body) as Record<string, unknown> });
      return fake.pushed.length;
    }),
  },
}));
vi.mock('./twitchPointsData', () => ({
  spendPoints: vi.fn(async (_g: string, id: string, amount: number) => {
    const have = fake.balances.get(id) ?? 0;
    if (have < amount) return null;
    fake.balances.set(id, have - amount);
    return have - amount;
  }),
  grantPoints: vi.fn(async (_g: string, viewer: { id: string }, delta: number) => {
    if (fake.hooks.failGrant) throw new Error('connection reset');
    const now = (fake.balances.get(viewer.id) ?? 0) + delta;
    fake.balances.set(viewer.id, now);
    return now;
  }),
}));

const person = (id: string, level: TwitchPermission = 'everyone'): Chatter => ({
  id,
  login: id,
  name: id.toUpperCase(),
  level,
});
const MOD = person('mod', 'moderator');

/** A fresh overlay heartbeat with this VTube Studio state and calibration step. */
function overlay(vts = 'connected', at = Date.now(), step = 'idle') {
  fake.store.set(
    bonkOverlayKey('g1'),
    JSON.stringify({
      at,
      vts,
      model: { id: 'm1', name: 'Frog' },
      calibrated: true,
      calibration: { step, message: null },
    }),
  );
}

function setup(bonk: Record<string, unknown> = {}, points: Record<string, unknown> = {}) {
  const replies: string[] = [];
  const said: string[] = [];
  const state = {
    guildId: 'g1',
    broadcasterId: 'b1',
    login: 'chan',
    live: true,
    cooldowns: new Map(),
    config: twitchChatConfigSchema.parse({
      channel: 'chan',
      points: { enabled: true, name: 'Ribbits', ...points },
      bonk: { enabled: true, ...bonk },
    }),
  } as unknown as ChannelState;
  const warn = vi.fn();
  const rt = {
    ctx: { logger: { warn, error: vi.fn() } },
    say: vi.fn(async (_s: unknown, message: string) => void said.push(message)),
    respond: vi.fn(
      async (_s: unknown, c: Chatter, message: string) => void replies.push(`${c.id}: ${message}`),
    ),
  } as unknown as ChatRuntime;
  return { rt, state, replies, said, warn };
}

/** Let background pushes finish. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const thrown = () => fake.pushed.map((p) => p.body as unknown as TwitchBonkThrow & { at: number });

beforeEach(() => {
  fake.store.clear();
  fake.pushed.length = 0;
  fake.balances.clear();
  fake.hooks.failPush = false;
  fake.hooks.failGrant = false;
});
afterEach(() => vi.useRealTimers());

describe('!bonk', () => {
  it('charges the cost, pushes one item and says what is left', async () => {
    const { rt, state, replies } = setup();
    overlay();
    fake.balances.set('a', 250);
    await handleBonkCommand(rt, state, person('a'), 'bonk');
    expect(fake.balances.get('a')).toBe(150);
    expect(thrown()).toEqual([
      expect.objectContaining({
        type: 'bonk',
        kind: 'single',
        count: 1,
        source: 'command',
        by: 'A',
      }),
    ]);
    expect(typeof thrown()[0]?.at).toBe('number');
    expect(fake.pushed[0]?.guildId).toBe('g1');
    expect(replies).toEqual(['a: bonk incoming! That cost 100 Ribbits; you have 150 left.']);
  });

  it('confirms every throw (not rate-limited like errors), and stays quiet when turned off', async () => {
    const { rt, state, replies } = setup({ command: { cost: 10, userCooldown: 0 }, globalCooldown: 0 });
    overlay();
    fake.balances.set('a', 1234);
    await handleBonkCommand(rt, state, person('a'), 'bonk');
    await handleBonkCommand(rt, state, person('a'), 'bonk');
    expect(replies).toEqual([
      'a: bonk incoming! That cost 10 Ribbits; you have 1,224 left.',
      'a: bonk incoming! That cost 10 Ribbits; you have 1,214 left.',
    ]);

    const quiet = setup({ confirm: false });
    fake.balances.set('b', 500);
    await handleBonkCommand(quiet.rt, quiet.state, person('b'), 'bonk');
    expect(fake.balances.get('b')).toBe(400);
    expect(quiet.replies).toEqual([]);
  });

  it('confirms a free throw without a price', async () => {
    const { rt, state, replies } = setup(
      { command: { cost: 0 }, barrageCommand: { cost: 0 } },
      { enabled: false },
    );
    overlay();
    await handleBonkCommand(rt, state, person('a'), 'bonk');
    expect(replies).toEqual(['a: bonk incoming!']);
  });

  it('refuses without charging when the overlay is closed, stale or not in VTube Studio', async () => {
    const { rt, state, replies } = setup();
    fake.balances.set('a', 1000);
    await handleBonkCommand(rt, state, person('a'), 'bonk');
    expect(replies.at(-1)).toBe(
      'a: the bonk overlay isn’t open on stream right now. Nothing was thrown and nothing was charged.',
    );
    for (const [vts, at] of [
      // Still in Redis (30 s TTL), but too old: the overlay was closed or reloaded.
      ['connected', Date.now() - BONK_OVERLAY_FRESH_MS - 1_000],
      ['offline', Date.now()],
      ['authorizing', Date.now()],
      ['denied', Date.now()],
    ] as const) {
      overlay(vts, at);
      state.cooldowns.clear();
      await handleBonkCommand(rt, state, person('a'), 'bonk');
    }
    expect(replies).toHaveLength(5);
    expect(replies[1]).toContain('isn’t open on stream');
    expect(replies[2]).toContain('can’t reach VTube Studio');
    expect(replies[3]).toContain('click Allow in VTube Studio');
    expect(fake.balances.get('a')).toBe(1000);
    expect(fake.pushed).toEqual([]);
  });

  it('refuses !bonk and !barrage without charging while the overlay is calibrating', async () => {
    const { rt, state, replies } = setup();
    fake.balances.set('a', 5000);
    for (const step of ['step1', 'step2', 'saving']) {
      overlay('connected', Date.now(), step);
      for (const key of ['bonk', 'barrage'] as const) {
        state.cooldowns.clear();
        await handleBonkCommand(rt, state, person('a'), key);
        // The cooldowns are handed back, so the viewer can try again once it's done.
        expect(state.cooldowns.has(`bonk:${key}:a`)).toBe(false);
        expect(state.cooldowns.has('bonk:channel')).toBe(false);
      }
    }
    expect(replies).toHaveLength(6);
    for (const reply of replies) {
      expect(reply).toBe(
        'a: the streamer is calibrating the bonk overlay right now. Nothing was thrown and nothing was charged.',
      );
    }
    expect(fake.balances.get('a')).toBe(5000);
    expect(fake.pushed).toEqual([]);

    // Once calibration is over, the same viewer's bonk goes through.
    overlay('connected', Date.now(), 'done');
    state.cooldowns.clear();
    await handleBonkCommand(rt, state, person('a'), 'bonk');
    expect(fake.balances.get('a')).toBe(4900);
    expect(fake.pushed).toHaveLength(1);
  });

  it('refuses while offline when live only is on', async () => {
    const { rt, state, replies } = setup();
    overlay();
    fake.balances.set('a', 1000);
    state.live = false;
    await handleBonkCommand(rt, state, person('a'), 'bonk');
    expect(replies).toEqual(['a: bonks only work while the stream is live.']);
    expect(fake.pushed).toEqual([]);

    const offline = setup({ liveOnly: false });
    offline.state.live = false;
    await handleBonkCommand(offline.rt, offline.state, person('a'), 'bonk');
    expect(fake.pushed).toHaveLength(1);
  });

  it('says when the viewer is short, and charges nothing', async () => {
    const { rt, state, replies } = setup();
    overlay();
    fake.balances.set('a', 99);
    await handleBonkCommand(rt, state, person('a'), 'bonk');
    expect(replies).toEqual(['a: you need 100 Ribbits to bonk.']);
    expect(fake.balances.get('a')).toBe(99);
    expect(fake.pushed).toEqual([]);
    // A refusal doesn't start the cooldown.
    fake.balances.set('a', 100);
    await handleBonkCommand(rt, state, person('a'), 'bonk');
    expect(fake.pushed).toHaveLength(1);
  });

  it('refunds when the push fails', async () => {
    const { rt, state, replies, warn } = setup();
    overlay();
    fake.balances.set('a', 100);
    fake.hooks.failPush = true;
    await handleBonkCommand(rt, state, person('a'), 'bonk');
    expect(fake.balances.get('a')).toBe(100);
    expect(replies).toEqual(['a: the bonk didn’t go through. You got your 100 Ribbits back.']);
    expect(warn).toHaveBeenCalled();
    // And the cooldown was handed back.
    fake.hooks.failPush = false;
    await handleBonkCommand(rt, state, person('a'), 'bonk');
    expect(fake.pushed).toHaveLength(1);
  });

  it('never throws, even when the refund fails too', async () => {
    const { rt, state, replies } = setup();
    overlay();
    fake.balances.set('a', 100);
    fake.hooks.failPush = true;
    fake.hooks.failGrant = true;
    await expect(handleBonkCommand(rt, state, person('a'), 'bonk')).resolves.toBeUndefined();
    expect(replies).toEqual(['a: the bonk didn’t go through.']);
  });

  it('is free with a cost of 0, even with Points off', async () => {
    const { rt, state } = setup(
      { command: { cost: 0 }, barrageCommand: { cost: 0 } },
      { enabled: false },
    );
    overlay();
    await handleBonkCommand(rt, state, person('a'), 'bonk');
    expect(fake.pushed).toHaveLength(1);
  });

  it('keeps per-viewer and channel-wide cooldowns, which mods skip', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-29T20:00:00Z'));
    const { rt, state, replies } = setup({
      command: { cost: 0, userCooldown: 30 },
      globalCooldown: 3,
      confirm: false,
    });
    overlay();
    await handleBonkCommand(rt, state, person('a'), 'bonk');
    await handleBonkCommand(rt, state, person('a'), 'bonk');
    expect(replies).toEqual(['a: wait 30s before you bonk again.']);
    // Someone else waits out the channel-wide cooldown, silently.
    await handleBonkCommand(rt, state, person('b'), 'bonk');
    expect(replies).toHaveLength(1);
    expect(fake.pushed).toHaveLength(1);
    // Mods don't wait.
    await handleBonkCommand(rt, state, MOD, 'bonk');
    await handleBonkCommand(rt, state, MOD, 'bonk');
    expect(fake.pushed).toHaveLength(3);
    vi.advanceTimersByTime(3_000);
    overlay();
    await handleBonkCommand(rt, state, person('b'), 'bonk');
    expect(fake.pushed).toHaveLength(4);
    vi.advanceTimersByTime(27_000);
    overlay();
    await handleBonkCommand(rt, state, person('a'), 'bonk');
    expect(fake.pushed).toHaveLength(5);
  });

  it('rate-limits its error replies per viewer', async () => {
    const { rt, state, replies } = setup();
    for (let i = 0; i < 5; i++) await handleBonkCommand(rt, state, person('a'), 'bonk');
    expect(replies).toHaveLength(1);
  });

  it('does nothing while Bonk or the command is off', async () => {
    overlay();
    fake.balances.set('a', 1000);
    for (const bonk of [{ enabled: false }, { command: { enabled: false } }]) {
      const { rt, state, replies } = setup(bonk);
      await handleBonkCommand(rt, state, person('a'), 'bonk');
      expect(replies).toEqual([]);
    }
    expect(fake.pushed).toEqual([]);
    expect(fake.balances.get('a')).toBe(1000);
  });
  describe('mods free (Rewards page pricing)', () => {
    const owner = person('owner', 'broadcaster');
    const vip = person('vip', 'vip');
    const withMods = (modsFree: boolean, pointsOn = true) => {
      const s = setup({ command: { cost: 100, userCooldown: 0 }, globalCooldown: 0 });
      s.state.config.rewards.pricing.modsFree = modsFree;
      // The schema refuses a price with Points off, so switch them off afterwards (as a streamer could).
      s.state.config.points.enabled = pointsOn;
      overlay();
      return s;
    };

    it('throws free for a mod and the broadcaster: no spend, no Points needed, no price in the reply', async () => {
      const { rt, state, replies } = withMods(true, false);
      await handleBonkCommand(rt, state, MOD, 'bonk');
      await handleBonkCommand(rt, state, owner, 'bonk');
      expect(fake.pushed).toHaveLength(2);
      expect(fake.balances.size).toBe(0);
      expect(replies).toEqual(['mod: bonk incoming!', 'owner: bonk incoming!']);
    });

    it('makes !barrage free for a mod too', async () => {
      const { rt, state, replies } = withMods(true);
      state.config.bonk.barrageCommand.cost = 500;
      await handleBonkCommand(rt, state, MOD, 'barrage');
      expect(fake.pushed).toHaveLength(1);
      expect(replies[0]).not.toContain('cost');
    });

    it('charges a mod and the broadcaster in full with Mods free off', async () => {
      const { rt, state, replies } = withMods(false);
      fake.balances.set('mod', 150);
      await handleBonkCommand(rt, state, MOD, 'bonk');
      expect(fake.balances.get('mod')).toBe(50);
      expect(replies).toEqual(['mod: bonk incoming! That cost 100 Ribbits; you have 50 left.']);
      await handleBonkCommand(rt, state, owner, 'bonk');
      expect(replies[1]).toBe('owner: you need 100 Ribbits to bonk.');
    });

    it('charges VIPs and viewers the full price even with Mods free on', async () => {
      const { rt, state } = withMods(true);
      fake.balances.set('vip', 100);
      fake.balances.set('a', 100);
      await handleBonkCommand(rt, state, vip, 'bonk');
      await handleBonkCommand(rt, state, person('a'), 'bonk');
      expect(fake.balances.get('vip')).toBe(0);
      expect(fake.balances.get('a')).toBe(0);
    });

    it('has nothing to refund when a free throw fails to push', async () => {
      const { rt, state, replies } = withMods(true);
      fake.hooks.failPush = true;
      await handleBonkCommand(rt, state, MOD, 'bonk');
      expect(fake.balances.size).toBe(0);
      expect(replies).toEqual(['mod: the bonk didn’t go through.']);
    });

    it('refunds the full price to a paying mod when the push fails', async () => {
      const { rt, state, replies } = withMods(false);
      fake.balances.set('mod', 100);
      fake.hooks.failPush = true;
      await handleBonkCommand(rt, state, MOD, 'bonk');
      expect(fake.balances.get('mod')).toBe(100);
      expect(replies).toEqual(['mod: the bonk didn’t go through. You got your 100 Ribbits back.']);
    });
  });
});

describe('!barrage', () => {
  it('throws the barrage count for its own cost, with its own cooldown', async () => {
    const { rt, state, replies } = setup({
      barrageCommand: { cost: 500, count: 12, userCooldown: 120 },
      globalCooldown: 0,
    });
    overlay();
    fake.balances.set('a', 2000);
    await handleBonkCommand(rt, state, person('a'), 'barrage');
    expect(fake.balances.get('a')).toBe(1500);
    expect(thrown()[0]).toMatchObject({ kind: 'barrage', count: 12, source: 'barrage', by: 'A' });
    // !bonk has a separate cooldown.
    await handleBonkCommand(rt, state, person('a'), 'bonk');
    expect(fake.pushed).toHaveLength(2);
    await handleBonkCommand(rt, state, person('a'), 'barrage');
    expect(replies).toEqual([
      'a: barrage of 12 incoming! That cost 500 Ribbits; you have 1,500 left.',
      'a: bonk incoming! That cost 100 Ribbits; you have 1,400 left.',
      'a: wait 120s before you barrage again.',
    ]);
  });

  it('says what a barrage costs when short', async () => {
    const { rt, state, replies } = setup();
    overlay();
    await handleBonkCommand(rt, state, person('a'), 'barrage');
    expect(replies).toEqual(['a: you need 1,000 Ribbits to barrage.']);
  });
});

const cheer = (bits: number): ChatEvent => ({
  broadcaster_user_id: 'b1',
  broadcaster_user_login: 'chan',
  chatter_user_id: 'c1',
  chatter_user_login: 'cheerer',
  chatter_user_name: 'Cheerer',
  message_id: 'm1',
  message: { text: `Cheer${bits} hi` },
  cheer: { bits },
});

describe('Bonk channel events', () => {
  it('throws bit gems for cheers of at least the minimum, overlay or not', async () => {
    const { rt, state } = setup({ bits: { min: 100, perItem: 100, max: 30 } });
    bonkOnCheer(rt, state, cheer(50));
    bonkOnCheer(rt, state, cheer(1250));
    bonkOnCheer(rt, state, cheer(100));
    await settle();
    expect(thrown()).toEqual([
      expect.objectContaining({
        kind: 'barrage',
        count: 3,
        source: 'bits',
        by: 'Cheerer',
        gems: [1000, 100, 100],
      }),
      expect.objectContaining({ kind: 'single', count: 1, gems: [100] }),
    ]);
  });

  it('respects Bonk being off and live only', async () => {
    const off = setup({ enabled: false });
    bonkOnCheer(off.rt, off.state, cheer(500));
    const offline = setup();
    offline.state.live = false;
    bonkOnCheer(offline.rt, offline.state, cheer(500));
    bonkOnNotification(offline.rt, offline.state, {
      notice_type: 'sub',
      chatter_user_name: 'Subber',
    });
    await settle();
    expect(fake.pushed).toEqual([]);
  });

  it('throws for subs, resubs, single gifts and gift bombs', async () => {
    const { rt, state } = setup({
      subs: { kind: 'barrage', count: 5 },
      giftSubs: { max: 20 },
    });
    bonkOnNotification(rt, state, { notice_type: 'sub', chatter_user_name: 'Subber' });
    bonkOnNotification(rt, state, { notice_type: 'resub', chatter_user_name: 'Again' });
    bonkOnNotification(rt, state, {
      notice_type: 'sub_gift',
      chatter_user_name: 'Gifter',
      sub_gift: { community_gift_id: null },
    });
    // A gift bomb's own sub_gift notices are skipped…
    bonkOnNotification(rt, state, {
      notice_type: 'sub_gift',
      chatter_user_name: 'Bomber',
      sub_gift: { community_gift_id: 'cg1' },
    });
    // …and the bomb throws one per sub, up to the max.
    bonkOnNotification(rt, state, {
      notice_type: 'community_sub_gift',
      chatter_user_name: 'Bomber',
      chatter_is_anonymous: false,
      community_sub_gift: { total: 50 },
    });
    bonkOnNotification(rt, state, {
      notice_type: 'community_sub_gift',
      chatter_is_anonymous: true,
      chatter_user_name: 'ananonymousgifter',
      community_sub_gift: { total: 1 },
    });
    // Shared Chat partner notices throw nothing.
    bonkOnNotification(rt, state, { notice_type: 'shared_chat_sub', chatter_user_name: 'P' });
    await settle();
    expect(thrown().map(({ kind, count, source, by }) => ({ kind, count, source, by }))).toEqual([
      { kind: 'barrage', count: 5, source: 'sub', by: 'Subber' },
      { kind: 'barrage', count: 5, source: 'sub', by: 'Again' },
      { kind: 'single', count: 1, source: 'giftsub', by: 'Gifter' },
      { kind: 'barrage', count: 20, source: 'giftsub', by: 'Bomber' },
      { kind: 'single', count: 1, source: 'giftsub', by: 'Anonymous' },
    ]);
  });

  it('throws once per follower', async () => {
    const { rt, state } = setup({ follows: { enabled: true, kind: 'single' } });
    const follow = { user_id: 'f1', user_login: 'fan', user_name: 'Fan' };
    bonkOnChannelEvent(rt, state, 'channel.follow', follow);
    await settle();
    bonkOnChannelEvent(rt, state, 'channel.follow', follow);
    await settle();
    expect(thrown()).toEqual([
      expect.objectContaining({ kind: 'single', count: 1, source: 'follow', by: 'Fan' }),
    ]);
    expect(fake.store.get(bonkFollowedKey('g1', 'f1'))).toBe('1');
    // Off by default.
    const plain = setup();
    bonkOnChannelEvent(plain.rt, plain.state, 'channel.follow', { user_id: 'f2', user_name: 'B' });
    await settle();
    expect(fake.pushed).toHaveLength(1);
  });

  it('throws the raider’s emotes, one per viewer up to the max', async () => {
    const { rt, state } = setup({ raids: { minViewers: 5, max: 40 } });
    const raid = (viewers: number) => ({
      from_broadcaster_user_id: 'r1',
      from_broadcaster_user_login: 'raider',
      from_broadcaster_user_name: 'Raider',
      to_broadcaster_user_id: 'b1',
      viewers,
    });
    bonkOnChannelEvent(rt, state, 'channel.raid', raid(3));
    bonkOnChannelEvent(rt, state, 'channel.raid', raid(12));
    bonkOnChannelEvent(rt, state, 'channel.raid', raid(500));
    await settle();
    expect(thrown()).toEqual([
      expect.objectContaining({
        kind: 'barrage',
        count: 12,
        source: 'raid',
        by: 'Raider',
        raiderId: 'r1',
      }),
      expect.objectContaining({ kind: 'barrage', count: 40, raiderId: 'r1' }),
    ]);
  });

  it('throws for a matching channel point reward', async () => {
    const { rt, state } = setup({
      rewards: [
        { id: 'r-off', enabled: false, title: 'Squish', kind: 'single', count: 1 },
        { id: 'r-on', title: 'Bonk Me', kind: 'barrage', count: 8 },
      ],
    });
    const redeem = (title: string) => ({
      id: 'redemption',
      user_id: 'u1',
      user_login: 'viewer',
      user_name: 'Viewer',
      reward: { id: 'x', title },
    });
    bonkOnChannelEvent(
      rt,
      state,
      'channel.channel_points_custom_reward_redemption.add',
      redeem('  bonk ME '),
    );
    bonkOnChannelEvent(
      rt,
      state,
      'channel.channel_points_custom_reward_redemption.add',
      redeem('Hydrate'),
    );
    // A switched-off reward throws nothing.
    bonkOnChannelEvent(
      rt,
      state,
      'channel.channel_points_custom_reward_redemption.add',
      redeem('squish'),
    );
    await settle();
    expect(thrown()).toEqual([
      expect.objectContaining({ kind: 'barrage', count: 8, source: 'reward', by: 'Viewer' }),
    ]);
  });

  it('logs a failed push instead of throwing', async () => {
    const { rt, state, warn } = setup();
    fake.hooks.failPush = true;
    expect(() => bonkOnCheer(rt, state, cheer(100))).not.toThrow();
    await settle();
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ what: 'bits' }),
      'Twitch bonk trigger failed',
    );
  });

  it('ignores other channel events', async () => {
    const { rt, state } = setup();
    bonkOnChannelEvent(rt, state, 'stream.online', { broadcaster_user_id: 'b1' });
    await settle();
    expect(fake.pushed).toEqual([]);
  });
});
