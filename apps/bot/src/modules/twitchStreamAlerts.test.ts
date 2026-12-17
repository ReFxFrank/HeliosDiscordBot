import {
  BONK_PUSH_LUA,
  raidPartyCooldownKey,
  raidPartyRunningKey,
  streamAlertCounterKey,
  streamAlertFiredKey,
  streamAlertFiredSetKey,
  streamAlertsEventsKey,
  streamAlertsOverlayKey,
  streamAlertTotalKey,
  streamGoalCounterKey,
  subCounterVariant,
  twitchChatConfigSchema,
  twitchGoalFiredKey,
  type StreamAlertEvent,
} from '@refx/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { compileBlockedTerms } from '../lib/twitchChat/filters';
import type { ChannelState, ChatEvent, ChatRuntime } from './twitchChatRuntime';
import {
  alertsOnChannelEvent,
  alertsOnCheer,
  alertsOnNotification,
  cheerMessage,
  goalDelta,
  seedTwitchGoals,
  streamAlertsTick,
  twitchGoalWasReset,
} from './twitchStreamAlerts';

// In-memory Redis standing in for the real one (set NX/EX, incr, eval).
const fake = vi.hoisted(() => {
  const store = new Map<string, string>();
  const ttl = new Map<string, number>();
  const pushed: Record<string, unknown>[] = [];
  const hooks = { failPush: false };
  return { store, ttl, pushed, hooks };
});

vi.mock('../services/redis', () => {
  const num = (key: string) => Number(fake.store.get(key) ?? 0);
  return {
    redis: {
      get: vi.fn(async (key: string) => fake.store.get(key) ?? null),
      set: vi.fn(async (key: string, value: string, ...args: unknown[]) => {
        if (args.includes('NX') && fake.store.has(key)) return null;
        fake.store.set(key, value);
        const ex = args.indexOf('EX');
        if (ex >= 0) fake.ttl.set(key, Number(args[ex + 1]));
        return 'OK';
      }),
      del: vi.fn(async (...keys: string[]) => {
        let gone = 0;
        for (const key of keys) if (fake.store.delete(key)) gone += 1;
        return gone;
      }),
      sadd: vi.fn(async (key: string, ...members: string[]) => {
        const set = new Set(JSON.parse(fake.store.get(key) ?? '[]') as string[]);
        for (const member of members) set.add(member);
        fake.store.set(key, JSON.stringify([...set]));
        return members.length;
      }),
      incr: vi.fn(async (key: string) => {
        fake.store.set(key, String(num(key) + 1));
        return num(key);
      }),
      incrby: vi.fn(async (key: string, by: number) => {
        fake.store.set(key, String(num(key) + by));
        return num(key);
      }),
      expire: vi.fn(async (key: string, seconds: number, mode?: string) => {
        if (mode === 'NX' && fake.ttl.has(key)) return 0;
        fake.ttl.set(key, seconds);
        return 1;
      }),
      eval: vi.fn(async (script: string, _numKeys: number, ...args: (string | number)[]) => {
        if (script === BONK_PUSH_LUA) {
          if (fake.hooks.failPush) throw new Error('redis down');
          const [events, , body] = args as [string, string, string];
          expect(events).toBe(streamAlertsEventsKey('g1'));
          fake.pushed.push(JSON.parse(body) as Record<string, unknown>);
          return fake.pushed.length;
        }
        // The add-if-cached script for Helix totals.
        const [key, delta] = args as [string, number];
        if (!fake.store.has(key)) return null;
        fake.store.set(key, String(num(key) + Number(delta)));
        return num(key);
      }),
    },
  };
});

const goal = (
  id: string,
  trigger: Record<string, unknown>,
  extra: Record<string, unknown> = {},
) => ({
  id,
  name: id,
  trigger: { type: 'goal', ...trigger },
  design: {},
  ...extra,
});
const onEvent = (id: string, event: string, min = 0, extra: Record<string, unknown> = {}) => ({
  id,
  name: id,
  trigger: { type: 'event', event, min },
  design: {},
  ...extra,
});

interface Setup {
  alerts?: unknown[];
  raidParty?: Record<string, unknown>;
  enabled?: boolean;
  live?: boolean;
  bitsUse?: boolean;
  blocked?: string[];
  avatar?: string;
  followers?: number | null;
  subs?: { total: number; points: number } | null;
}

