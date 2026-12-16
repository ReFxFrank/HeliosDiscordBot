import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BONK_ACTION_QUEUE_MAX,
  TWITCH_MODEL_EXPRESSION_SECONDS,
  type TwitchBonkModelHotkey,
} from '@refx/shared';
import {
  BONK_ACTION_GAP_MS,
  BONK_ACTION_SHORT_MS,
  BONK_OFF_RETRIES,
  BONK_OFF_RETRY_MS,
  BONK_OFF_VERIFY_MS,
  BONK_TIMED_BLOCKING_MAX_SECONDS,
  BONK_TIMED_KEPT_MAX,
  BONK_TIMED_KEPT_STALE_MS,
  BonkHotkeyRunner,
  bonkExpressionForHotkey,
  bonkHotkeyModelStep,
  bonkHotkeysForReport,
  bonkPlanBlocks,
  bonkTimedStorageKey,
  mergeBonkTimedExpressions,
  parseBonkTimedExpressions,
  parseVtsHotkeys,
  planBonkHotkey,
  readBonkHotkeyEvent,
  serializeBonkTimedExpressions,
  type BonkHotkeyPlan,
  type BonkHotkeyRequest,
  type BonkTimedExpression,
  type BonkTimedStorage,
} from './bonk-hotkeys';

/** Some of the Type-H4 model's hotkeys, as VTube Studio lists them. */
const HAIR: TwitchBonkModelHotkey = {
  id: '59905eb600ae413b83355a62c5a0aa09',
  name: 'EXP - Hair OFF',
  type: 'ToggleExpression',
  file: 'EXP - Hair OFF.exp3.json',
};
const SQUEEZE: TwitchBonkModelHotkey = {
  id: '5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a5a',
  name: 'INTERACT - Squeeze',
  type: 'ToggleExpression',
  file: 'INTERACT - Squeeze.exp3.json',
};
const PAT: TwitchBonkModelHotkey = {
  id: '95a039be1f72460c898e426fe7818a12',
  name: 'Anim Head Pat',
  type: 'TriggerAnimation',
  file: 'Anim Head Pat.motion3.json',
};
const SHAKE: TwitchBonkModelHotkey = {
  id: 'ffcf66d18fb44cefb50bc8dcd9fd2fa3',
  name: 'Anim Shake',
  type: 'TriggerAnimation',
  file: 'Anim Shake.motion3.json',
};
const RELOAD: TwitchBonkModelHotkey = {
  id: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  name: 'Reload Texture',
  type: 'ReloadTextures',
  file: '',
};
/** An expression hotkey VTube Studio lists without its file: it can only be toggled. */
const GLASSES: TwitchBonkModelHotkey = {
  id: 'cccccccccccccccccccccccccccccccc',
  name: 'Glasses',
  type: 'ToggleExpression',
  file: '',
};
const GIFT: TwitchBonkModelHotkey = {
  id: 'dddddddddddddddddddddddddddddddd',
  name: 'Anim Gift',
  type: 'TriggerAnimation',
  file: 'Anim Gift.motion3.json',
};
const HOTKEYS = [HAIR, SQUEEZE, PAT, SHAKE, RELOAD, GLASSES, GIFT];

const request = (over: Partial<BonkHotkeyRequest> = {}): BonkHotkeyRequest => ({
  hotkey: { id: PAT.id, name: PAT.name },
  kind: 'animation',
  expression: null,
  length: 5,
  source: 'command',
  by: 'Hopper',
  ...over,
});

// Plans, as planBonkHotkey makes them.
const anim = (hotkey: TwitchBonkModelHotkey, length = 5): BonkHotkeyPlan => ({
  action: 'trigger',
  hotkey,
  animation: true,
  length,
});
const press = (hotkey: TwitchBonkModelHotkey): BonkHotkeyPlan => ({
  action: 'trigger',
  hotkey,
  animation: false,
  length: 5,
});
const timed = (hotkey: TwitchBonkModelHotkey, seconds: number): BonkHotkeyPlan => ({
  action: 'timed',
  hotkey,
  file: hotkey.file || null,
  seconds,
});
const turn = (hotkey: TwitchBonkModelHotkey, active: boolean): BonkHotkeyPlan => ({
  action: 'expression',
  hotkey,
  file: hotkey.file,
  active,
});
const toggle = (hotkey: TwitchBonkModelHotkey, active: boolean): BonkHotkeyPlan => ({
  action: 'toggle',
  hotkey,
  active,
});

describe('parseVtsHotkeys', () => {
  it('reads VTube Studio’s hotkey list, dropping broken entries', () => {
    expect(
      parseVtsHotkeys({
        modelLoaded: true,
        availableHotkeys: [
          {
            name: 'Anim Head Pat',
            type: 'TriggerAnimation',
            description: 'Plays an animation',
            file: 'Anim Head Pat.motion3.json',
            hotkeyID: PAT.id,
            keyCombination: ['A', 'N2'],
            onScreenButtonID: -1,
          },
          { name: 'No id', type: 'TriggerAnimation' },
          'junk',
          null,
        ],
      }),
    ).toEqual([PAT]);
    expect(parseVtsHotkeys({})).toEqual([]);
    expect(parseVtsHotkeys({ availableHotkeys: 'nope' })).toEqual([]);
  });

  it('keeps hotkeys past the 200 the heartbeat reports', () => {
    const availableHotkeys = Array.from({ length: 250 }, (_, i) => ({
      hotkeyID: i.toString(16).padStart(32, '0'),
      name: `Hotkey ${i}`,
      type: 'ToggleExpression',
      file: '',
    }));
    expect(parseVtsHotkeys({ availableHotkeys })).toHaveLength(250);
  });
});

describe('bonkHotkeysForReport', () => {
  it('keeps the list under the byte budget, in order', () => {
    const many = Array.from({ length: 200 }, (_, i) => ({
      id: i.toString(16).padStart(32, '0'),
      name: `Hotkey number ${i} with a long name`.padEnd(64, '.'),
      type: 'ToggleExpression',
      file: `Hotkey ${i}.exp3.json`,
    }));
    const { hotkeys: kept, truncated } = bonkHotkeysForReport(many, 5_000);
    expect(kept.length).toBeGreaterThan(10);
    expect(kept.length).toBeLessThan(200);
    expect(truncated).toBe(true);
    expect(JSON.stringify(kept).length).toBeLessThanOrEqual(5_000);
    expect(kept[0]).toEqual(many[0]);
    expect(bonkHotkeysForReport(HOTKEYS)).toEqual({ hotkeys: HOTKEYS, truncated: false });
  });

  it('also cuts at the shared hotkey cap and says so', () => {
    const many = Array.from({ length: 250 }, (_, i) => ({
      id: i.toString(16).padStart(32, '0'),
      name: `H${i}`,
      type: '',
      file: '',
    }));
    const report = bonkHotkeysForReport(many, 1_000_000);
    expect(report.hotkeys).toHaveLength(200);
    expect(report.truncated).toBe(true);
  });
});

describe('readBonkHotkeyEvent', () => {
  it('reads a hotkey event defensively', () => {
    expect(
      readBonkHotkeyEvent({
        type: 'hotkey',
        hotkey: { id: HAIR.id, name: ' EXP - Hair OFF ' },
        kind: 'expression',
        expression: { mode: 'timed', seconds: 9999 },
        length: 5,
        source: 'command',
        by: 'Hopper',
      }),
    ).toEqual({
      hotkey: { id: HAIR.id, name: 'EXP - Hair OFF' },
      kind: 'expression',
      expression: { mode: 'timed', seconds: 600 },
      length: 5,
      source: 'command',
      by: 'Hopper',
    });
    // Unknown kinds just press it; unknown modes switch back after 15 s (TWITCH_MODEL_EXPRESSION_SECONDS).
    expect(readBonkHotkeyEvent({ hotkey: { name: 'x' }, kind: 'dance' })).toMatchObject({
      kind: 'other',
      expression: null,
    });
    expect(
      readBonkHotkeyEvent({
        hotkey: { name: 'x' },
        kind: 'expression',
        expression: { mode: 'zap' },
      }),
    ).toMatchObject({ expression: { mode: 'timed', seconds: 15 } });
    expect(readBonkHotkeyEvent({ hotkey: { id: '', name: '  ' } })).toBeNull();
    expect(readBonkHotkeyEvent({ hotkey: 'Anim Shake' })).toBeNull();
    expect(readBonkHotkeyEvent(null)).toBeNull();
  });

  it('keeps the length in 0.5–60 s, and an old event without one gets the known length or 5 s', () => {
    const length = (event: Record<string, unknown>) =>
      readBonkHotkeyEvent({ hotkey: { name: 'Anim Shake' }, kind: 'animation', ...event })?.length;
    expect(length({ length: 7.967 })).toBe(7.967);
    expect(length({ length: 9999 })).toBe(60);
    expect(length({ length: 0.01 })).toBe(0.5);
    expect(length({ length: Number.NaN })).toBe(8);
    expect(length({})).toBe(8);
    expect(length({ length: '9' })).toBe(8);
    expect(readBonkHotkeyEvent({ hotkey: { name: 'Anim Wave' }, kind: 'animation' })?.length).toBe(5);
  });
});

