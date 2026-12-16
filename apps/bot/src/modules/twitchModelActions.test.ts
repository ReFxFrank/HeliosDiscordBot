import {
  BONK_OVERLAY_FRESH_MS,
  BONK_PUSH_LUA,
  TWITCH_MODEL_ACTION_SUGGESTIONS,
  bonkEventsKey,
  bonkOverlayKey,
  bonkSeqKey,
  modelActionByCommand,
  twitchChatConfigSchema,
  type TwitchBonkHotkeyEvent,
  type TwitchModelActionInput,
  type TwitchPermission,
} from '@refx/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChannelState, ChatEvent, Chatter, ChatRuntime } from './twitchChatRuntime';
import {
  handleModelActionCommand,
  modelActionProblem,
  modelActionsFor,
  modelFollowedKey,
  modelOnChannelEvent,
  modelOnCheer,
  modelOnNotification,
  modelTriggerForNotification,
} from './twitchModelActions';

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

/** The Type-H4 model's hotkeys, as the overlay lists them. */
const HOTKEYS = [
  {
    id: 'ffcf66d18fb44cefb50bc8dcd9fd2fa3',
    name: 'Anim Shake',
    type: 'TriggerAnimation',
    file: '',
  },
  {
    id: '59905eb600ae413b83355a62c5a0aa09',
    name: 'EXP - Hair OFF',
    type: 'ToggleExpression',
    file: 'EXP - Hair OFF.exp3.json',
  },
];

/** A fresh overlay heartbeat (with the model's hotkeys unless `hotkeys` is null). */
function overlay(
  vts = 'connected',
  at = Date.now(),
  step = 'idle',
  hotkeys: unknown[] | null = HOTKEYS,
) {
  fake.store.set(
    bonkOverlayKey('g1'),
    JSON.stringify({
      at,
      vts,
      model: { id: 'm1', name: 'Type-H4' },
      calibrated: true,
      calibration: { step, message: null },
      ...(hotkeys ? { hotkeys } : {}),
    }),
  );
}

const SHAKE: TwitchModelActionInput = {
  id: 'act-shake',
  label: 'Shake',
  hotkey: { id: 'ffcf66d18fb44cefb50bc8dcd9fd2fa3', name: 'Anim Shake' },
  kind: 'animation',
  command: { enabled: true, name: 'shake', cost: 50, userCooldown: 30 },
};
const HAIR: TwitchModelActionInput = {
  id: 'act-hair',
  label: 'Hair off',
  hotkey: { id: '59905eb600ae413b83355a62c5a0aa09', name: 'EXP - Hair OFF' },
  kind: 'expression',
  expression: { mode: 'timed', seconds: 30 },
  command: { enabled: true, name: 'hairoff', permission: 'moderator' },
};

function setup(
  section: Record<string, unknown> = {},
  actions: TwitchModelActionInput[] = [SHAKE, HAIR],
  points: Record<string, unknown> = {},
) {
  const replies: string[] = [];
  const state = {
    guildId: 'g1',
    broadcasterId: 'b1',
    login: 'chan',
    live: true,
    cooldowns: new Map(),
    config: twitchChatConfigSchema.parse({
      channel: 'chan',
      points: { enabled: true, name: 'Ribbits', ...points },
      modelActions: { enabled: true, ...section, actions },
    }),
  } as unknown as ChannelState;
  const warn = vi.fn();
  const error = vi.fn();
  const rt = {
    ctx: { logger: { warn, error } },
    say: vi.fn(),
    respond: vi.fn(
      async (_s: unknown, c: Chatter, message: string) => void replies.push(`${c.id}: ${message}`),
    ),
  } as unknown as ChatRuntime;
  /** Run a chat command the way the dispatcher does. */
  const run = async (who: Chatter, name: string) => {
    const action = modelActionByCommand(state.config, name);
    if (action) await handleModelActionCommand(rt, state, who, action);
    return action;
  };
  return { rt, state, replies, warn, error, run };
}