function setup(options: Setup = {}) {
  const config = twitchChatConfigSchema.parse({
    channel: 'chan',
    blockedTerms: {
      terms: (options.blocked ?? []).map((phrase, i) => ({ id: `t${i}`, phrase })),
    },
    streamAlerts: {
      enabled: options.enabled ?? true,
      alerts: options.alerts ?? [],
      raidParty: options.raidParty ?? {},
    },
  });
  const live = options.live ?? true;
  const state = {
    guildId: 'g1',
    broadcasterId: 'b1',
    login: 'chan',
    live,
    liveStream: live ? { id: 's1', at: Date.now() } : null,
    stream: null,
    blocked: compileBlockedTerms(config.blockedTerms),
    config,
  } as unknown as ChannelState;
  const logger = { warn: vi.fn(), info: vi.fn(), error: vi.fn() };
  const usersById = vi.fn(async () => [
    { id: 'r1', login: 'raider', display_name: 'Raider', profile_image_url: options.avatar },
  ]);
  const subscriptionSummary = vi.fn(async () => options.subs ?? null);
  const rt = {
    ctx: { logger },
    stream: vi.fn(async () => null),
    helix: {
      usersById,
      followerCount: vi.fn(async () => options.followers ?? null),
    },
    broadcasterHelix: vi.fn(async () => ({ subscriptionSummary })),
    broadcasterEvents: vi.fn(
      () => new Set(options.bitsUse ? ['channel.bits.use'] : []) as ReadonlySet<string>,
    ),
  } as unknown as ChatRuntime;
  return { rt, state, logger, usersById };
}

/** Let background work finish. */
const settle = async () => {
  for (let i = 0; i < 3; i++) await new Promise((resolve) => setTimeout(resolve, 0));
};
const pushed = () => fake.pushed as unknown as StreamAlertEvent[];
const alertIds = () => pushed().map((e) => (e.type === 'alert' ? e.alertId : e.type));
const count = (key: string) => Number(fake.store.get(key) ?? 0);

const follow = (userId: string, name = userId) => ({
  user_id: userId,
  user_login: name.toLowerCase(),
  user_name: name,
  broadcaster_user_id: 'b1',
});
const cheer = (bits: number, text = `Cheer${bits} hi there`, id = `m${bits}`): ChatEvent => ({
  broadcaster_user_id: 'b1',
  broadcaster_user_login: 'chan',
  chatter_user_id: 'u1',
  chatter_user_login: 'viewer',
  chatter_user_name: 'Viewer',
  message_id: id,
  message: {
    text,
    fragments: [
      { type: 'cheermote', text: `Cheer${bits}` },
      { type: 'text', text: text.replace(/^Cheer\d+/, '') },
    ],
  },
  cheer: { bits },
});

beforeEach(() => {
  fake.store.clear();
  fake.ttl.clear();
  fake.pushed.length = 0;
  fake.hooks.failPush = false;
});