describe('planBonkHotkey', () => {
  it('finds the hotkey by id, then by name (a re-imported model has new ids)', () => {
    expect(planBonkHotkey(request(), HOTKEYS)).toEqual(anim(PAT, 5));
    expect(
      planBonkHotkey(request({ hotkey: { id: 'f'.repeat(32), name: 'anim head pat' } }), HOTKEYS),
    ).toEqual(anim(PAT, 5));
    expect(planBonkHotkey(request({ hotkey: { id: '', name: 'Anim Wave' } }), HOTKEYS)).toEqual({
      action: 'skip',
      reason: 'The loaded model has no hotkey “Anim Wave”.',
    });
  });

  it('plays animations for their length, and presses anything else', () => {
    expect(planBonkHotkey(request({ hotkey: { id: SHAKE.id, name: '' }, length: 8 }), HOTKEYS)).toEqual(
      anim(SHAKE, 8),
    );
    // "Other" on an animation hotkey still holds the queue while it plays.
    expect(planBonkHotkey(request({ kind: 'other', length: 4.5 }), HOTKEYS)).toEqual(anim(PAT, 4.5));
    expect(
      planBonkHotkey(request({ hotkey: { id: RELOAD.id, name: RELOAD.name }, kind: 'other' }), HOTKEYS),
    ).toEqual(press(RELOAD));
  });

  it('switches expressions the way the action asks; a toggle flips (decided by the runner)', () => {
    const hair = (mode: 'toggle' | 'on' | 'off' | 'timed') =>
      planBonkHotkey(
        request({
          hotkey: { id: HAIR.id, name: HAIR.name },
          kind: 'expression',
          expression: { mode, seconds: 30 },
        }),
        HOTKEYS,
      );
    expect(hair('toggle')).toEqual({ ...turn(HAIR, true), flip: true });
    expect(hair('on')).toEqual(turn(HAIR, true));
    expect(hair('off')).toEqual(turn(HAIR, false));
    expect(hair('timed')).toEqual(timed(HAIR, 30));
  });

  it('can only press an expression without an expression file', () => {
    const glasses = (mode: 'toggle' | 'on' | 'off' | 'timed') =>
      planBonkHotkey(
        request({
          hotkey: { id: GLASSES.id, name: GLASSES.name },
          kind: 'expression',
          expression: { mode, seconds: 5 },
        }),
        HOTKEYS,
      );
    expect(glasses('toggle')).toEqual({ ...toggle(GLASSES, true), flip: true });
    expect(glasses('on')).toEqual(toggle(GLASSES, true));
    expect(glasses('off')).toEqual(toggle(GLASSES, false));
    expect(glasses('timed')).toEqual({ action: 'timed', hotkey: GLASSES, file: null, seconds: 5 });
  });

  it('never presses an expression hotkey as a bare toggle: INTERACT ones switch off after 3 s', () => {
    for (const kind of ['other', 'animation'] as const) {
      expect(
        planBonkHotkey(request({ hotkey: { id: '', name: 'INTERACT - Squeeze' }, kind }), HOTKEYS),
      ).toEqual(timed(SQUEEZE, 3));
      expect(planBonkHotkey(request({ hotkey: { id: HAIR.id, name: '' }, kind }), HOTKEYS)).toEqual(
        timed(HAIR, 15),
      );
    }
  });
});

describe('bonkPlanBlocks', () => {
  it('holds the queue for animations and timed expressions of up to 10 s', () => {
    expect(bonkPlanBlocks(anim(PAT) as never)).toBe(true);
    expect(bonkPlanBlocks(press(RELOAD) as never)).toBe(false);
    expect(bonkPlanBlocks(timed(SQUEEZE, 3) as never)).toBe(true);
    expect(bonkPlanBlocks(timed(SQUEEZE, 10) as never)).toBe(true);
    expect(bonkPlanBlocks(timed(HAIR, 11) as never)).toBe(false);
    // Hair off at its default 15 s runs alongside what comes next, as it did at
    // 30 s (the line was 15 s then: a timed action set to 11–15 s now runs alongside too).
    expect(BONK_TIMED_BLOCKING_MAX_SECONDS).toBe(10);
    expect(TWITCH_MODEL_EXPRESSION_SECONDS).toBe(15);
    expect(bonkPlanBlocks(timed(HAIR, 15) as never)).toBe(false);
    expect(bonkPlanBlocks(timed(HAIR, TWITCH_MODEL_EXPRESSION_SECONDS) as never)).toBe(false);
    expect(bonkPlanBlocks(turn(HAIR, true) as never)).toBe(false);
    expect(bonkPlanBlocks(toggle(GLASSES, true) as never)).toBe(false);
  });
});

describe('bonkHotkeyModelStep', () => {
  const H4 = 'type-h4-model-id';
  const running = { modelId: H4, paused: false };
  const away = { modelId: H4, paused: true };

  it('only pauses on a disconnect, and resumes when the same model is back', () => {
    // The socket drops (connecting / authorizing / offline).
    expect(bonkHotkeyModelStep(running, { connected: false, modelId: null })).toBe('pause');
    expect(bonkHotkeyModelStep(away, { connected: false, modelId: null })).toBe('none');
    // Logged in again, the model not read yet: still waiting.
    expect(bonkHotkeyModelStep(away, { connected: true, modelId: null })).toBe('none');
    // The same model: carry on.
    expect(bonkHotkeyModelStep(away, { connected: true, modelId: H4 })).toBe('resume');
    expect(bonkHotkeyModelStep(running, { connected: true, modelId: H4 })).toBe('none');
  });

  it('resets on a real model change or an unload', () => {
    expect(bonkHotkeyModelStep(away, { connected: true, modelId: 'other' })).toBe('reset');
    expect(bonkHotkeyModelStep(running, { connected: true, modelId: 'other' })).toBe('reset');
    // Unloaded in VTube Studio while connected.
    expect(bonkHotkeyModelStep(running, { connected: true, modelId: null })).toBe('reset');
    expect(bonkHotkeyModelStep({ modelId: null, paused: false }, { connected: true, modelId: null })).toBe(
      'none',
    );
    // The first model after the page loads.
    expect(bonkHotkeyModelStep({ modelId: null, paused: true }, { connected: true, modelId: H4 })).toBe('reset');
  });
});

