import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BONK_ACTION_QUEUE_MAX, type TwitchBonkModelHotkey } from '@refx/shared';
import {
  BONK_ACTION_GAP_MS,
  BONK_ACTION_SHORT_MS,
  BonkHotkeyRunner,
  bonkHotkeyModelStep,
  bonkHotkeysForReport,
  bonkPlanBlocks,
  parseVtsHotkeys,
  planBonkHotkey,
  readBonkHotkeyEvent,
  type BonkHotkeyPlan,
  type BonkHotkeyRequest,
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
    // Unknown kinds just press it; unknown modes switch back after 30 s.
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
    ).toMatchObject({ expression: { mode: 'timed', seconds: 30 } });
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
        timed(HAIR, 30),
      );
    }
  });
});

describe('bonkPlanBlocks', () => {
  it('holds the queue for animations and timed expressions of up to 15 s', () => {
    expect(bonkPlanBlocks(anim(PAT) as never)).toBe(true);
    expect(bonkPlanBlocks(press(RELOAD) as never)).toBe(false);
    expect(bonkPlanBlocks(timed(SQUEEZE, 3) as never)).toBe(true);
    expect(bonkPlanBlocks(timed(SQUEEZE, 15) as never)).toBe(true);
    expect(bonkPlanBlocks(timed(HAIR, 16) as never)).toBe(false);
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

describe('BonkHotkeyRunner', () => {
  const NAMES = new Map(HOTKEYS.map((hotkey) => [hotkey.id, hotkey.name]));
  const short = (file: string) => file.replace(/\.exp3\.json$/, '');

  let sent: string[];
  /** "<ms since start> <what>", for checking when each went out. */
  let timeline: string[];
  let fail: boolean;
  let logs: string[];
  let active: string[];
  let start: number;
  let runner: BonkHotkeyRunner;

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
    logs = [];
    active = [];
    runner = new BonkHotkeyRunner({
      trigger: async (id) => {
        if (fail) throw new Error('VTube Studio refused');
        record(`press ${NAMES.get(id) ?? id}`);
      },
      setExpression: async (file, on) => {
        if (fail) throw new Error('VTube Studio refused');
        record(`${short(file)} ${on ? 'on' : 'off'}`);
      },
      activeExpressions: async () => active,
      log: (message) => logs.push(message),
    });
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