describe('follows', () => {
  it('count once per viewer, even after an unfollow and follow', async () => {
    const { rt, state } = setup({ alerts: [onEvent('f', 'follow')] });
    alertsOnChannelEvent(rt, state, 'channel.follow', follow('u1', 'Frog'));
    alertsOnChannelEvent(rt, state, 'channel.follow', follow('u1', 'Frog'));
    alertsOnChannelEvent(rt, state, 'channel.follow', follow('u2'));
    await settle();
    expect(count(streamAlertCounterKey('g1', 'followers', 'stream:s1'))).toBe(2);
    expect(alertIds()).toEqual(['f', 'f']);
    const first = pushed()[0];
    expect(first).toMatchObject({
      source: 'live',
      event: 'follow',
      priority: 0,
      vars: { name: 'Frog' },
    });
  });

  it('fire a goal first, then the follow alert that caused it', async () => {
    const { rt, state } = setup({
      alerts: [goal('g2', { metric: 'followers', target: 2 }), onEvent('f', 'follow')],
    });
    alertsOnChannelEvent(rt, state, 'channel.follow', follow('u1'));
    await settle();
    alertsOnChannelEvent(rt, state, 'channel.follow', follow('u2', 'Tipper'));
    await settle();
    expect(alertIds()).toEqual(['f', 'g2', 'f']);
    expect(pushed()[1]).toMatchObject({
      trigger: 'goal',
      priority: 2,
      vars: { goal: 'g2', metric: 'followers', count: 2, target: 2, name: 'Tipper', amount: 1 },
    });
    // Once: never again in this stream.
    alertsOnChannelEvent(rt, state, 'channel.follow', follow('u3'));
    await settle();
    expect(alertIds()).toEqual(['f', 'g2', 'f', 'f']);
  });

  it('count nothing toward "this stream" while offline, but still toward "since" goals', async () => {
    const since = new Date(Date.now() - 60_000).toISOString();
    const { rt, state } = setup({
      live: false,
      alerts: [goal('since', { metric: 'followers', scope: 'since', since, target: 100 })],
    });
    alertsOnChannelEvent(rt, state, 'channel.follow', follow('u1'));
    await settle();
    const keys = [...fake.store.keys()].filter((key) => key.startsWith('twitchalerts:n:'));
    expect(keys).toEqual([streamAlertCounterKey('g1', 'followers', `since:${Date.parse(since)}`)]);
    expect(rt.stream).not.toHaveBeenCalled();
  });

  it('list a "Since" goal’s fired marks in its set, for Reset progress', async () => {
    const since = new Date(Date.now() - 60_000).toISOString();
    const { rt, state } = setup({
      alerts: [goal('since', { metric: 'followers', scope: 'since', since, target: 1 })],
    });
    alertsOnChannelEvent(rt, state, 'channel.follow', follow('u1'));
    await settle();
    const mark = streamAlertFiredKey('g1', 'since', `since:${Date.parse(since)}`, 1);
    expect(fake.store.has(mark)).toBe(true);
    expect(JSON.parse(fake.store.get(streamAlertFiredSetKey('g1', 'since')) ?? '[]')).toEqual([
      mark,
    ]);
  });
});