describe('kept timed expressions', () => {
  const entry = (over: Partial<BonkTimedExpression> = {}): BonkTimedExpression => ({
    modelId: 'h4',
    hotkeyId: HAIR.id,
    name: HAIR.name,
    file: HAIR.file,
    offAt: 1_000,
    ...over,
  });

  it('reads what storage holds defensively', () => {
    expect(parseBonkTimedExpressions(null)).toEqual([]);
    expect(parseBonkTimedExpressions('')).toEqual([]);
    expect(parseBonkTimedExpressions('{not json')).toEqual([]);
    expect(parseBonkTimedExpressions('{"modelId":"h4"}')).toEqual([]);
    expect(
      parseBonkTimedExpressions(
        JSON.stringify([
          entry(),
          null,
          'x',
          { ...entry(), modelId: '' },
          { ...entry(), hotkeyId: 7 },
          { ...entry(), offAt: 'soon' },
          // Not an expression file: it can only be toggled.
          { ...entry({ hotkeyId: GLASSES.id, name: 'Glasses' }), file: 'Glasses.motion3.json' },
          // No name: goes by its id.
          { ...entry({ hotkeyId: SQUEEZE.id }), name: undefined },
        ]),
      ),
    ).toEqual([
      entry(),
      entry({ hotkeyId: GLASSES.id, name: 'Glasses', file: null }),
      entry({ hotkeyId: SQUEEZE.id, name: SQUEEZE.id }),
    ]);
    // A hotkey listed twice keeps its last entry; at most BONK_TIMED_KEPT_MAX are kept.
    expect(parseBonkTimedExpressions(JSON.stringify([entry(), entry({ offAt: 2_000 })]))).toEqual([
      entry({ offAt: 2_000 }),
    ]);
    const many = Array.from({ length: BONK_TIMED_KEPT_MAX + 5 }, (_, i) => entry({ hotkeyId: `k${i}` }));
    const parsed = parseBonkTimedExpressions(JSON.stringify(many));
    expect(parsed).toHaveLength(BONK_TIMED_KEPT_MAX);
    expect(parsed[0]?.hotkeyId).toBe('k5');
  });

  it('writes nothing when there’s nothing to keep, and reads back what it wrote', () => {
    expect(serializeBonkTimedExpressions([])).toBeNull();
    const list = [entry(), entry({ hotkeyId: GLASSES.id, name: 'Glasses', file: null })];
    expect(parseBonkTimedExpressions(serializeBonkTimedExpressions(list))).toEqual(list);
  });

  it('merges a change into what’s stored: put replaces the same hotkey, drop removes', () => {
    const stored = [entry(), entry({ hotkeyId: SQUEEZE.id }), entry({ modelId: 'other' })];
    expect(mergeBonkTimedExpressions(stored, { put: [entry({ offAt: 9_000 })] })).toEqual([
      entry({ hotkeyId: SQUEEZE.id }),
      entry({ modelId: 'other' }),
      entry({ offAt: 9_000 }),
    ]);
    expect(mergeBonkTimedExpressions(stored, { drop: (kept) => kept.modelId !== 'h4' })).toEqual([
      entry(),
      entry({ hotkeyId: SQUEEZE.id }),
    ]);
    expect(mergeBonkTimedExpressions(stored, {})).toEqual(stored);
  });

  it('keys storage per overlay link, without the link’s key in it', () => {
    const key = bonkTimedStorageKey('/api/overlay/bonk/secret-key-1');
    expect(key).toMatch(/^refx-bonk:timed-expressions:[0-9a-f]{8}$/);
    expect(key).not.toContain('secret');
    expect(bonkTimedStorageKey('/api/overlay/bonk/secret-key-1')).toBe(key);
    expect(bonkTimedStorageKey('/api/overlay/bonk/secret-key-2')).not.toBe(key);
  });

  it('finds the expression a toggle-only hotkey switches by its name, only when exactly one matches', () => {
    const states = [
      { name: 'Hair OFF', file: 'Hair OFF.exp3.json', active: true },
      { name: 'Glasses', file: 'glasses_on.exp3.json', active: false },
      { name: 'Blush', file: 'Blush.exp3.json', active: false },
      { name: 'Blush 2', file: 'blush-2.exp3.json', active: false },
    ];
    // Its name, or what follows the "EXP - " prefix, ignoring case and punctuation.
    expect(bonkExpressionForHotkey('EXP - Hair OFF', states)).toBe(states[0]);
    expect(bonkExpressionForHotkey('hair_off', states)).toBe(states[0]);
    expect(bonkExpressionForHotkey('Glasses', states)).toBe(states[1]);
    expect(bonkExpressionForHotkey('Glasses On', states)).toBe(states[1]);
    expect(bonkExpressionForHotkey('Blush 2', states)).toBe(states[3]);
    // No match, or two: no guess.
    expect(bonkExpressionForHotkey('Hat', states)).toBeNull();
    expect(bonkExpressionForHotkey('', states)).toBeNull();
    expect(
      bonkExpressionForHotkey('Hair OFF', [...states, { name: 'EXP - Hair OFF', file: 'hair off.exp3.json', active: false }]),
    ).toBeNull();
  });
});

