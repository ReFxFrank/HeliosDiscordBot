import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The Model page's Play button: it checks access (and the mutation rate
 * limit) through assertCanManage, pushes a "dashboard" hotkey event for the
 * Bonk overlay and says when the overlay can't play it. Auth and Redis are
 * faked; the event helpers are the real ones from @refx/shared.
 */

const state = vi.hoisted(() => ({
  pushed: [] as string[],
  heartbeat: null as string | null,
  pushFails: false,
  manageable: ['guild-1'] as string[],
}));

const assertCanManage = vi.hoisted(() => vi.fn(async () => undefined));

vi.mock('./auth-guards', () => ({
  requireSession: vi.fn(async () => ({ user: { id: 'manager' } })),
  assertCanManage,
  getManageableGuilds: vi.fn(() => state.manageable.map((id) => ({ id }))),
}));
vi.mock('./redis', () => ({
  getRedis: () => ({
    eval: async (_script: string, _keys: number, ...args: (string | number)[]) => {
      if (state.pushFails) throw new Error('redis down');
      state.pushed.push(String(args[2]));
      return state.pushed.length;
    },
    get: async () => state.heartbeat,
  }),
}));

import { modelActionPlay, modelActionsStatus, modelReset } from './twitch-model-actions';

const HAIR = { id: '59905eb600ae413b83355a62c5a0aa09', name: 'EXP - Hair OFF' };

const heartbeat = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    at: Date.now(),
    vts: 'connected',
    model: { id: 'daaff196af93411eaef012b378a11672', name: 'Type-H4' },
    calibrated: false,
    calibration: { step: 'idle', message: null },
    hotkeys: [{ ...HAIR, type: 'ToggleExpression', file: 'EXP - Hair OFF.exp3.json' }],
    ...over,
  });

beforeEach(() => {
  state.pushed = [];
  state.heartbeat = heartbeat();
  state.pushFails = false;
  assertCanManage.mockClear();
});

describe('modelActionPlay', () => {
  it('checks access, then pushes a dashboard hotkey event', async () => {
    const result = await modelActionPlay('guild-1', {
      hotkey: HAIR,
      kind: 'expression',
      expression: { mode: 'timed', seconds: 30 },
    });
    expect(result).toEqual({ ok: true });
    expect(assertCanManage).toHaveBeenCalledWith({ user: { id: 'manager' } }, 'guild-1');
    expect(state.pushed).toHaveLength(1);
    expect(JSON.parse(state.pushed[0]!)).toMatchObject({
      type: 'hotkey',
      hotkey: HAIR,
      kind: 'expression',
      expression: { mode: 'timed', seconds: 30 },
      source: 'dashboard',
      by: 'Dashboard',
    });
  });

  it('leaves the expression part out of an animation', async () => {
    await modelActionPlay('guild-1', { hotkey: { id: '', name: 'Anim Shake' }, kind: 'animation' });
    const event = JSON.parse(state.pushed[0]!) as Record<string, unknown>;
    expect(event.kind).toBe('animation');
    expect(event).not.toHaveProperty('expression');
  });

  it('refuses a hotkey that isn’t one, without pushing', async () => {
    for (const hotkey of [{ id: '', name: '' }, { id: 'not-hex', name: 'x' }, null]) {
      const result = await modelActionPlay('guild-1', { hotkey, kind: 'other' } as never);
      expect(result.ok).toBe(false);
    }
    expect(state.pushed).toEqual([]);
  });

  it('says when the overlay can’t play it', async () => {
    const play = () => modelActionPlay('guild-1', { hotkey: HAIR, kind: 'expression' });
    state.heartbeat = null;
    expect((await play()).note).toMatch(/isn’t open in OBS/);
    state.heartbeat = heartbeat({ vts: 'offline', model: null });
    expect((await play()).note).toMatch(/isn’t connected to VTube Studio/);
    state.heartbeat = heartbeat({ model: null });
    expect((await play()).note).toMatch(/no model is loaded/);
    state.heartbeat = heartbeat({ hotkeys: [] });
    expect((await play()).note).toBe(
      'Sent, but ‘Type-H4’ doesn’t list a hotkey called “EXP - Hair OFF”, so it may not play.',
    );
    // Still sent each time (the overlay reads its list again for unknown hotkeys).
    expect(state.pushed).toHaveLength(4);
  });

  it('doesn’t call a hotkey missing when the reported list was cut short', async () => {
    state.heartbeat = heartbeat({ hotkeys: [], hotkeysTruncated: true });
    expect(await modelActionPlay('guild-1', { hotkey: HAIR, kind: 'expression' })).toEqual({
      ok: true,
    });
  });

  it('reports a failed push', async () => {
    state.pushFails = true;
    expect(await modelActionPlay('guild-1', { hotkey: HAIR, kind: 'expression' })).toEqual({
      ok: false,
      error: 'Couldn’t send it. Try again in a moment.',
    });
  });
});

describe('modelActionPlay defaults', () => {
  it('never sends a raw expression as a plain toggle', async () => {
    const squeeze = { id: '', name: 'INTERACT - Squeeze' };
    await modelActionPlay('guild-1', {
      hotkey: squeeze,
      kind: 'expression',
      expression: { mode: 'toggle', seconds: 30 },
    });
    await modelActionPlay('guild-1', { hotkey: HAIR, kind: 'expression' });
    expect(JSON.parse(state.pushed[0]!).expression).toEqual({ mode: 'timed', seconds: 3 });
    expect(JSON.parse(state.pushed[1]!).expression).toEqual({ mode: 'timed', seconds: 15 });
  });

  it('uses the known length of an animation', async () => {
    await modelActionPlay('guild-1', { hotkey: { id: '', name: 'Anim Shake' }, kind: 'animation' });
    expect(JSON.parse(state.pushed[0]!).length).toBe(8);
  });
});

describe('modelReset', () => {
  it('checks access and pushes a model-reset event', async () => {
    expect(await modelReset('guild-1')).toEqual({ ok: true });
    expect(assertCanManage).toHaveBeenCalled();
    expect(JSON.parse(state.pushed[0]!)).toMatchObject({ type: 'model-reset', by: 'Dashboard' });
  });

  it('reports a failed push', async () => {
    state.pushFails = true;
    expect((await modelReset('guild-1')).ok).toBe(false);
  });
});

describe('modelActionsStatus', () => {
  it('returns the heartbeat with its hotkeys, only for servers the user manages', async () => {
    expect((await modelActionsStatus('guild-1')).status?.hotkeys).toHaveLength(1);
    expect(await modelActionsStatus('guild-2')).toEqual({ status: null });
  });
});