describe('subs', () => {
  const resub = (id: string) => ({
    notice_type: 'resub',
    message_id: id,
    chatter_user_name: 'Sub',
    resub: { cumulative_months: 7, streak_months: 3, sub_tier: '2000', is_prime: false },
  });

  it('leave resubs out of a goal that says so', async () => {
    const trigger = { metric: 'subs', target: 10, countResubs: false };
    const { rt, state } = setup({ alerts: [goal('noresubs', trigger), onEvent('r', 'resub', 6)] });
    alertsOnNotification(rt, state, resub('n1'));
    await settle();
    const variant = subCounterVariant({ countResubs: false, giftsCount: true, subUnit: 'count' });
    expect(count(streamAlertCounterKey('g1', 'subs', `stream:s1${variant}`))).toBe(0);
    // The usual counter (resubs counted) still counts it.
    expect(count(streamAlertCounterKey('g1', 'subs', 'stream:s1'))).toBe(1);
    expect(pushed()[0]).toMatchObject({
      alertId: 'r',
      vars: { name: 'Sub', tier: 'Tier 2', months: 7, streak: 3 },
    });
  });

  it('keep every sub counting option current while live, so a goal made mid-stream is right away', async () => {
    const { rt, state } = setup();
    for (let i = 0; i < 30; i++) {
      alertsOnNotification(rt, state, {
        notice_type: 'sub',
        message_id: `s${i}`,
        chatter_user_name: 'Sub',
        sub: { sub_tier: '1000' },
      });
    }
    alertsOnNotification(rt, state, resub('r1'));
    await settle();
    // Made now: "This stream: 50 sub points, resubs left out".
    const trigger = {
      metric: 'subs' as const,
      countResubs: false,
      giftsCount: true,
      subUnit: 'points' as const,
    };
    expect(count(streamGoalCounterKey('g1', trigger, 'stream:s1'))).toBe(30);
    expect(count(streamAlertCounterKey('g1', 'subs', 'stream:s1'))).toBe(31);
    const withResubs = { ...trigger, countResubs: true };
    // Tier 2 resub: 2 points.
    expect(count(streamGoalCounterKey('g1', withResubs, 'stream:s1'))).toBe(32);
  });

  it('dedupe a redelivered notice', async () => {
    const { rt, state } = setup();
    alertsOnNotification(rt, state, resub('n1'));
    alertsOnNotification(rt, state, resub('n1'));
    await settle();
    expect(count(streamAlertCounterKey('g1', 'subs', 'stream:s1'))).toBe(1);
  });

  it('count a gift bomb once, by its size, and play one goal alert for the highest milestone', async () => {
    const { rt, state } = setup({
      alerts: [
        goal('every10', { metric: 'subs', mode: 'every', target: 10 }),
        goal('points', { metric: 'subs', target: 100, subUnit: 'points' }),
        onEvent('bomb', 'giftbomb', 5),
        onEvent('gift', 'giftsub'),
      ],
    });
    alertsOnNotification(rt, state, {
      notice_type: 'community_sub_gift',
      message_id: 'bomb',
      chatter_user_name: 'Santa',
      community_sub_gift: { total: 50, sub_tier: '3000' },
    });
    for (let i = 0; i < 50; i++) {
      alertsOnNotification(rt, state, {
        notice_type: 'sub_gift',
        message_id: `gift${i}`,
        chatter_user_name: 'Santa',
        sub_gift: { recipient_user_name: `r${i}`, sub_tier: '3000', community_gift_id: 'c1' },
      });
    }
    await settle();
    expect(count(streamAlertCounterKey('g1', 'subs', 'stream:s1'))).toBe(50);
    expect(alertIds()).toEqual(['every10', 'points', 'bomb']);
    expect(pushed()[0]).toMatchObject({ vars: { count: 50, target: 50, next: 60, name: 'Santa' } });
    // Tier 3 is 6 points each.
    expect(pushed()[1]).toMatchObject({ vars: { count: 300, target: 100 } });
    for (const milestone of [10, 20, 30, 40, 50]) {
      expect(fake.store.has(streamAlertFiredKey('g1', 'every10', 'stream:s1', milestone))).toBe(
        true,
      );
    }
    expect(pushed()[2]).toMatchObject({ vars: { name: 'Santa', amount: 50, tier: 'Tier 3' } });
  });

  it('ignore Shared Chat partner notices', async () => {
    const { rt, state } = setup({ alerts: [onEvent('s', 'sub')] });
    alertsOnNotification(rt, state, {
      notice_type: 'shared_chat_sub',
      message_id: 'x1',
      sub: { sub_tier: '1000' },
    });
    alertsOnNotification(rt, state, {
      notice_type: 'sub',
      message_id: 'x2',
      source_broadcaster_user_id: 'partner',
      sub: { sub_tier: '1000' },
    });
    await settle();
    expect(fake.store.size).toBe(0);
    expect(pushed()).toEqual([]);
  });

  it('keep a total sub goal counted the way Twitch counts it (resubs add nothing)', () => {
    const hit = { metric: 'subs' as const, sub: { kind: 'resub' as const, count: 1, points: 1 } };
    expect(goalDelta(hit, null, true)).toBe(0);
    expect(goalDelta(hit, null, false)).toBe(1);
    expect(
      streamGoalCounterKey(
        'g1',
        { metric: 'subs', countResubs: true, giftsCount: true, subUnit: 'points' },
        'total',
      ),
    ).toBe(`${streamAlertTotalKey('g1', 'subs')}:points`);
  });
});