describe('BonkHotkeyRunner', () => {
  const NAMES = new Map(HOTKEYS.map((hotkey) => [hotkey.id, hotkey.name]));
  const short = (file: string) => file.replace(/\.exp3\.json$/, '');

  let sent: string[];
  /** "<ms since start> <what>", for checking when each went out. */
  let timeline: string[];
  let fail: boolean;
  /** Switch-offs still to fail (VTube Studio timing out on them). */
  let failOffs: number;
  /** Switch-offs by file asked for, sent or not. */
  let offTries: number;
  let logs: string[];
  let active: string[];
  let start: number;
  let runner: BonkHotkeyRunner;
  let driver: ConstructorParameters<typeof BonkHotkeyRunner>[0];

  const record = (what: string) => {
    sent.push(what);
    timeline.push(`${Date.now() - start} ${what}`);
  };

  beforeEach(() => {
    vi.useFakeTimers();
    start = Date.now();
    sent = [];
    timeline = [];
    fail = false;
    failOffs = 0;
    offTries = 0;
    logs = [];
    active = [];
    driver = {
      trigger: async (id) => {
        if (fail) throw new Error('VTube Studio refused');
        record(`press ${NAMES.get(id) ?? id}`);
      },
      setExpression: async (file, on) => {
        if (!on) offTries += 1;
        if (!on && failOffs > 0) {
          failOffs -= 1;
          throw new Error('Request timed out');
        }
        if (fail) throw new Error('VTube Studio refused');
        record(`${short(file)} ${on ? 'on' : 'off'}`);
      },
      activeExpressions: async () => active,
      log: (message) => logs.push(message),
    };
    runner = new BonkHotkeyRunner(driver);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('toggle actions', () => {
    const flipHair = (): BonkHotkeyPlan => ({ ...turn(HAIR, true), flip: true }) as BonkHotkeyPlan;
    it('switch on when off, off when on, and on again', async () => {
      expect(runner.run(flipHair())).toBe(true);
      await vi.advanceTimersByTimeAsync(2_000);
      expect(runner.run(flipHair())).toBe(true);
      await vi.advanceTimersByTimeAsync(2_000);
      expect(runner.run(flipHair())).toBe(true);
      await vi.advanceTimersByTimeAsync(2_000);
      expect(sent).toEqual(['EXP - Hair OFF on', 'EXP - Hair OFF off', 'EXP - Hair OFF on']);
    });
  });

  describe('one at a time', () => {
    it('plays animations one after another, each for its length, with a short gap', async () => {
      expect(runner.run(anim(PAT, 5))).toBe(true);
      expect(runner.run(anim(SHAKE, 8))).toBe(true);
      expect(runner.waiting).toBe(1);
      expect(runner.busy).toBe(true);
      await vi.advanceTimersByTimeAsync(20_000);
      expect(timeline).toEqual([
        '0 press Anim Head Pat',
        `${5_000 + BONK_ACTION_GAP_MS} press Anim Shake`,
      ]);
      expect(runner.waiting).toBe(0);
      expect(runner.busy).toBe(false);
    });

    it('starts straight away again once the queue is idle', async () => {
      runner.run(anim(PAT, 5));
      await vi.advanceTimersByTimeAsync(10_000);
      runner.run(anim(SHAKE, 8));
      await vi.advanceTimersByTimeAsync(1);
      expect(timeline).toEqual(['0 press Anim Head Pat', '10000 press Anim Shake']);
    });

    it('never queues an animation twice while it plays or waits', async () => {
      expect(runner.run(anim(PAT))).toBe(true);
      expect(runner.run(anim(PAT))).toBe(false);
      expect(logs.at(-1)).toBe('Skipped “Anim Head Pat”: it’s still playing.');
      expect(runner.run(anim(SHAKE, 8))).toBe(true);
      expect(runner.run(anim(SHAKE, 8))).toBe(false);
      expect(logs.at(-1)).toBe('Skipped “Anim Shake”: already waiting its turn.');
      // Pat is done and Shake is playing: Pat may wait again.
      await vi.advanceTimersByTimeAsync(5_400);
      expect(runner.run(anim(PAT))).toBe(true);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(sent).toEqual(['press Anim Head Pat', 'press Anim Shake', 'press Anim Head Pat']);
    });

    it(`keeps at most ${BONK_ACTION_QUEUE_MAX} waiting and drops the rest`, async () => {
      const many = Array.from({ length: BONK_ACTION_QUEUE_MAX + 3 }, (_, i) => ({
        ...PAT,
        id: i.toString(16).padStart(32, '0'),
        name: `Anim ${i}`,
      }));
      const accepted = many.map((hotkey) => runner.run(anim(hotkey, 1)));
      // One plays, twelve wait, two are dropped.
      expect(accepted.filter(Boolean)).toHaveLength(BONK_ACTION_QUEUE_MAX + 1);
      expect(runner.waiting).toBe(BONK_ACTION_QUEUE_MAX);
      expect(logs.at(-1)).toBe(`Skipped “Anim 14”: ${BONK_ACTION_QUEUE_MAX} model actions are already waiting.`);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(sent).toHaveLength(BONK_ACTION_QUEUE_MAX + 1);
      expect(runner.waiting).toBe(0);
    });

    it('holds the queue for a short timed expression until it’s switched back off', async () => {
      runner.run(timed(SQUEEZE, 3));
      runner.run(anim(PAT));
      await vi.advanceTimersByTimeAsync(10_000);
      expect(timeline).toEqual([
        '0 INTERACT - Squeeze on',
        '3000 INTERACT - Squeeze off',
        `${3_000 + BONK_ACTION_GAP_MS} press Anim Head Pat`,
      ]);
    });

    it('a squeeze while an animation plays waits for it, then switches itself off', async () => {
      runner.run(anim(SHAKE, 8));
      runner.run(timed(SQUEEZE, 3));
      await vi.advanceTimersByTimeAsync(20_000);
      expect(timeline).toEqual([
        '0 press Anim Shake',
        `${8_000 + BONK_ACTION_GAP_MS} INTERACT - Squeeze on`,
        `${11_000 + BONK_ACTION_GAP_MS} INTERACT - Squeeze off`,
      ]);
      expect(runner.timedCount).toBe(0);
    });

    it('lets quick actions and long timed expressions run alongside the next one', async () => {
      runner.run(timed(HAIR, 30));
      runner.run(turn(SQUEEZE, true));
      runner.run(press(RELOAD));
      runner.run(anim(PAT));
      await vi.advanceTimersByTimeAsync(40_000);
      expect(timeline).toEqual([
        '0 EXP - Hair OFF on',
        `${BONK_ACTION_SHORT_MS} INTERACT - Squeeze on`,
        `${BONK_ACTION_SHORT_MS * 2} press Reload Texture`,
        `${BONK_ACTION_SHORT_MS * 3} press Anim Head Pat`,
        '30000 EXP - Hair OFF off',
      ]);
    });

    it('doesn’t press another hotkey twice within its moment', async () => {
      expect(runner.run(press(RELOAD))).toBe(true);
      expect(runner.run(press(RELOAD))).toBe(false);
      await vi.advanceTimersByTimeAsync(BONK_ACTION_SHORT_MS + 10);
      expect(runner.run(press(RELOAD))).toBe(true);
      await vi.advanceTimersByTimeAsync(10);
      expect(sent).toEqual(['press Reload Texture', 'press Reload Texture']);
    });
  });

  describe('never stacking the same expression', () => {
    it('a repeat while it’s on only restarts the clock', async () => {
      runner.run(timed(HAIR, 30));
      await vi.advanceTimersByTimeAsync(20_000);
      expect(runner.run(timed(HAIR, 30))).toBe(true);
      expect(logs.at(-1)).toBe('“EXP - Hair OFF” stays on for another 30s.');
      await vi.advanceTimersByTimeAsync(20_000);
      // 40 s after the first, but only 20 s after the repeat; switched on once.
      expect(sent).toEqual(['EXP - Hair OFF on']);
      await vi.advanceTimersByTimeAsync(10_500);
      expect(sent).toEqual(['EXP - Hair OFF on', 'EXP - Hair OFF off']);
      expect(runner.timedCount).toBe(0);
    });

    it('a repeated squeeze keeps it on longer (and the queue waits for it)', async () => {
      runner.run(timed(SQUEEZE, 3));
      runner.run(anim(PAT));
      await vi.advanceTimersByTimeAsync(2_000);
      expect(runner.run(timed(SQUEEZE, 3))).toBe(true);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(timeline).toEqual([
        '0 INTERACT - Squeeze on',
        '5000 INTERACT - Squeeze off',
        `${5_000 + BONK_ACTION_GAP_MS} press Anim Head Pat`,
      ]);
    });

    it('a timed expression waiting twice is one, with the longer clock', async () => {
      runner.run(anim(PAT, 5));
      expect(runner.run(timed(SQUEEZE, 3))).toBe(true);
      expect(runner.run(timed(SQUEEZE, 5))).toBe(true);
      expect(runner.run(timed(SQUEEZE, 2))).toBe(true);
      expect(runner.waiting).toBe(1);
      await vi.advanceTimersByTimeAsync(20_000);
      expect(timeline).toEqual([
        '0 press Anim Head Pat',
        `${5_000 + BONK_ACTION_GAP_MS} INTERACT - Squeeze on`,
        `${10_000 + BONK_ACTION_GAP_MS} INTERACT - Squeeze off`,
      ]);
    });

    it('a timed one queued behind its own “on” is skipped when its turn comes', async () => {
      runner.run(anim(PAT));
      runner.run(turn(HAIR, true));
      runner.run(timed(HAIR, 10));
      await vi.advanceTimersByTimeAsync(60_000);
      expect(sent).toEqual(['press Anim Head Pat', 'EXP - Hair OFF on']);
      expect(logs).toContain('Skipped “EXP - Hair OFF”: it’s already on.');
    });

    it('switching on one already on does nothing; off switches it off', async () => {
      runner.run(turn(HAIR, true));
      await vi.advanceTimersByTimeAsync(1_000);
      expect(runner.run(turn(HAIR, true))).toBe(false);
      expect(runner.run(timed(HAIR, 30))).toBe(false);
      expect(logs.at(-1)).toBe('Skipped “EXP - Hair OFF”: it’s already on.');
      expect(runner.run(turn(HAIR, false))).toBe(true);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(runner.run(turn(HAIR, true))).toBe(true);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(sent).toEqual(['EXP - Hair OFF on', 'EXP - Hair OFF off', 'EXP - Hair OFF on']);
    });

    it('“on” then “off” both waiting go out in order', async () => {
      runner.run(anim(PAT));
      runner.run(turn(HAIR, true));
      runner.run(turn(HAIR, false));
      expect(runner.waiting).toBe(2);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(sent).toEqual(['press Anim Head Pat', 'EXP - Hair OFF on', 'EXP - Hair OFF off']);
    });

    it('switching it off ends its clock', async () => {
      runner.run(timed(HAIR, 30));
      await vi.advanceTimersByTimeAsync(1_000);
      runner.run(turn(HAIR, false));
      await vi.advanceTimersByTimeAsync(60_000);
      expect(sent).toEqual(['EXP - Hair OFF on', 'EXP - Hair OFF off']);
      expect(runner.timedCount).toBe(0);
    });

    it('presses a toggle-only expression once to switch it on and once to switch it off', async () => {
      expect(runner.run(toggle(GLASSES, true))).toBe(true);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(runner.run(toggle(GLASSES, true))).toBe(false);
      runner.run(toggle(GLASSES, false));
      await vi.advanceTimersByTimeAsync(1_000);
      // Already off: pressing it would switch it on again.
      runner.run(toggle(GLASSES, false));
      await vi.advanceTimersByTimeAsync(1_000);
      expect(sent).toEqual(['press Glasses', 'press Glasses']);
      expect(logs.at(-1)).toBe('Skipped “Glasses”: it’s already off.');
    });

    it('without a file, presses twice, and a repeat in between only restarts the clock', async () => {
      runner.run(timed(GLASSES, 10));
      await vi.advanceTimersByTimeAsync(5_000);
      expect(runner.run(timed(GLASSES, 10))).toBe(true);
      await vi.advanceTimersByTimeAsync(8_000);
      expect(sent).toEqual(['press Glasses']);
      await vi.advanceTimersByTimeAsync(3_000);
      expect(sent).toEqual(['press Glasses', 'press Glasses']);
    });
  });

  describe('model changes and closing', () => {
    it('forgets the queue and the timers when the model changes', async () => {
      runner.run(timed(HAIR, 30));
      runner.run(anim(PAT));
      runner.run(anim(SHAKE, 8));
      await vi.advanceTimersByTimeAsync(1_000);
      expect(sent).toEqual(['EXP - Hair OFF on', 'press Anim Head Pat']);
      runner.reset();
      expect(runner.waiting).toBe(0);
      expect(runner.busy).toBe(false);
      // Nothing of the old model's goes out, and the new one starts at once.
      runner.run(anim(PAT));
      await vi.advanceTimersByTimeAsync(1);
      expect(sent).toEqual(['EXP - Hair OFF on', 'press Anim Head Pat', 'press Anim Head Pat']);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(sent).toHaveLength(3);
    });

    it('switches timed expressions off as the page closes, and forgets the rest', async () => {
      runner.run(timed(HAIR, 30));
      runner.run(anim(PAT));
      runner.run(anim(SHAKE, 8));
      await vi.advanceTimersByTimeAsync(1_000);
      runner.switchOffNow();
      await vi.advanceTimersByTimeAsync(1);
      expect(sent).toEqual(['EXP - Hair OFF on', 'press Anim Head Pat', 'EXP - Hair OFF off']);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(sent).toHaveLength(3);
      expect(runner.waiting).toBe(0);
    });
  });

  describe('reconnecting', () => {
    it('keeps a timed expression’s clock through a short disconnect, and switches it off once back', async () => {
      runner.run(timed(HAIR, 30));
      await vi.advanceTimersByTimeAsync(10_000);
      // The socket drops for a moment (a VTube Studio hitch, a port change…).
      runner.pause();
      expect(runner.paused).toBe(true);
      expect(runner.timedCount).toBe(1);
      // New actions wait for VTube Studio, not in a queue.
      expect(runner.run(anim(PAT))).toBe(false);
      // The clock comes due while it's away: nothing can be sent yet.
      await vi.advanceTimersByTimeAsync(25_000);
      expect(sent).toEqual(['EXP - Hair OFF on']);
      expect(runner.offsWaiting).toBe(1);
      // The same model is back: the switch-off goes out.
      runner.resume();
      await vi.advanceTimersByTimeAsync(100);
      expect(sent).toEqual(['EXP - Hair OFF on', 'EXP - Hair OFF off']);
      expect(runner.offsWaiting).toBe(0);
    });

    it('resumes a clock that hasn’t come due yet as normal', async () => {
      runner.run(timed(HAIR, 30));
      await vi.advanceTimersByTimeAsync(10_000);
      runner.pause();
      await vi.advanceTimersByTimeAsync(2_000);
      runner.resume();
      await vi.advanceTimersByTimeAsync(17_000);
      expect(sent).toEqual(['EXP - Hair OFF on']);
      await vi.advanceTimersByTimeAsync(1_500);
      expect(sent).toEqual(['EXP - Hair OFF on', 'EXP - Hair OFF off']);
    });

    it('drops actions still waiting when VTube Studio goes, and stops holding the queue', async () => {
      runner.run(anim(PAT));
      runner.run(anim(SHAKE, 8));
      runner.pause();
      expect(runner.waiting).toBe(0);
      await vi.advanceTimersByTimeAsync(1_000);
      runner.resume();
      // Pat's five seconds aren't up, but the queue is free.
      runner.run(anim(GIFT, 4.5));
      await vi.advanceTimersByTimeAsync(1);
      expect(sent).toEqual(['press Anim Head Pat', 'press Anim Gift']);
    });

    it('a short timed expression cut off by a disconnect still switches off once back', async () => {
      runner.run(timed(SQUEEZE, 3));
      runner.run(anim(PAT));
      await vi.advanceTimersByTimeAsync(1_000);
      runner.pause();
      await vi.advanceTimersByTimeAsync(5_000);
      runner.resume();
      await vi.advanceTimersByTimeAsync(100);
      // Pat was dropped with the disconnect.
      expect(sent).toEqual(['INTERACT - Squeeze on', 'INTERACT - Squeeze off']);
    });

    it('tries a switch-off again when the connection went while it was on its way', async () => {
      let drop: ((error: Error) => void) | null = null;
      const calls: string[] = [];
      const flaky = new BonkHotkeyRunner({
        trigger: async () => {},
        setExpression: (file, on) => {
          calls.push(`${short(file)} ${on ? 'on' : 'off'}`);
          // The first switch-off hangs until the socket closes, like a real request.
          if (!on && !drop) return new Promise((_, reject) => (drop = reject));
          return Promise.resolve();
        },
      });
      flaky.run(timed(HAIR, 30));
      await vi.advanceTimersByTimeAsync(30_100);
      expect(calls).toEqual(['EXP - Hair OFF on', 'EXP - Hair OFF off']);
      // The socket closes: the client pauses the runner, then the request fails.
      flaky.pause();
      drop!(new Error('Lost the connection to VTube Studio.'));
      await vi.advanceTimersByTimeAsync(1_000);
      expect(calls).toHaveLength(2);
      expect(flaky.offsWaiting).toBe(1);
      flaky.resume();
      await vi.advanceTimersByTimeAsync(100);
      expect(calls).toEqual(['EXP - Hair OFF on', 'EXP - Hair OFF off', 'EXP - Hair OFF off']);
      expect(flaky.offsWaiting).toBe(0);
    });

    it('doesn’t press a toggle switch-off twice when the connection went mid-way', async () => {
      let drop: ((error: Error) => void) | null = null;
      let presses = 0;
      const flaky = new BonkHotkeyRunner({
        trigger: () => {
          presses += 1;
          if (presses === 2) return new Promise((_, reject) => (drop = reject));
          return Promise.resolve();
        },
        setExpression: async () => {},
      });
      flaky.run(timed(GLASSES, 10));
      await vi.advanceTimersByTimeAsync(10_100);
      flaky.pause();
      drop!(new Error('Lost the connection to VTube Studio.'));
      await vi.advanceTimersByTimeAsync(100);
      flaky.resume();
      await vi.advanceTimersByTimeAsync(100);
      // It may have got through; a second press would switch it back on.
      expect(presses).toBe(2);
    });

    it('a model change while away forgets the old model’s timers', async () => {
      runner.run(timed(HAIR, 30));
      await vi.advanceTimersByTimeAsync(100);
      runner.pause();
      await vi.advanceTimersByTimeAsync(40_000);
      runner.reset();
      expect(runner.paused).toBe(false);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(sent).toEqual(['EXP - Hair OFF on']);
    });

    it('switches off what came due while away as the page closes', async () => {
      runner.run(timed(HAIR, 30));
      await vi.advanceTimersByTimeAsync(100);
      runner.pause();
      await vi.advanceTimersByTimeAsync(40_000);
      runner.switchOffNow();
      await vi.advanceTimersByTimeAsync(1);
      expect(sent).toEqual(['EXP - Hair OFF on', 'EXP - Hair OFF off']);
      expect(runner.offsWaiting).toBe(0);
    });
  });

  describe('resetModel', () => {
    it('clears the queue and the clocks and switches every expression off', async () => {
      runner.run(timed(HAIR, 30));
      runner.run(toggle(GLASSES, true));
      runner.run(anim(PAT));
      runner.run(anim(SHAKE, 8));
      await vi.advanceTimersByTimeAsync(2_000);
      expect(sent).toEqual(['EXP - Hair OFF on', 'press Glasses', 'press Anim Head Pat']);
      // VTube Studio says what's on (the squeeze was switched on by hand).
      active = [HAIR.file, SQUEEZE.file];
      sent = [];
      await runner.resetModel();
      expect(sent).toEqual(['press Glasses', 'EXP - Hair OFF off', 'INTERACT - Squeeze off']);
      expect(runner.waiting).toBe(0);
      expect(runner.timedCount).toBe(0);
      expect(logs.at(-1)).toBe('Reset the model: switched 3 expressions off and cleared the queue.');
      await vi.advanceTimersByTimeAsync(60_000);
      // Shake never plays, and Hair isn't switched off a second time.
      expect(sent).toHaveLength(3);
      // The queue is free again.
      runner.run(anim(SHAKE, 8));
      await vi.advanceTimersByTimeAsync(1);
      expect(sent.at(-1)).toBe('press Anim Shake');
    });

    it('holds actions that come in meanwhile until it’s done', async () => {
      let release: ((files: string[]) => void) | null = null;
      const calls: string[] = [];
      const slow = new BonkHotkeyRunner({
        trigger: async (id) => void calls.push(`press ${NAMES.get(id)}`),
        setExpression: async (file, on) => void calls.push(`${short(file)} ${on ? 'on' : 'off'}`),
        activeExpressions: () => new Promise((resolve) => (release = resolve)),
      });
      const reset = slow.resetModel();
      await vi.advanceTimersByTimeAsync(10);
      expect(slow.run(timed(SQUEEZE, 3))).toBe(true);
      await vi.advanceTimersByTimeAsync(10);
      expect(calls).toEqual([]);
      release!([SQUEEZE.file]);
      await reset;
      await vi.advanceTimersByTimeAsync(10);
      expect(calls).toEqual(['INTERACT - Squeeze off', 'INTERACT - Squeeze on']);
      await vi.advanceTimersByTimeAsync(3_000);
      expect(calls.at(-1)).toBe('INTERACT - Squeeze off');
    });

    it('sends nothing while VTube Studio is away, and carries on when it can’t read the list', async () => {
      runner.run(timed(HAIR, 30));
      await vi.advanceTimersByTimeAsync(100);
      runner.pause();
      await runner.resetModel();
      expect(sent).toEqual(['EXP - Hair OFF on']);
      expect(logs.at(-1)).toBe('Cleared the queue; VTube Studio isn’t connected, so nothing was switched off.');
      runner.resume();

      const broken = new BonkHotkeyRunner({
        trigger: async (id) => void sent.push(`press ${NAMES.get(id)}`),
        setExpression: async () => {},
        activeExpressions: async () => {
          throw new Error('No model loaded.');
        },
        log: (message) => logs.push(message),
      });
      await broken.resetModel();
      expect(logs.at(-1)).toBe('Couldn’t read the model’s expressions: No model loaded.');
      expect(broken.run(anim(PAT))).toBe(true);
      await vi.advanceTimersByTimeAsync(1);
      expect(sent.at(-1)).toBe('press Anim Head Pat');
    });
  });

  describe('kept across a reload', () => {
    const H4 = 'type-h4-model-id';
    let store: BonkTimedStorage & { value: string | null };
    const kept = () => parseBonkTimedExpressions(store.value);
    /** The runner of a (re)loaded page, its model connected. */
    const loaded = (modelId = H4) => {
      const fresh = new BonkHotkeyRunner(driver, { storage: store });
      fresh.reset(modelId);
      return fresh;
    };
    const stored = (...entries: Partial<BonkTimedExpression>[]) => {
      store.value = serializeBonkTimedExpressions(
        entries.map((entry) => ({
          modelId: H4,
          hotkeyId: HAIR.id,
          name: HAIR.name,
          file: HAIR.file,
          offAt: Date.now(),
          ...entry,
        })),
      );
    };

    beforeEach(() => {
      store = {
        value: null,
        read: () => store.value,
        write: (value) => {
          store.value = value;
        },
      };
    });

    it('keeps a timed expression until it’s switched back off, 15 s by default', async () => {
      const hair = planBonkHotkey(request({ hotkey: { id: HAIR.id, name: '' }, kind: 'other' }), HOTKEYS);
      expect(hair).toEqual(timed(HAIR, 15));
      const live = loaded();
      live.run(hair);
      await vi.advanceTimersByTimeAsync(100);
      expect(kept()).toEqual([
        { modelId: H4, hotkeyId: HAIR.id, name: HAIR.name, file: HAIR.file, offAt: start + 15_000 },
      ]);
      // A repeat restarts the clock, kept too.
      await vi.advanceTimersByTimeAsync(4_900);
      live.run(hair);
      expect(kept()[0]?.offAt).toBe(start + 20_000);
      await vi.advanceTimersByTimeAsync(14_900);
      expect(sent).toEqual(['EXP - Hair OFF on']);
      await vi.advanceTimersByTimeAsync(200);
      expect(sent).toEqual(['EXP - Hair OFF on', 'EXP - Hair OFF off']);
      expect(store.value).toBeNull();
    });

    it('switches off at once what came due while the page was away', async () => {
      stored({ offAt: Date.now() - 60_000 }, { hotkeyId: SQUEEZE.id, name: SQUEEZE.name, file: SQUEEZE.file, offAt: Date.now() });
      const live = loaded();
      await vi.advanceTimersByTimeAsync(200);
      expect(sent).toEqual(['EXP - Hair OFF off', 'INTERACT - Squeeze off']);
      expect(store.value).toBeNull();
      expect(logs).toContain('“EXP - Hair OFF” was due to switch back off while the overlay was away; switching it off now.');
      // Nothing more to do; it doesn't count as on.
      expect(live.timedCount).toBe(0);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(sent).toHaveLength(2);
    });

    it('gives one that isn’t due yet its clock back, for the time left', async () => {
      stored({ offAt: Date.now() + 6_000 });
      const live = loaded();
      expect(live.timedCount).toBe(1);
      expect(logs.at(-1)).toBe('“EXP - Hair OFF” switches back off in 6s.');
      // Kept with the time it was stored with (another copy of the overlay may have the same entry).
      expect(kept()).toEqual([expect.objectContaining({ hotkeyId: HAIR.id, offAt: start + 6_000 })]);
      await vi.advanceTimersByTimeAsync(3_000);
      // Never stacks: another Hair off only restarts the clock, nothing is switched on.
      expect(live.run(timed(HAIR, 15))).toBe(true);
      await vi.advanceTimersByTimeAsync(14_900);
      expect(sent).toEqual([]);
      await vi.advanceTimersByTimeAsync(200);
      expect(sent).toEqual(['EXP - Hair OFF off']);
      expect(store.value).toBeNull();
    });

    it('drops what was kept for another model', async () => {
      stored({ modelId: 'another-model', offAt: Date.now() - 1_000 }, { modelId: 'another-model', offAt: Date.now() + 5_000 });
      const live = loaded();
      expect(store.value).toBeNull();
      expect(live.timedCount).toBe(0);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(sent).toEqual([]);

      // And a model change while it's on forgets it.
      live.run(timed(HAIR, 15));
      await vi.advanceTimersByTimeAsync(100);
      expect(kept()).toHaveLength(1);
      live.reset('another-model');
      expect(store.value).toBeNull();
      await vi.advanceTimersByTimeAsync(20_000);
      expect(sent).toEqual(['EXP - Hair OFF on']);
    });

    it('leaves a toggle-only expression alone: VTube Studio can’t say whether it’s on', async () => {
      stored(
        { hotkeyId: GLASSES.id, name: GLASSES.name, file: null, offAt: Date.now() - 1_000 },
        { hotkeyId: 'f'.repeat(32), name: 'Hat', file: null, offAt: Date.now() + 5_000 },
      );
      const live = loaded();
      await vi.advanceTimersByTimeAsync(10_000);
      expect(sent).toEqual([]);
      expect(live.timedCount).toBe(0);
      expect(store.value).toBeNull();
      expect(logs).toContain(
        'Left “Glasses” as it is: it can only be toggled, so there’s no telling whether it’s still on.',
      );
    });

    it('the page closing keeps one by file as overdue, so the next load switches it off again', async () => {
      const live = loaded();
      live.run(timed(HAIR, 15));
      live.run(timed(GLASSES, 15));
      await vi.advanceTimersByTimeAsync(1_000);
      live.switchOffNow();
      await vi.advanceTimersByTimeAsync(1);
      expect(sent).toEqual(['EXP - Hair OFF on', 'press Glasses', 'EXP - Hair OFF off', 'press Glasses']);
      // The toggle-only one isn't kept (a second press would switch it on).
      expect(kept()).toEqual([expect.objectContaining({ hotkeyId: HAIR.id, offAt: Date.now() - 1 })]);
      sent = [];
      loaded();
      await vi.advanceTimersByTimeAsync(100);
      expect(sent).toEqual(['EXP - Hair OFF off']);
      expect(store.value).toBeNull();
    });

    it('forgets what’s kept when it’s switched off on purpose or by Reset model', async () => {
      const live = loaded();
      live.run(timed(HAIR, 15));
      await vi.advanceTimersByTimeAsync(1_000);
      live.run(turn(HAIR, false));
      await vi.advanceTimersByTimeAsync(1_000);
      expect(store.value).toBeNull();
      live.run(timed(HAIR, 15));
      await vi.advanceTimersByTimeAsync(1_000);
      expect(kept()).toHaveLength(1);
      await live.resetModel();
      expect(store.value).toBeNull();
    });

    it('keeps one whose switch-off failed, so the next load tries again', async () => {
      const live = loaded();
      live.run(timed(HAIR, 15));
      await vi.advanceTimersByTimeAsync(1_000);
      fail = true;
      await vi.advanceTimersByTimeAsync(15_000);
      expect(logs.at(-1)).toBe('Couldn’t switch “EXP - Hair OFF” back off (VTube Studio refused); trying again in a moment.');
      // Kept while it's tried again, and after it's given up on.
      expect(kept()).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(BONK_OFF_RETRY_MS * (BONK_OFF_RETRIES + 1));
      expect(logs.at(-1)).toBe('Couldn’t switch it back off: VTube Studio refused');
      expect(kept()).toHaveLength(1);
      fail = false;
      sent = [];
      loaded();
      await vi.advanceTimersByTimeAsync(100);
      expect(sent).toEqual(['EXP - Hair OFF off']);
    });

    it('drops one that came due too long ago, instead of switching it off', async () => {
      stored({ offAt: Date.now() - BONK_TIMED_KEPT_STALE_MS - 1 });
      loaded();
      await vi.advanceTimersByTimeAsync(1_000);
      expect(sent).toEqual([]);
      expect(store.value).toBeNull();
      expect(logs).toContain('Forgot “EXP - Hair OFF”: it was due to switch back off too long ago to still be from then.');
      // Just inside the limit, it's still switched off.
      stored({ offAt: Date.now() - BONK_TIMED_KEPT_STALE_MS + 1_000 });
      loaded();
      await vi.advanceTimersByTimeAsync(100);
      expect(sent).toEqual(['EXP - Hair OFF off']);
    });

    it('goes by a later clock another copy of the overlay kept for the same hotkey', async () => {
      stored({ offAt: Date.now() + 6_000 });
      const live = loaded();
      // The other copy (an OBS source beside a browser preview) restarted it.
      stored({ offAt: Date.now() + 20_000 });
      await vi.advanceTimersByTimeAsync(6_100);
      expect(sent).toEqual([]);
      expect(live.timedCount).toBe(1);
      await vi.advanceTimersByTimeAsync(14_000);
      expect(sent).toEqual(['EXP - Hair OFF off']);
      expect(store.value).toBeNull();
    });

    it('keeps what’s kept while the model is unloaded, and switches it off once it’s back', async () => {
      const live = loaded();
      live.run(timed(HAIR, 15));
      await vi.advanceTimersByTimeAsync(1_000);
      // Unloaded in VTube Studio (connected, no model).
      live.reset(null);
      expect(kept()).toHaveLength(1);
      await vi.advanceTimersByTimeAsync(20_000);
      expect(sent).toEqual(['EXP - Hair OFF on']);
      // The same model loaded again: overdue, so off at once.
      live.reset(H4);
      await vi.advanceTimersByTimeAsync(100);
      expect(sent).toEqual(['EXP - Hair OFF on', 'EXP - Hair OFF off']);
      expect(store.value).toBeNull();
    });

    describe('toggle-only, when VTube Studio lists its expressions', () => {
      let states: { name: string; file: string; active: boolean }[];
      const withStates = (modelId = H4) => {
        const fresh = new BonkHotkeyRunner({ ...driver, expressionStates: async () => states }, { storage: store });
        fresh.reset(modelId);
        return fresh;
      };
      beforeEach(() => {
        states = [{ name: 'Glasses', file: 'Glasses.exp3.json', active: true }];
      });

      it('switches one that came due off by its file, only while it’s on', async () => {
        stored({ hotkeyId: GLASSES.id, name: GLASSES.name, file: null, offAt: Date.now() - 1_000 });
        withStates();
        await vi.advanceTimersByTimeAsync(100);
        // By its file, never a press (which could switch it on).
        expect(sent).toEqual(['Glasses off']);
        expect(store.value).toBeNull();
      });

      it('leaves it alone when it’s off already, or when no expression goes by its name', async () => {
        states = [{ name: 'Glasses', file: 'Glasses.exp3.json', active: false }];
        stored(
          { hotkeyId: GLASSES.id, name: GLASSES.name, file: null, offAt: Date.now() - 1_000 },
          { hotkeyId: 'f'.repeat(32), name: 'Hat', file: null, offAt: Date.now() + 5_000 },
        );
        const live = withStates();
        await vi.advanceTimersByTimeAsync(10_000);
        expect(sent).toEqual([]);
        expect(live.timedCount).toBe(0);
        expect(store.value).toBeNull();
        expect(logs).toContain('“Glasses” is already off.');
        expect(logs).toContain('Left “Hat” as it is: it can only be toggled, so there’s no telling whether it’s still on.');
      });

      it('gives one that’s on and not due yet its clock back, switched off by its file', async () => {
        stored({ hotkeyId: GLASSES.id, name: GLASSES.name, file: null, offAt: Date.now() + 5_000 });
        const live = withStates();
        await vi.advanceTimersByTimeAsync(100);
        expect(live.timedCount).toBe(1);
        expect(kept()).toEqual([expect.objectContaining({ hotkeyId: GLASSES.id, file: 'Glasses.exp3.json' })]);
        await vi.advanceTimersByTimeAsync(5_000);
        expect(sent).toEqual(['Glasses off']);
        expect(store.value).toBeNull();
      });

      it('leaves it alone when the list can’t be read', async () => {
        stored({ hotkeyId: GLASSES.id, name: GLASSES.name, file: null, offAt: Date.now() - 1_000 });
        const fresh = new BonkHotkeyRunner(
          {
            ...driver,
            expressionStates: async () => {
              throw new Error('No model loaded.');
            },
          },
          { storage: store },
        );
        fresh.reset(H4);
        await vi.advanceTimersByTimeAsync(1_000);
        expect(sent).toEqual([]);
        expect(store.value).toBeNull();
      });
    });

    it('Reset model keeps what it couldn’t switch off, and gives it its switch-off back', async () => {
      const live = loaded();
      live.run(timed(HAIR, 15));
      await vi.advanceTimersByTimeAsync(1_000);
      active = [HAIR.file];
      // VTube Studio times out on the switch-off.
      failOffs = 1;
      await live.resetModel();
      active = [];
      expect(logs).toContain('Couldn’t switch “EXP - Hair OFF.exp3.json” off: Request timed out');
      expect(kept()).toHaveLength(1);
      expect(live.timedCount).toBe(1);
      await vi.advanceTimersByTimeAsync(15_000);
      expect(sent).toEqual(['EXP - Hair OFF on', 'EXP - Hair OFF off']);
      expect(store.value).toBeNull();
    });

    it('Reset model that can’t read the expressions still switches the timed ones off on time', async () => {
      const live = new BonkHotkeyRunner(
        {
          ...driver,
          activeExpressions: async () => {
            throw new Error('Request timed out');
          },
        },
        { storage: store },
      );
      live.reset(H4);
      live.run(timed(HAIR, 15));
      await vi.advanceTimersByTimeAsync(1_000);
      await live.resetModel();
      expect(kept()).toHaveLength(1);
      expect(live.timedCount).toBe(1);
      await vi.advanceTimersByTimeAsync(15_000);
      expect(sent).toEqual(['EXP - Hair OFF on', 'EXP - Hair OFF off']);
    });

    it('still plays when storage is broken', async () => {
      const broken = new BonkHotkeyRunner(driver, {
        storage: {
          read: () => {
            throw new Error('SecurityError');
          },
          write: () => {
            throw new Error('QuotaExceededError');
          },
        },
      });
      broken.reset(H4);
      broken.run(timed(HAIR, 15));
      await vi.advanceTimersByTimeAsync(16_000);
      expect(sent).toEqual(['EXP - Hair OFF on', 'EXP - Hair OFF off']);
    });
  });

  describe('checking a switch-off took', () => {
    it('sends it again (twice at most) while VTube Studio still says it’s on, without holding the queue', async () => {
      runner.run(timed(HAIR, 15));
      await vi.advanceTimersByTimeAsync(1_000);
      // VTube Studio keeps it on whatever it's told.
      active = [HAIR.file];
      await vi.advanceTimersByTimeAsync(14_000);
      expect(sent).toEqual(['EXP - Hair OFF on', 'EXP - Hair OFF off']);
      // The queue isn't waiting for the check.
      runner.run(anim(PAT));
      await vi.advanceTimersByTimeAsync(1);
      expect(sent.at(-1)).toBe('press Anim Head Pat');
      await vi.advanceTimersByTimeAsync(BONK_OFF_VERIFY_MS);
      expect(logs).toContain('“EXP - Hair OFF” is still on; switching it off again.');
      await vi.advanceTimersByTimeAsync(BONK_OFF_VERIFY_MS * 4);
      expect(sent.filter((what) => what === 'EXP - Hair OFF off')).toHaveLength(3);
      expect(logs.at(-1)).toBe(
        '“EXP - Hair OFF” is still on after switching it off 3 times; Reset model switches everything off.',
      );
      await vi.advanceTimersByTimeAsync(10_000);
      expect(sent.filter((what) => what === 'EXP - Hair OFF off')).toHaveLength(3);
    });

    it('stops once it’s off', async () => {
      runner.run(timed(HAIR, 15));
      await vi.advanceTimersByTimeAsync(1_000);
      active = [HAIR.file];
      await vi.advanceTimersByTimeAsync(14_000 + BONK_OFF_VERIFY_MS);
      active = [];
      await vi.advanceTimersByTimeAsync(BONK_OFF_VERIFY_MS * 4);
      expect(sent).toEqual(['EXP - Hair OFF on', 'EXP - Hair OFF off', 'EXP - Hair OFF off']);
    });

    it('stops when the model changes, Reset model runs or VTube Studio goes', async () => {
      for (const interrupt of [
        () => runner.reset('another-model'),
        () => void runner.resetModel(),
        () => runner.pause(),
      ]) {
        runner.reset();
        sent = [];
        active = [HAIR.file];
        runner.run(timed(HAIR, 15));
        await vi.advanceTimersByTimeAsync(15_100);
        expect(sent).toEqual(['EXP - Hair OFF on', 'EXP - Hair OFF off']);
        interrupt();
        await vi.advanceTimersByTimeAsync(BONK_OFF_VERIFY_MS * 4);
        // No second switch-off from the check (Reset model switches what's on off itself, once).
        expect(logs.filter((line) => line.includes('switching it off again'))).toEqual([]);
        expect(sent.filter((what) => what === 'EXP - Hair OFF off').length).toBeLessThanOrEqual(2);
        runner.resume();
      }
    });

    it('sends a switch-off that failed again a moment later, without holding the queue', async () => {
      runner.run(timed(HAIR, 15));
      await vi.advanceTimersByTimeAsync(1_000);
      failOffs = 1;
      await vi.advanceTimersByTimeAsync(14_000);
      expect(offTries).toBe(1);
      expect(sent).toEqual(['EXP - Hair OFF on']);
      expect(logs.at(-1)).toBe('Couldn’t switch “EXP - Hair OFF” back off (Request timed out); trying again in a moment.');
      runner.run(anim(PAT));
      await vi.advanceTimersByTimeAsync(1);
      expect(sent.at(-1)).toBe('press Anim Head Pat');
      await vi.advanceTimersByTimeAsync(BONK_OFF_RETRY_MS);
      expect(sent).toEqual(['EXP - Hair OFF on', 'press Anim Head Pat', 'EXP - Hair OFF off']);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(offTries).toBe(2);
    });

    it(`tries a failing switch-off ${BONK_OFF_RETRIES} more times at most`, async () => {
      runner.run(timed(HAIR, 15));
      await vi.advanceTimersByTimeAsync(1_000);
      failOffs = 100;
      await vi.advanceTimersByTimeAsync(14_000 + BONK_OFF_RETRY_MS * 10);
      expect(offTries).toBe(1 + BONK_OFF_RETRIES);
      expect(logs.at(-1)).toBe('Couldn’t switch it back off: Request timed out');
    });

    it('a retry that’s due while VTube Studio is away goes out once it’s back', async () => {
      runner.run(timed(HAIR, 15));
      await vi.advanceTimersByTimeAsync(1_000);
      failOffs = 1;
      await vi.advanceTimersByTimeAsync(14_000);
      runner.pause();
      await vi.advanceTimersByTimeAsync(BONK_OFF_RETRY_MS * 3);
      expect(offTries).toBe(1);
      runner.resume();
      await vi.advanceTimersByTimeAsync(1);
      expect(sent).toEqual(['EXP - Hair OFF on', 'EXP - Hair OFF off']);
    });

    it('drops a retry when the model changes or Reset model runs', async () => {
      for (const interrupt of [() => runner.reset('another-model'), () => void runner.resetModel()]) {
        runner.reset();
        sent = [];
        offTries = 0;
        runner.run(timed(HAIR, 15));
        await vi.advanceTimersByTimeAsync(1_000);
        failOffs = 1;
        await vi.advanceTimersByTimeAsync(14_000);
        expect(offTries).toBe(1);
        interrupt();
        await vi.advanceTimersByTimeAsync(BONK_OFF_RETRY_MS * 5);
        // Nothing is on (active is empty), so Reset model sends nothing either.
        expect(offTries).toBe(1);
      }
    });

    it('a model change while a check waits stops it, retries included', async () => {
      runner.run(timed(HAIR, 15));
      await vi.advanceTimersByTimeAsync(1_000);
      active = [HAIR.file];
      await vi.advanceTimersByTimeAsync(14_000 + BONK_OFF_VERIFY_MS + 10);
      expect(offTries).toBe(2);
      runner.reset('another-model');
      await vi.advanceTimersByTimeAsync(BONK_OFF_VERIFY_MS * 10);
      expect(offTries).toBe(2);
    });

    it('doesn’t switch off an expression being switched on while the check runs', async () => {
      let release: (() => void) | null = null;
      const slow = new BonkHotkeyRunner({
        ...driver,
        setExpression: async (file, on) => {
          if (on && sent.length > 0) await new Promise<void>((resolve) => (release = resolve));
          record(`${short(file)} ${on ? 'on' : 'off'}`);
        },
      });
      slow.run(timed(HAIR, 15));
      await vi.advanceTimersByTimeAsync(15_100);
      expect(sent).toEqual(['EXP - Hair OFF on', 'EXP - Hair OFF off']);
      // Switched on again by hand from the dashboard; VTube Studio is slow to answer.
      slow.run(turn(HAIR, true));
      await vi.advanceTimersByTimeAsync(1);
      active = [HAIR.file];
      await vi.advanceTimersByTimeAsync(BONK_OFF_VERIFY_MS * 4);
      release!();
      await vi.advanceTimersByTimeAsync(BONK_OFF_VERIFY_MS * 4);
      expect(sent).toEqual(['EXP - Hair OFF on', 'EXP - Hair OFF off', 'EXP - Hair OFF on']);
    });

    it('leaves it on when it was switched on again meanwhile', async () => {
      runner.run(timed(HAIR, 15));
      await vi.advanceTimersByTimeAsync(15_100);
      runner.run(turn(HAIR, true));
      active = [HAIR.file];
      await vi.advanceTimersByTimeAsync(BONK_OFF_VERIFY_MS * 4);
      expect(sent).toEqual(['EXP - Hair OFF on', 'EXP - Hair OFF off', 'EXP - Hair OFF on']);
    });
  });

  it('logs a failure and carries on with the next one straight away', async () => {
    fail = true;
    expect(runner.run(anim(PAT))).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(logs.at(-1)).toBe('Couldn’t play “Anim Head Pat”: VTube Studio refused');
    fail = false;
    runner.run(anim(SHAKE, 8));
    await vi.advanceTimersByTimeAsync(1);
    expect(sent).toEqual(['press Anim Shake']);
    expect(runner.run({ action: 'skip', reason: 'Nope.' })).toBe(false);
    expect(logs.at(-1)).toBe('Nope.');
  });
});