/** Let background pushes finish. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const played = () => fake.pushed.map((p) => p.body as unknown as TwitchBonkHotkeyEvent);

beforeEach(() => {
  fake.store.clear();
  fake.pushed.length = 0;
  fake.balances.clear();
  fake.hooks.failPush = false;
  fake.hooks.failGrant = false;
});
afterEach(() => vi.useRealTimers());

describe('model action chat commands', () => {
  it('charges the cost and pushes the hotkey, without a reply', async () => {
    const { replies, run } = setup();
    overlay();
    fake.balances.set('a', 120);
    await run(person('a'), 'Shake');
    expect(fake.balances.get('a')).toBe(70);
    expect(replies).toEqual([]);
    expect(fake.pushed[0]?.guildId).toBe('g1');
    expect(played()).toEqual([
      expect.objectContaining({
        type: 'hotkey',
        hotkey: { id: 'ffcf66d18fb44cefb50bc8dcd9fd2fa3', name: 'Anim Shake' },
        kind: 'animation',
        source: 'command',
        by: 'A',
      }),
    ]);
    expect(played()[0]).not.toHaveProperty('expression');
  });

  it('sends the expression mode for expressions, and ignores viewers without the permission', async () => {
    const { replies, run } = setup();
    overlay();
    await run(person('a'), 'hairoff');
    expect(fake.pushed).toEqual([]);
    expect(replies).toEqual([]);
    await run(MOD, 'hairoff');
    expect(played()).toEqual([
      expect.objectContaining({
        kind: 'expression',
        expression: { mode: 'timed', seconds: 30 },
        source: 'command',
        by: 'MOD',
      }),
    ]);
  });

  it('refuses without charging when the overlay is closed, stale, not in VTube Studio or calibrating', async () => {
    const { state, replies, run } = setup();
    fake.balances.set('a', 1000);
    await run(person('a'), 'shake');
    for (const [vts, at, step] of [
      ['connected', Date.now() - BONK_OVERLAY_FRESH_MS - 1_000, 'idle'],
      ['offline', Date.now(), 'idle'],
      ['authorizing', Date.now(), 'idle'],
      ['connected', Date.now(), 'step1'],
    ] as const) {
      overlay(vts, at, step);
      state.cooldowns.clear();
      await run(person('a'), 'shake');
      // The cooldowns are handed back, so the viewer can try again.
      expect(state.cooldowns.has('model:act-shake:a')).toBe(false);
      expect(state.cooldowns.has('model:channel')).toBe(false);
    }
    expect(replies).toEqual([
      'a: the bonk overlay isn’t open on stream right now. Nothing was charged.',
      'a: the bonk overlay isn’t open on stream right now. Nothing was charged.',
      'a: the bonk overlay can’t reach VTube Studio right now. Nothing was charged.',
      'a: the bonk overlay is waiting for the streamer to click Allow in VTube Studio. Nothing was charged.',
      'a: the streamer is calibrating the bonk overlay right now. Nothing was charged.',
    ]);
    expect(fake.balances.get('a')).toBe(1000);
    expect(fake.pushed).toEqual([]);
  });

  it('refuses without charging when the overlay\u2019s action queue is full', async () => {
    const { replies, run } = setup();
    overlay();
    const key = bonkOverlayKey('g1');
    fake.store.set(key, JSON.stringify({ ...JSON.parse(fake.store.get(key)!), queued: 12 }));
    fake.balances.set('a', 1000);
    await run(person('a'), 'shake');
    expect(replies).toEqual(['a: the model is busy, try again in a moment. Nothing was charged.']);
    expect(fake.balances.get('a')).toBe(1000);
    expect(fake.pushed).toEqual([]);
  });

  it('gives a free command the same overlay reply, without the charge part', async () => {
    const { replies, run } = setup({}, [{ ...SHAKE, command: { ...SHAKE.command, cost: 0 } }]);
    await run(person('a'), 'shake');
    expect(replies).toEqual(['a: the bonk overlay isn’t open on stream right now.']);
  });

  it('refuses a hotkey the loaded model doesn’t have, but trusts an overlay that doesn’t list hotkeys', async () => {
    const pat: TwitchModelActionInput = {
      id: 'act-pat',
      label: 'Head pat',
      hotkey: { id: '', name: 'Anim Head Pat' },
      kind: 'animation',
      command: { enabled: true, name: 'headpat', userCooldown: 0 },
    };
    const { state, replies, run } = setup({ globalCooldown: 0 }, [pat]);
    overlay();
    await run(person('a'), 'headpat');
    expect(replies).toEqual([
      'a: the model in VTube Studio doesn’t have the “Anim Head Pat” hotkey right now.',
    ]);
    expect(fake.pushed).toEqual([]);
    // Found by name ignoring case, when the model was imported again with new ids.
    overlay('connected', Date.now(), 'idle', [
      { id: 'a'.repeat(32), name: 'anim head pat', type: 'TriggerAnimation', file: '' },
    ]);
    await run(person('a'), 'headpat');
    expect(fake.pushed).toHaveLength(1);
    overlay('connected', Date.now(), 'idle', null);
    state.cooldowns.clear();
    await run(person('a'), 'headpat');
    expect(fake.pushed).toHaveLength(2);
  });

  it('says when the viewer is short, and charges nothing', async () => {
    const { replies, run } = setup();
    overlay();
    fake.balances.set('a', 49);
    await run(person('a'), 'shake');
    expect(replies).toEqual(['a: you need 50 Ribbits to use !shake.']);
    expect(fake.balances.get('a')).toBe(49);
    expect(fake.pushed).toEqual([]);
    // A refusal doesn't start the cooldown.
    fake.balances.set('a', 50);
    await run(person('a'), 'shake');
    expect(fake.pushed).toHaveLength(1);
  });

  it('refunds and hands the cooldown back when the push fails, and never throws', async () => {
    const { replies, warn, run } = setup();
    overlay();
    fake.balances.set('a', 50);
    fake.hooks.failPush = true;
    await run(person('a'), 'shake');
    expect(fake.balances.get('a')).toBe(50);
    expect(replies).toEqual(['a: !shake didn’t go through. You got your 50 Ribbits back.']);
    expect(warn).toHaveBeenCalled();
    fake.hooks.failPush = false;
    await run(person('a'), 'shake');
    expect(fake.pushed).toHaveLength(1);

    const broken = setup();
    fake.balances.set('b', 50);
    fake.hooks.failPush = true;
    fake.hooks.failGrant = true;
    await expect(broken.run(person('b'), 'shake')).resolves.toBeTruthy();
    expect(broken.replies).toEqual(['b: !shake didn’t go through.']);
    expect(broken.error).toHaveBeenCalled();
  });

  it('refuses while offline when live only is on', async () => {
    const { state, replies, run } = setup();
    overlay();
    fake.balances.set('a', 500);
    state.live = false;
    await run(person('a'), 'shake');
    expect(replies).toEqual(['a: !shake only works while the stream is live.']);
    expect(fake.pushed).toEqual([]);

    const offline = setup({ liveOnly: false });
    offline.state.live = false;
    await offline.run(person('a'), 'shake');
    expect(fake.pushed).toHaveLength(1);
  });

  it('keeps per-viewer and channel-wide cooldowns, which mods skip', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-15T20:00:00Z'));
    const { replies, run } = setup({ globalCooldown: 3 }, [
      { ...SHAKE, command: { ...SHAKE.command, cost: 0, userCooldown: 30 } },
    ]);
    overlay();
    await run(person('a'), 'shake');
    await run(person('a'), 'shake');
    expect(replies).toEqual(['a: wait 30s before you use !shake again.']);
    // Someone else waits out the channel-wide cooldown, silently.
    await run(person('b'), 'shake');
    expect(replies).toHaveLength(1);
    expect(fake.pushed).toHaveLength(1);
    await run(MOD, 'shake');
    await run(MOD, 'shake');
    expect(fake.pushed).toHaveLength(3);
    vi.advanceTimersByTime(3_000);
    overlay();
    await run(person('b'), 'shake');
    expect(fake.pushed).toHaveLength(4);
  });

  it('rate-limits its error replies per viewer', async () => {
    const { replies, run } = setup();
    for (let i = 0; i < 5; i++) await run(person('a'), 'shake');
    expect(replies).toHaveLength(1);
  });

  it('doesn’t answer while the feature, the action or its command is off', async () => {
    overlay();
    for (const [section, actions] of [
      [{ enabled: false }, [SHAKE]],
      [{}, [{ ...SHAKE, enabled: false }]],
      [{}, [{ ...SHAKE, command: { ...SHAKE.command, enabled: false } }]],
    ] as const) {
      const { replies, run } = setup(section, [...actions]);
      expect(await run(person('a'), 'shake')).toBeNull();
      expect(replies).toEqual([]);
    }
    expect(fake.pushed).toEqual([]);
  });

  it('checks the action is still on even when handed one directly', async () => {
    const { rt, state } = setup({ enabled: false }, [SHAKE]);
    overlay();
    const action = state.config.modelActions.actions[0]!;
    await handleModelActionCommand(rt, state, MOD, action);
    expect(fake.pushed).toEqual([]);
  });
});

describe('modelActionProblem', () => {
  it('follows the paid bonk rules, then the model’s hotkey list', () => {
    const now = 1_000_000;
    const status = (extra: Record<string, unknown> = {}) =>
      ({
        at: now,
        vts: 'connected',
        model: { id: 'm1', name: 'Type-H4' },
        calibrated: true,
        calibration: { step: 'idle', message: null },
        ...extra,
      }) as never;
    const shake = { hotkey: { id: '', name: 'Anim Shake' } };
    expect(modelActionProblem(null, shake, now)).toContain('isn’t open');
    expect(modelActionProblem(status(), shake, now)).toBeNull();
    expect(modelActionProblem(status({ hotkeys: [] }), shake, now)).toContain('doesn’t have');
    expect(modelActionProblem(status({ hotkeys: HOTKEYS }), shake, now)).toBeNull();
  });

  it('refuses while VTube Studio has no model loaded', () => {
    const now = 1_000_000;
    const noModel = {
      at: now,
      vts: 'connected',
      model: null,
      calibrated: false,
      calibration: { step: 'idle', message: null },
    } as never;
    expect(modelActionProblem(noModel, { hotkey: { id: '', name: 'Anim Shake' } }, now)).toBe(
      'no model is loaded in VTube Studio right now.',
    );
  });

  it('doesn’t refuse a hotkey missing from a list the overlay cut short', () => {
    const now = 1_000_000;
    const status = {
      at: now,
      vts: 'connected',
      model: { id: 'm1', name: 'Big' },
      calibrated: true,
      calibration: { step: 'idle', message: null },
      hotkeys: HOTKEYS,
      hotkeysTruncated: true,
    } as never;
    expect(
      modelActionProblem(status, { hotkey: { id: '', name: 'Anim Hotkey 250' } }, now),
    ).toBeNull();
  });
});

describe('model action chat commands: lost presses', () => {
  it('doesn’t charge while no model is loaded', async () => {
    const { replies, run } = setup();
    fake.store.set(
      bonkOverlayKey('g1'),
      JSON.stringify({
        at: Date.now(),
        vts: 'connected',
        model: null,
        calibrated: false,
        calibration: { step: 'idle', message: null },
      }),
    );
    fake.balances.set('a', 500);
    await run(person('a'), 'shake');
    expect(replies).toEqual([
      'a: no model is loaded in VTube Studio right now. Nothing was charged.',
    ]);
    expect(fake.balances.get('a')).toBe(500);
    expect(fake.pushed).toEqual([]);
  });

  it('refuses a paid press the overlay would drop (same hotkey a moment ago), free ones still go', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-15T20:00:00Z'));
    const { replies, run } = setup({ globalCooldown: 0 }, [
      { ...SHAKE, command: { ...SHAKE.command, cost: 50, userCooldown: 0 } },
    ]);
    overlay();
    fake.balances.set('a', 500);
    fake.balances.set('b', 500);
    await run(person('a'), 'shake');
    await run(person('b'), 'shake');
    expect(fake.pushed).toHaveLength(1);
    expect(fake.balances.get('b')).toBe(500);
    expect(replies).toEqual(['b: !shake just went off. Try again in a moment. Nothing was charged.']);
    vi.advanceTimersByTime(1_000);
    overlay();
    await run(person('b'), 'shake');
    expect(fake.pushed).toHaveLength(2);
    expect(fake.balances.get('b')).toBe(450);

    const free = setup({ globalCooldown: 0 }, [
      { ...SHAKE, command: { ...SHAKE.command, cost: 0, userCooldown: 0 } },
    ]);
    await free.run(person('a'), 'shake');
    await free.run(person('b'), 'shake');
    expect(fake.pushed).toHaveLength(4);
  });

  it('counts a cheer pressing the same hotkey', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-15T20:00:00Z'));
    const { rt, state, replies, run } = setup({}, [
      { ...SHAKE, bits: { enabled: true, min: 100 } },
    ]);
    overlay();
    fake.balances.set('a', 500);
    modelOnCheer(rt, state, cheer(100));
    await vi.advanceTimersByTimeAsync(0);
    await run(person('a'), 'shake');
    expect(fake.pushed).toHaveLength(1);
    expect(fake.balances.get('a')).toBe(500);
    expect(replies).toHaveLength(1);
  });
});

describe('model action triggers', () => {
  const section = (actions: TwitchModelActionInput[], extra: Record<string, unknown> = {}) =>
    twitchChatConfigSchema.parse({ modelActions: { enabled: true, ...extra, actions } })
      .modelActions;
  const base = { label: 'x', hotkey: { id: '', name: 'Anim X' }, kind: 'animation' } as const;

  it('matches every bits action whose minimum the cheer reaches', () => {
    const config = section([
      { ...base, id: 'act-small', bits: { enabled: true, min: 100 } },
      { ...base, id: 'act-big', bits: { enabled: true, min: 1000 } },
      { ...base, id: 'act-off', enabled: false, bits: { enabled: true, min: 1 } },
    ]);
    const ids = (bits: number) =>
      modelActionsFor(config, { type: 'bits', bits }).map((action) => action.id);
    expect(ids(99)).toEqual([]);
    expect(ids(100)).toEqual(['act-small']);
    expect(ids(5000)).toEqual(['act-small', 'act-big']);
  });

  it('plays nothing while the feature is off', () => {
    const config = section([{ ...base, id: 'act-sub', subs: true }], { enabled: false });
    expect(modelActionsFor(config, { type: 'sub' })).toEqual([]);
  });

  it('maps notifications: subs, single gifts and whole gift bombs once each', () => {
    expect(modelTriggerForNotification({ notice_type: 'sub' })).toEqual({ type: 'sub' });
    expect(modelTriggerForNotification({ notice_type: 'resub' })).toEqual({ type: 'sub' });
    expect(
      modelTriggerForNotification({
        notice_type: 'sub_gift',
        sub_gift: { community_gift_id: null },
      }),
    ).toEqual({ type: 'giftsub' });
    expect(
      modelTriggerForNotification({
        notice_type: 'sub_gift',
        sub_gift: { community_gift_id: 'c' },
      }),
    ).toBeNull();
    expect(modelTriggerForNotification({ notice_type: 'community_sub_gift' })).toEqual({
      type: 'giftsub',
    });
    expect(modelTriggerForNotification({ notice_type: 'shared_chat_sub' })).toBeNull();
    expect(modelTriggerForNotification({ notice_type: 'raid' })).toBeNull();
  });

  it('accepts the Type-H4 suggestions as they are', () => {
    const config = section(
      TWITCH_MODEL_ACTION_SUGGESTIONS.map((action, i) => ({ ...action, id: `act-s${i}` })),
    );
    const labels = (trigger: Parameters<typeof modelActionsFor>[1]) =>
      modelActionsFor(config, trigger).map((action) => action.label);
    expect(labels({ type: 'giftsub' })).toEqual(['Gift']);
    expect(labels({ type: 'bits', bits: 100 })).toEqual(['Bit drop']);
    expect(labels({ type: 'sub' })).toEqual([]);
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

describe('model action channel events', () => {
  const drop: TwitchModelActionInput = {
    id: 'act-drop',
    label: 'Bit drop',
    hotkey: { id: '96fa2ef4e9a449f8860da35a48cfd61a', name: 'Anim Bit Drop' },
    kind: 'animation',
    bits: { enabled: true, min: 100 },
  };
  const gift: TwitchModelActionInput = {
    id: 'act-gift',
    label: 'Gift',
    hotkey: { id: 'a13db8ebdabb419b96be82a9a9d3ad81', name: 'Anim Gift' },
    kind: 'animation',
    giftSubs: true,
  };
  const everything: TwitchModelActionInput = {
    id: 'act-all',
    label: 'Hair off',
    hotkey: { id: '', name: 'EXP - Hair OFF' },
    kind: 'expression',
    expression: { mode: 'on', seconds: 30 },
    subs: true,
    follows: true,
    raids: true,
    reward: { enabled: true, title: 'Hair Off' },
  };

  it('plays bits actions for cheers of at least the minimum, overlay or not', async () => {
    const { rt, state } = setup({}, [drop]);
    modelOnCheer(rt, state, cheer(50));
    modelOnCheer(rt, state, cheer(100));
    await settle();
    expect(played()).toEqual([
      expect.objectContaining({
        type: 'hotkey',
        hotkey: { id: '96fa2ef4e9a449f8860da35a48cfd61a', name: 'Anim Bit Drop' },
        source: 'bits',
        by: 'Cheerer',
      }),
    ]);
  });

  it('plays gift actions once per gift or gift bomb', async () => {
    const { rt, state } = setup({}, [gift]);
    modelOnNotification(rt, state, {
      notice_type: 'sub_gift',
      chatter_user_name: 'Gifter',
      sub_gift: { community_gift_id: null },
    });
    modelOnNotification(rt, state, {
      notice_type: 'community_sub_gift',
      chatter_user_name: 'Bomber',
      community_sub_gift: { total: 50 },
    });
    for (let i = 0; i < 50; i++) {
      modelOnNotification(rt, state, {
        notice_type: 'sub_gift',
        chatter_user_name: 'Bomber',
        sub_gift: { community_gift_id: 'cg1' },
      });
    }
    modelOnNotification(rt, state, {
      notice_type: 'community_sub_gift',
      chatter_is_anonymous: true,
      chatter_user_name: 'ananonymousgifter',
      community_sub_gift: { total: 5 },
    });
    // Subs aren't gifts.
    modelOnNotification(rt, state, { notice_type: 'sub', chatter_user_name: 'Subber' });
    await settle();
    expect(played().map(({ source, by }) => ({ source, by }))).toEqual([
      { source: 'giftsub', by: 'Gifter' },
      { source: 'giftsub', by: 'Bomber' },
      { source: 'giftsub', by: 'Anonymous' },
    ]);
  });

  it('plays subs, follows (once per viewer), raids and matching rewards', async () => {
    const { rt, state } = setup({}, [everything, drop]);
    modelOnNotification(rt, state, { notice_type: 'resub', chatter_user_name: 'Again' });
    const follow = { user_id: 'f1', user_login: 'fan', user_name: 'Fan' };
    modelOnChannelEvent(rt, state, 'channel.follow', follow);
    await settle();
    modelOnChannelEvent(rt, state, 'channel.follow', follow);
    modelOnChannelEvent(rt, state, 'channel.raid', {
      from_broadcaster_user_id: 'r1',
      from_broadcaster_user_login: 'raider',
      from_broadcaster_user_name: 'Raider',
      viewers: 3,
    });
    const redeem = (title: unknown) => ({
      user_id: 'u1',
      user_login: 'viewer',
      user_name: 'Viewer',
      reward: { id: 'x', title },
    });
    const reward = 'channel.channel_points_custom_reward_redemption.add';
    modelOnChannelEvent(rt, state, reward, redeem('  hair OFF '));
    modelOnChannelEvent(rt, state, reward, redeem('Hydrate'));
    modelOnChannelEvent(rt, state, reward, redeem(42));
    modelOnChannelEvent(rt, state, 'stream.online', {});
    await settle();
    expect(played().map(({ source, by }) => ({ source, by }))).toEqual([
      { source: 'sub', by: 'Again' },
      { source: 'follow', by: 'Fan' },
      { source: 'raid', by: 'Raider' },
      { source: 'reward', by: 'Viewer' },
    ]);
    expect(played()[0]).toMatchObject({
      kind: 'expression',
      expression: { mode: 'on', seconds: 30 },
    });
    expect(fake.store.get(modelFollowedKey('g1', 'f1'))).toBe('1');
  });

  it('doesn’t use up the follow memory when no action plays for follows', async () => {
    const { rt, state } = setup({}, [drop]);
    modelOnChannelEvent(rt, state, 'channel.follow', { user_id: 'f1', user_name: 'Fan' });
    await settle();
    expect(fake.store.has(modelFollowedKey('g1', 'f1'))).toBe(false);
  });

  it('respects the feature being off and live only', async () => {
    const off = setup({ enabled: false }, [drop, everything]);
    modelOnCheer(off.rt, off.state, cheer(500));
    modelOnChannelEvent(off.rt, off.state, 'channel.raid', { from_broadcaster_user_name: 'R' });
    const offline = setup({}, [drop, everything]);
    offline.state.live = false;
    modelOnCheer(offline.rt, offline.state, cheer(500));
    modelOnNotification(offline.rt, offline.state, { notice_type: 'sub', chatter_user_name: 'S' });
    await settle();
    expect(fake.pushed).toEqual([]);

    const anytime = setup({ liveOnly: false }, [drop]);
    anytime.state.live = false;
    modelOnCheer(anytime.rt, anytime.state, cheer(500));
    await settle();
    expect(fake.pushed).toHaveLength(1);
  });

  it('logs a failed push instead of throwing', async () => {
    const { rt, state, warn } = setup({}, [drop]);
    fake.hooks.failPush = true;
    expect(() => modelOnCheer(rt, state, cheer(100))).not.toThrow();
    await settle();
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ what: 'bits' }),
      'Twitch model action trigger failed',
    );
  });
});