describe('bits', () => {
  const alerts = [goal('b100', { metric: 'bits', target: 100 }), onEvent('bits', 'bits', 1)];

  it('count chat cheers when Bits use isn’t subscribed, and show the words without cheermotes', async () => {
    const { rt, state } = setup({ alerts });
    alertsOnCheer(rt, state, cheer(100), { moderated: false });
    await settle();
    expect(count(streamAlertCounterKey('g1', 'bits', 'stream:s1'))).toBe(100);
    expect(alertIds()).toEqual(['b100', 'bits']);
    expect(pushed()[1]).toMatchObject({
      vars: { name: 'Viewer', amount: 100, message: 'hi there' },
    });
  });

  it('count from channel.bits.use instead when it’s subscribed (power-ups too)', async () => {
    const { rt, state } = setup({ alerts, bitsUse: true });
    alertsOnCheer(rt, state, cheer(60), { moderated: false });
    await settle();
    // The cheer alert still plays from chat, but nothing counted.
    expect(count(streamAlertCounterKey('g1', 'bits', 'stream:s1'))).toBe(0);
    expect(alertIds()).toEqual(['bits']);

    const use = (type: string, bits: number) => ({
      broadcaster_user_id: 'b1',
      user_id: 'u1',
      user_login: 'viewer',
      user_name: 'Viewer',
      bits,
      type,
      message: null,
    });
    alertsOnChannelEvent(rt, state, 'channel.bits.use', use('cheer', 60), 'mid1');
    alertsOnChannelEvent(rt, state, 'channel.bits.use', use('cheer', 60), 'mid1');
    await settle();
    expect(count(streamAlertCounterKey('g1', 'bits', 'stream:s1'))).toBe(60);
    expect(alertIds()).toEqual(['bits']);

    alertsOnChannelEvent(rt, state, 'channel.bits.use', use('power_up', 50), 'mid2');
    await settle();
    expect(count(streamAlertCounterKey('g1', 'bits', 'stream:s1'))).toBe(110);
    expect(alertIds()).toEqual(['bits', 'b100', 'bits']);
    // A power-up has no message.
    expect(pushed()[2]).toMatchObject({ type: 'alert', vars: { name: 'Viewer', amount: 50 } });
    expect(pushed()[2]).not.toHaveProperty('vars.message');
  });

  it('still count a cheer whose message was moderated, without showing the message', async () => {
    const { rt, state } = setup({ alerts });
    alertsOnCheer(rt, state, cheer(150, 'Cheer150 something rude'), { moderated: true });
    await settle();
    expect(count(streamAlertCounterKey('g1', 'bits', 'stream:s1'))).toBe(150);
    const bits = pushed().find((e) => e.type === 'alert' && e.alertId === 'bits');
    expect(bits?.type === 'alert' && bits.vars.message).toBeUndefined();
  });

  it('drops a message with a blocked term', () => {
    const { state } = setup({ blocked: ['badword'] });
    expect(cheerMessage(state, cheer(10, 'Cheer10 a badword here'))).toBe('');
    expect(cheerMessage(state, cheer(10, 'Cheer10 lovely stream'))).toBe('lovely stream');
  });

  it('picks the variant with the highest minimum reached', async () => {
    const { rt, state } = setup({
      alerts: [
        onEvent('small', 'bits', 1),
        onEvent('big', 'bits', 500),
        onEvent('mid', 'bits', 100),
      ],
    });
    alertsOnCheer(rt, state, cheer(250, 'Cheer250', 'a'), { moderated: false });
    alertsOnCheer(rt, state, cheer(500, 'Cheer500', 'b'), { moderated: false });
    alertsOnCheer(rt, state, cheer(5, 'Cheer5', 'c'), { moderated: false });
    await settle();
    expect(alertIds()).toEqual(['mid', 'big', 'small']);
  });
});

describe('totals (Helix)', () => {
  const totalGoal = goal('k', { metric: 'followers', scope: 'total', mode: 'every', target: 100 });

  it('seed silently the first time, then fire a crossing only the poll finds', async () => {
    const { rt, state } = setup({ alerts: [totalGoal], followers: 1234 });
    streamAlertsTick(rt, state);
    await settle();
    expect(fake.store.get(streamAlertTotalKey('g1', 'followers'))).toBe('1234');
    expect(pushed()).toEqual([]);

    // Events in between add to the cached total right away.
    alertsOnChannelEvent(rt, state, 'channel.follow', follow('u1'));
    await settle();
    expect(fake.store.get(streamAlertTotalKey('g1', 'followers'))).toBe('1235');

    // The next poll (once the pacing key is gone) finds followers the bot missed.
    fake.store.delete('twitchalerts:polled:g1:followers');
    (rt.helix.followerCount as ReturnType<typeof vi.fn>).mockResolvedValue(1302);
    streamAlertsTick(rt, state);
    await settle();
    expect(alertIds()).toEqual(['k']);
    expect(pushed()[0]).toMatchObject({ vars: { count: 1302, target: 1300 } });
  });

  it('is paced, and only runs while a switched-on total goal exists', async () => {
    const { rt, state } = setup({ alerts: [totalGoal], followers: 10 });
    streamAlertsTick(rt, state);
    streamAlertsTick(rt, state);
    await settle();
    expect(rt.helix.followerCount).toHaveBeenCalledTimes(1);

    const off = setup({ alerts: [{ ...totalGoal, enabled: false }], followers: 10 });
    streamAlertsTick(off.rt, off.state);
    await settle();
    expect(off.rt.helix.followerCount).not.toHaveBeenCalled();
  });

  it('never counts an event into a total that isn’t cached yet', async () => {
    const { rt, state } = setup({ alerts: [totalGoal] });
    alertsOnChannelEvent(rt, state, 'channel.follow', follow('u1'));
    await settle();
    expect(fake.store.has(streamAlertTotalKey('g1', 'followers'))).toBe(false);
  });

  it('marks a catch-up crossing without playing it while offline with no overlay open', async () => {
    const { rt, state, logger } = setup({ alerts: [totalGoal], live: false, followers: 250 });
    fake.store.set(streamAlertTotalKey('g1', 'followers'), '190');
    streamAlertsTick(rt, state);
    await settle();
    expect(pushed()).toEqual([]);
    expect(fake.store.has(streamAlertFiredKey('g1', 'k', 'total', 200))).toBe(true);
    expect(logger.info).toHaveBeenCalled();

    // With the overlay open it plays (offline or not).
    fake.store.set(streamAlertsOverlayKey('g1'), '1');
    fake.store.delete('twitchalerts:polled:g1:followers');
    (rt.helix.followerCount as ReturnType<typeof vi.fn>).mockResolvedValue(305);
    streamAlertsTick(rt, state);
    await settle();
    expect(alertIds()).toEqual(['k']);
  });

  it('reads sub points for a points goal', async () => {
    const pointsGoal = goal('p', { metric: 'subs', scope: 'total', target: 50, subUnit: 'points' });
    const { rt, state } = setup({ alerts: [pointsGoal], subs: { total: 30, points: 60 } });
    fake.store.set(`${streamAlertTotalKey('g1', 'subs')}:points`, '45');
    streamAlertsTick(rt, state);
    await settle();
    expect(pushed()[0]).toMatchObject({ alertId: 'p', vars: { count: 60, target: 50 } });
  });
});

