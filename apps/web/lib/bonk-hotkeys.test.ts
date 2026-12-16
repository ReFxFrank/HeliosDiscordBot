import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TwitchBonkModelHotkey } from '@refx/shared';
import {
  BONK_HOTKEY_MIN_GAP_MS,
  BonkHotkeyRunner,
  bonkHotkeyModelStep,
  bonkHotkeysForReport,
  parseVtsHotkeys,
  planBonkHotkey,
  readBonkHotkeyEvent,
  type BonkHotkeyRequest,
} from './bonk-hotkeys';

/** Some of the Type-H4 model's hotkeys, as VTube Studio lists them. */
const HAIR: TwitchBonkModelHotkey = {
  id: '59905eb600ae413b83355a62c5a0aa09',
  name: 'EXP - Hair OFF',
  type: 'ToggleExpression',
  file: 'EXP - Hair OFF.exp3.json',
};
const PAT: TwitchBonkModelHotkey = {
  id: '95a039be1f72460c898e426fe7818a12',
  name: 'Anim Head Pat',
  type: 'TriggerAnimation',
  file: 'Anim Head Pat.motion3.json',
};
const RELOAD: TwitchBonkModelHotkey = {
  id: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
  name: 'Reload Texture',
  type: 'ReloadTextures',
  file: '',
};
const HOTKEYS = [HAIR, PAT, RELOAD];

const request = (over: Partial<BonkHotkeyRequest> = {}): BonkHotkeyRequest => ({
  hotkey: { id: PAT.id, name: PAT.name },
  kind: 'animation',
  expression: null,
  source: 'command',
  by: 'Hopper',
  ...over,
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
        source: 'command',
        by: 'Hopper',
      }),
    ).toEqual({
      hotkey: { id: HAIR.id, name: 'EXP - Hair OFF' },
      kind: 'expression',
      expression: { mode: 'timed', seconds: 600 },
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
});