describe('raids and the Raid Party', () => {
  const raid = (viewers: number, from = 'r1') => ({
    from_broadcaster_user_id: from,
    from_broadcaster_user_login: 'raider',
    from_broadcaster_user_name: 'Raider',
    to_broadcaster_user_id: 'b1',
    viewers,
  });
  const party = { enabled: true, minViewers: 10, cooldownSeconds: 120, durationSeconds: 30 };

  it('starts the party for a big enough raid, instead of the raid alert', async () => {
    const { rt, state } = setup({
      alerts: [onEvent('raid', 'raid')],
      raidParty: party,
      avatar: 'https://static-cdn.jtvnw.net/jtv_user_pictures/raider.png',
    });
    alertsOnChannelEvent(rt, state, 'channel.raid', raid(42));
    await settle();
    expect(pushed()).toHaveLength(1);
    const event = pushed()[0];
    expect(event).toMatchObject({
      type: 'party',
      source: 'live',
      viewers: 42,
      raider: {
        name: 'Raider',
        login: 'raider',
        avatar: 'https://static-cdn.jtvnw.net/jtv_user_pictures/raider.png',
      },
    });
    expect(fake.store.get(raidPartyRunningKey('g1'))).toBe(event?.id);
    expect(fake.ttl.get(raidPartyRunningKey('g1'))).toBe(44); // 30 s, the 1.5 s + 2 s fades rounded up, 10 s grace
    expect(fake.ttl.get(raidPartyCooldownKey('g1'))).toBe(120);
  });

  it('keeps only avatars on Twitch’s image host', async () => {
    const { rt, state } = setup({ raidParty: party, avatar: 'https://evil.example/x.png' });
    alertsOnChannelEvent(rt, state, 'channel.raid', raid(42));
    await settle();
    expect(pushed()[0]).toMatchObject({ type: 'party', raider: { avatar: null } });
  });

  it('gives a raid too small for the party its raid alert', async () => {
    const { rt, state } = setup({ alerts: [onEvent('raid', 'raid')], raidParty: party });
    alertsOnChannelEvent(rt, state, 'channel.raid', raid(3));
    await settle();
    expect(alertIds()).toEqual(['raid']);
    expect(pushed()[0]).toMatchObject({ vars: { raider: 'Raider', name: 'Raider', viewers: 3 } });
  });

  it('cools down: a second raid gets the raid alert', async () => {
    const { rt, state } = setup({ alerts: [onEvent('raid', 'raid')], raidParty: party });
    alertsOnChannelEvent(rt, state, 'channel.raid', raid(50, 'r1'));
    await settle();
    alertsOnChannelEvent(rt, state, 'channel.raid', raid(50, 'r2'));
    await settle();
    expect(alertIds()).toEqual(['party', 'raid']);
  });

  it('ignores the same raid delivered twice', async () => {
    const { rt, state } = setup({ alerts: [onEvent('raid', 'raid')] });
    alertsOnChannelEvent(rt, state, 'channel.raid', raid(5));
    alertsOnChannelEvent(rt, state, 'channel.raid', raid(5));
    await settle();
    expect(alertIds()).toEqual(['raid']);
  });

  it('frees the cooldown when the party couldn’t be pushed', async () => {
    fake.hooks.failPush = true;
    const { rt, state, logger } = setup({ raidParty: party });
    alertsOnChannelEvent(rt, state, 'channel.raid', raid(50));
    await settle();
    expect(fake.store.has(raidPartyCooldownKey('g1'))).toBe(false);
    expect(logger.warn).toHaveBeenCalledWith(expect.anything(), 'Twitch stream alert push failed');
  });

  it('pushes nothing while Stream Alerts is switched off', async () => {
    const { rt, state } = setup({
      enabled: false,
      alerts: [onEvent('raid', 'raid')],
      raidParty: party,
    });
    alertsOnChannelEvent(rt, state, 'channel.raid', raid(50));
    await settle();
    expect(pushed()).toEqual([]);
  });
});

describe('Twitch Creator Goals', () => {
  const progress = (current: number, target = 100, type = 'follow') => ({
    id: 'tg1',
    broadcaster_user_id: 'b1',
    type,
    description: 'Road to 100',
    current_amount: current,
    target_amount: target,
  });
  const alerts = [
    { id: 'tw', name: 'tw', trigger: { type: 'twitch-goal', goalTypes: ['follower'] }, design: {} },
    {
      id: 'subs',
      name: 'subs',
      trigger: { type: 'twitch-goal', goalTypes: ['subscription'] },
      design: {},
    },
  ];

  it('plays once when the goal is reached (follow and follower are the same kind)', async () => {
    const { rt, state } = setup({ alerts });
    alertsOnChannelEvent(rt, state, 'channel.goal.progress', progress(99));
    alertsOnChannelEvent(rt, state, 'channel.goal.progress', progress(100));
    await settle();
    alertsOnChannelEvent(rt, state, 'channel.goal.progress', progress(101));
    alertsOnChannelEvent(rt, state, 'channel.goal.end', { ...progress(101), is_achieved: true });
    await settle();
    expect(alertIds()).toEqual(['tw']);
    expect(pushed()[0]).toMatchObject({
      trigger: 'twitch-goal',
      priority: 2,
      vars: { goal: 'Road to 100', count: 100, target: 100, metric: 'followers' },
    });
    expect(fake.store.has(twitchGoalFiredKey('g1', 'tg1', 100))).toBe(true);
  });

  it('plays on an achieved end as a fallback', async () => {
    const { rt, state } = setup({ alerts });
    alertsOnChannelEvent(rt, state, 'channel.goal.end', {
      ...progress(90, 100, 'subscription'),
      is_achieved: true,
    });
    await settle();
    expect(alertIds()).toEqual(['subs']);
  });

  it('marks goals already reached on a new session, so they never play late', async () => {
    const { rt, state } = setup({ alerts });
    const goals = vi.fn(async () => [
      { id: 'tg1', type: 'follower', description: '', current_amount: 120, target_amount: 100 },
      { id: 'tg2', type: 'follower', description: '', current_amount: 5, target_amount: 100 },
    ]);
    seedTwitchGoals(rt, state, { goals });
    await settle();
    expect(fake.store.has(twitchGoalFiredKey('g1', 'tg1', 100))).toBe(true);
    expect(fake.store.has(twitchGoalFiredKey('g1', 'tg2', 100))).toBe(false);
    alertsOnChannelEvent(rt, state, 'channel.goal.progress', progress(121));
    await settle();
    expect(pushed()).toEqual([]);
  });

  it('keeps the mark fresh while the goal stays reached', async () => {
    const { rt, state } = setup({ alerts });
    alertsOnChannelEvent(rt, state, 'channel.goal.progress', progress(100));
    await settle();
    fake.ttl.set(twitchGoalFiredKey('g1', 'tg1', 100), 5);
    alertsOnChannelEvent(rt, state, 'channel.goal.progress', progress(105));
    await settle();
    expect(fake.ttl.get(twitchGoalFiredKey('g1', 'tg1', 100))).toBe(30 * 86_400);
    expect(alertIds()).toEqual(['tw']);
  });

  it('plays again after a reset on Twitch, but not after unfollows dip below the target', async () => {
    const { rt, state } = setup({ alerts });
    alertsOnChannelEvent(rt, state, 'channel.goal.progress', progress(100));
    await settle();
    // Unfollow churn: 99 then 100 again stays quiet.
    alertsOnChannelEvent(rt, state, 'channel.goal.progress', progress(99));
    await settle();
    alertsOnChannelEvent(rt, state, 'channel.goal.progress', progress(100));
    await settle();
    expect(alertIds()).toEqual(['tw']);
    // Reset (Twitch sends 0), then reached again: plays.
    alertsOnChannelEvent(rt, state, 'channel.goal.progress', progress(0));
    await settle();
    alertsOnChannelEvent(rt, state, 'channel.goal.progress', progress(100));
    await settle();
    expect(alertIds()).toEqual(['tw', 'tw']);
  });

  it('treats any drop below the target as a reset for goals that only go up', () => {
    expect(twitchGoalWasReset('new_bit', 40, 1000)).toBe(true);
    expect(twitchGoalWasReset('new_subscription_count', 0, 10)).toBe(true);
    expect(twitchGoalWasReset('follow', 99, 100)).toBe(false);
    expect(twitchGoalWasReset('subscription', 0, 100)).toBe(true);
  });
});