describe('planBonkHotkey', () => {
  it('finds the hotkey by id, then by name (a re-imported model has new ids)', () => {
    expect(planBonkHotkey(request(), HOTKEYS)).toEqual({ action: 'trigger', hotkey: PAT });
    expect(
      planBonkHotkey(request({ hotkey: { id: 'f'.repeat(32), name: 'anim head pat' } }), HOTKEYS),
    ).toEqual({ action: 'trigger', hotkey: PAT });
    expect(planBonkHotkey(request({ hotkey: { id: '', name: 'Anim Wave' } }), HOTKEYS)).toEqual({
      action: 'skip',
      reason: 'The loaded model has no hotkey “Anim Wave”.',
    });
  });

  it('switches expressions the way the action asks', () => {
    const hair = (mode: 'toggle' | 'on' | 'off' | 'timed') =>
      planBonkHotkey(
        request({
          hotkey: { id: HAIR.id, name: HAIR.name },
          kind: 'expression',
          expression: { mode, seconds: 30 },
        }),
        HOTKEYS,
      );
    expect(hair('toggle')).toEqual({ action: 'trigger', hotkey: HAIR });
    expect(hair('on')).toEqual({
      action: 'expression',
      hotkey: HAIR,
      file: HAIR.file,
      active: true,
    });
    expect(hair('off')).toEqual({
      action: 'expression',
      hotkey: HAIR,
      file: HAIR.file,
      active: false,
    });
    expect(hair('timed')).toEqual({ action: 'timed', hotkey: HAIR, file: HAIR.file, seconds: 30 });
  });

  it('can only toggle an "expression" without an expression file', () => {
    const reload = (mode: 'on' | 'timed') =>
      planBonkHotkey(
        request({
          hotkey: { id: RELOAD.id, name: RELOAD.name },
          kind: 'expression',
          expression: { mode, seconds: 5 },
        }),
        HOTKEYS,
      );
    expect(reload('on')).toEqual({ action: 'trigger', hotkey: RELOAD });
    expect(reload('timed')).toEqual({ action: 'timed', hotkey: RELOAD, file: null, seconds: 5 });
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
  let sent: string[];
  let fail: boolean;
  let logs: string[];
  let runner: BonkHotkeyRunner;

  beforeEach(() => {
    vi.useFakeTimers();
    sent = [];
    fail = false;
    logs = [];
    runner = new BonkHotkeyRunner({
      trigger: async (id) => {
        if (fail) throw new Error('VTube Studio refused');
        sent.push(`trigger ${id === HAIR.id ? 'hair' : id === PAT.id ? 'pat' : id}`);
      },
      setExpression: async (file, active) => {
        if (fail) throw new Error('VTube Studio refused');
        sent.push(`${file} ${active ? 'on' : 'off'}`);
      },
      log: (message) => logs.push(message),
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('presses a hotkey, and drops repeats within the gap', async () => {
    expect(runner.run({ action: 'trigger', hotkey: PAT })).toBe(true);
    expect(runner.run({ action: 'trigger', hotkey: PAT })).toBe(false);
    await vi.advanceTimersByTimeAsync(100);
    expect(sent).toEqual(['trigger pat']);
    await vi.advanceTimersByTimeAsync(BONK_HOTKEY_MIN_GAP_MS);
    expect(runner.run({ action: 'trigger', hotkey: PAT })).toBe(true);
    await vi.advanceTimersByTimeAsync(100);
    expect(sent).toEqual(['trigger pat', 'trigger pat']);
  });

  it('sends different hotkeys one after another, and drops a burst past the queue', async () => {
    const many = Array.from({ length: 12 }, (_, i) => ({
      ...PAT,
      id: i.toString(16).padStart(32, '0'),
    }));
    const accepted = many.map((hotkey) => runner.run({ action: 'trigger', hotkey }));
    // The first goes straight out; eight wait; the rest are dropped.
    expect(accepted.filter(Boolean)).toHaveLength(9);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(sent).toHaveLength(9);
  });

  it('switches a timed expression back off, and a newer press restarts the clock', async () => {
    runner.run({ action: 'timed', hotkey: HAIR, file: HAIR.file, seconds: 30 });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(sent).toEqual([`${HAIR.file} on`]);
    runner.run({ action: 'timed', hotkey: HAIR, file: HAIR.file, seconds: 30 });
    await vi.advanceTimersByTimeAsync(20_000);
    // 40 s after the first press, but only 20 s after the second.
    expect(sent).toEqual([`${HAIR.file} on`, `${HAIR.file} on`]);
    await vi.advanceTimersByTimeAsync(10_500);
    expect(sent).toEqual([`${HAIR.file} on`, `${HAIR.file} on`, `${HAIR.file} off`]);
    expect(runner.timedCount).toBe(0);
  });

  it('without a file, presses twice, and a press in between only restarts the clock', async () => {
    runner.run({ action: 'timed', hotkey: RELOAD, file: null, seconds: 10 });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(runner.run({ action: 'timed', hotkey: RELOAD, file: null, seconds: 10 })).toBe(true);
    await vi.advanceTimersByTimeAsync(8_000);
    expect(sent).toEqual([`trigger ${RELOAD.id}`]);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(sent).toEqual([`trigger ${RELOAD.id}`, `trigger ${RELOAD.id}`]);
  });

  it('switching it on or off by hand stops the timer', async () => {
    runner.run({ action: 'timed', hotkey: HAIR, file: HAIR.file, seconds: 30 });
    await vi.advanceTimersByTimeAsync(1_000);
    runner.run({ action: 'expression', hotkey: HAIR, file: HAIR.file, active: true });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sent).toEqual([`${HAIR.file} on`, `${HAIR.file} on`]);
  });

  it('forgets timers when the model changes, and switches them off as the page closes', async () => {
    runner.run({ action: 'timed', hotkey: HAIR, file: HAIR.file, seconds: 30 });
    await vi.advanceTimersByTimeAsync(100);
    runner.reset();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sent).toEqual([`${HAIR.file} on`]);

    runner.run({ action: 'timed', hotkey: HAIR, file: HAIR.file, seconds: 30 });
    await vi.advanceTimersByTimeAsync(100);
    runner.switchOffNow();
    await vi.advanceTimersByTimeAsync(1);
    expect(sent).toEqual([`${HAIR.file} on`, `${HAIR.file} on`, `${HAIR.file} off`]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sent).toHaveLength(3);
  });

  it('keeps a timed expression’s clock through a short disconnect, and switches it off once back', async () => {
    runner.run({ action: 'timed', hotkey: HAIR, file: HAIR.file, seconds: 30 });
    await vi.advanceTimersByTimeAsync(10_000);
    // The socket drops for a moment (a VTube Studio hitch, a port change…).
    runner.pause();
    expect(runner.paused).toBe(true);
    expect(runner.timedCount).toBe(1);
    // New presses wait for VTube Studio, not in a queue.
    expect(runner.run({ action: 'trigger', hotkey: PAT })).toBe(false);
    // The clock comes due while it's away: nothing can be sent yet.
    await vi.advanceTimersByTimeAsync(25_000);
    expect(sent).toEqual([`${HAIR.file} on`]);
    expect(runner.waiting).toBe(1);
    // The same model is back: the switch-off goes out.
    runner.resume();
    await vi.advanceTimersByTimeAsync(100);
    expect(sent).toEqual([`${HAIR.file} on`, `${HAIR.file} off`]);
    expect(runner.waiting).toBe(0);
  });

  it('resumes a clock that hasn’t come due yet as normal', async () => {
    runner.run({ action: 'timed', hotkey: HAIR, file: HAIR.file, seconds: 30 });
    await vi.advanceTimersByTimeAsync(10_000);
    runner.pause();
    await vi.advanceTimersByTimeAsync(2_000);
    runner.resume();
    await vi.advanceTimersByTimeAsync(17_000);
    expect(sent).toEqual([`${HAIR.file} on`]);
    await vi.advanceTimersByTimeAsync(1_500);
    expect(sent).toEqual([`${HAIR.file} on`, `${HAIR.file} off`]);
  });

  it('drops presses still waiting when VTube Studio goes, but keeps switch-offs', async () => {
    const other = { ...PAT, id: 'b'.repeat(32), name: 'Anim Shake' };
    runner.run({ action: 'trigger', hotkey: PAT });
    runner.run({ action: 'trigger', hotkey: other });
    runner.pause();
    await vi.advanceTimersByTimeAsync(1_000);
    runner.resume();
    await vi.advanceTimersByTimeAsync(1_000);
    // The first was already on its way; the second was dropped.
    expect(sent).toEqual(['trigger pat']);
  });

  it('tries a switch-off again when the connection went while it was on its way', async () => {
    let drop: ((error: Error) => void) | null = null;
    const calls: string[] = [];
    const flaky = new BonkHotkeyRunner({
      trigger: async () => {},
      setExpression: (file, active) => {
        calls.push(`${file} ${active ? 'on' : 'off'}`);
        // The first switch-off hangs until the socket closes, like a real request.
        if (!active && !drop) return new Promise((_, reject) => (drop = reject));
        return Promise.resolve();
      },
    });
    flaky.run({ action: 'timed', hotkey: HAIR, file: HAIR.file, seconds: 30 });
    await vi.advanceTimersByTimeAsync(30_100);
    expect(calls).toEqual([`${HAIR.file} on`, `${HAIR.file} off`]);
    // The socket closes: the client pauses the runner, then the request fails.
    flaky.pause();
    drop!(new Error('Lost the connection to VTube Studio.'));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(calls).toHaveLength(2);
    expect(flaky.waiting).toBe(1);
    flaky.resume();
    await vi.advanceTimersByTimeAsync(100);
    expect(calls).toEqual([`${HAIR.file} on`, `${HAIR.file} off`, `${HAIR.file} off`]);
    expect(flaky.waiting).toBe(0);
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
    flaky.run({ action: 'timed', hotkey: RELOAD, file: null, seconds: 10 });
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
    runner.run({ action: 'timed', hotkey: HAIR, file: HAIR.file, seconds: 30 });
    await vi.advanceTimersByTimeAsync(100);
    runner.pause();
    await vi.advanceTimersByTimeAsync(40_000);
    runner.reset();
    expect(runner.paused).toBe(false);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(sent).toEqual([`${HAIR.file} on`]);
  });

  it('switches off what came due while away as the page closes', async () => {
    runner.run({ action: 'timed', hotkey: HAIR, file: HAIR.file, seconds: 30 });
    await vi.advanceTimersByTimeAsync(100);
    runner.pause();
    await vi.advanceTimersByTimeAsync(40_000);
    runner.switchOffNow();
    await vi.advanceTimersByTimeAsync(1);
    expect(sent).toEqual([`${HAIR.file} on`, `${HAIR.file} off`]);
    expect(runner.waiting).toBe(0);
  });

  it('logs a failure and carries on', async () => {
    fail = true;
    expect(runner.run({ action: 'trigger', hotkey: PAT })).toBe(true);
    await vi.advanceTimersByTimeAsync(100);
    expect(logs.at(-1)).toBe('Couldn’t press it: VTube Studio refused');
    fail = false;
    runner.run({ action: 'trigger', hotkey: HAIR });
    await vi.advanceTimersByTimeAsync(100);
    expect(sent).toEqual(['trigger hair']);
    expect(runner.run({ action: 'skip', reason: 'Nope.' })).toBe(false);
    expect(logs.at(-1)).toBe('Nope.');
  });
});