describe('safety', () => {
  it('holds event alerts to 20 per 30 seconds; goal alerts aren’t held', async () => {
    const { rt, state } = setup({
      alerts: [onEvent('f', 'follow'), goal('g25', { metric: 'followers', target: 25 })],
    });
    for (let i = 0; i < 25; i++) alertsOnChannelEvent(rt, state, 'channel.follow', follow(`u${i}`));
    await settle();
    expect(alertIds().filter((id) => id === 'f')).toHaveLength(20);
    expect(alertIds()).toContain('g25');
    expect(fake.ttl.get('twitchalerts:flood:g1')).toBe(30);
  });

  it('swallows a failed push (logged), and never throws', async () => {
    fake.hooks.failPush = true;
    const { rt, state, logger } = setup({ alerts: [onEvent('f', 'follow')] });
    expect(() => alertsOnChannelEvent(rt, state, 'channel.follow', follow('u1'))).not.toThrow();
    await settle();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ channel: 'chan', type: 'alert' }),
      'Twitch stream alert push failed',
    );
  });

  it('still pushes a goal alert when the event alert’s flood check fails', async () => {
    const { rt, state, logger } = setup({
      alerts: [goal('g1st', { metric: 'followers', target: 1 }), onEvent('f', 'follow')],
    });
    const { redis } = await import('../services/redis');
    vi.mocked(redis.incr).mockRejectedValueOnce(new Error('connection reset'));
    alertsOnChannelEvent(rt, state, 'channel.follow', follow('u1'));
    await settle();
    expect(alertIds()).toEqual(['g1st']);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'follow' }),
      'Stream alert skipped (flood check failed)',
    );
  });

  it('frees a goal’s fired mark when its alert couldn’t be pushed', async () => {
    fake.hooks.failPush = true;
    const { rt, state } = setup({ alerts: [goal('g1st', { metric: 'followers', target: 1 })] });
    alertsOnChannelEvent(rt, state, 'channel.follow', follow('u1'));
    await settle();
    expect(fake.store.has(streamAlertFiredKey('g1', 'g1st', 'stream:s1', 1))).toBe(false);
  });

  it('logs and swallows any other failure', async () => {
    const { rt, state, logger } = setup({ alerts: [onEvent('f', 'follow')] });
    const { redis } = await import('../services/redis');
    vi.mocked(redis.set).mockRejectedValueOnce(new Error('connection reset'));
    alertsOnChannelEvent(rt, state, 'channel.follow', follow('u1'));
    await settle();
    expect(logger.warn).toHaveBeenCalledWith(
      expect.objectContaining({ what: 'follow' }),
      'Twitch stream alert failed',
    );
  });
});
