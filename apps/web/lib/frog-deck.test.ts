import { describe, expect, it } from 'vitest';
import {
  twitchChatConfigSchema,
  twitchDeckButtonSchema,
  type TwitchBonkOverlayStatus,
  type TwitchDeckAction,
  type TwitchDeckButton,
} from '@refx/shared';
import {
  DECK_LIVE_NONE,
  deckButtonState,
  deckButtonTarget,
  deckItemKey,
  deckLive,
  deckObsCommand,
  deckObsLabel,
  deckPressNote,
  deckResultFor,
  deckSentMessage,
  deckStatusApp,
  planDeckPress,
} from './frog-deck';

/**
 * What a Frog Deck press turns into (an OBS command for the Bonk overlay, a
 * VTube Studio hotkey event, or a chat message), the warnings it comes back
 * with, and the live state the buttons light up with.
 */

const CRY = { id: 'a'.repeat(32), name: 'Cry' };
const MODEL_ACTIONS = twitchChatConfigSchema.parse({
  modelActions: {
    actions: [
      {
        id: 'ma-wave',
        label: 'Wave',
        hotkey: { id: 'b'.repeat(32), name: 'Wave' },
        kind: 'animation' as const,
        length: 3,
        expression: { mode: 'timed' as const, seconds: 15 },
      },
    ],
  },
}).modelActions;
const context = { modelActions: MODEL_ACTIONS, pressId: 'press-0001', by: 'Dashboard' };

const button = (action: unknown, extra: Record<string, unknown> = {}): TwitchDeckButton =>
  twitchDeckButtonSchema.parse({
    id: 'deck-1',
    label: 'B',
    icon: 'star',
    color: 'pink',
    action,
    ...extra,
  });

const status = (over: Partial<TwitchBonkOverlayStatus> = {}): TwitchBonkOverlayStatus => ({
  at: Date.now(),
  vts: 'connected',
  model: { id: 'm', name: 'Froggo' },
  calibrated: true,
  calibration: { step: 'done', message: null },
  hotkeys: [{ ...CRY, type: 'ToggleExpression', file: 'cry.exp3.json' }],
  obs: {
    state: 'connected',
    scene: 'Live',
    scenes: ['Starting Soon', 'Live', 'BRB', 'Secret Scene'],
    inputs: [
      { name: 'Mic/Aux', muted: true },
      { name: 'Discord', muted: false },
    ],
    media: [{ name: 'BGM', state: 'paused' }],
    items: [{ scene: 'Live', source: 'Cam', id: 3, enabled: false }],
    streaming: true,
    results: [{ id: 'press-0001', ok: false, message: 'OBS has no scene called “x”.' }],
  },
  ...over,
});

describe('planDeckPress', () => {
  it('turns OBS buttons into a deck event with the press id', () => {
    const plan = planDeckPress({ type: 'stream', mode: 'stop' }, context);
    expect(plan).toEqual({
      kind: 'obs',
      event: {
        type: 'deck',
        id: 'press-0001',
        obs: { type: 'stream', mode: 'stop' },
        by: 'Dashboard',
      },
    });
    expect(deckSentMessage(plan)).toBe('Sent to OBS.');
    expect(deckObsCommand({ type: 'source', scene: 'Live', source: 'Cam', mode: 'hide' })).toEqual({
      type: 'source',
      scene: 'Live',
      source: 'Cam',
      mode: 'hide',
    });
  });

  it('plays expressions through the same hotkey event as model actions', () => {
    const action = button({
      type: 'hotkey',
      hotkey: CRY,
      kind: 'expression',
      expression: { mode: 'timed', seconds: 10 },
    }).action;
    const plan = planDeckPress(action, context);
    expect(plan).toEqual({
      kind: 'vts',
      event: {
        type: 'hotkey',
        hotkey: CRY,
        kind: 'expression',
        length: 5,
        expression: { mode: 'timed', seconds: 10 },
        source: 'dashboard',
        by: 'Dashboard',
      },
    });
    expect(deckSentMessage(plan)).toBe('Sent to VTube Studio.');
  });

  it('looks saved model actions up now, and says when one was deleted', () => {
    expect(planDeckPress({ type: 'model-action', actionId: 'ma-wave' }, context)).toMatchObject({
      kind: 'vts',
      event: { type: 'hotkey', hotkey: { name: 'Wave' }, kind: 'animation', length: 3 },
    });
    expect(planDeckPress({ type: 'model-action', actionId: 'gone' }, context)).toMatchObject({
      kind: 'error',
    });
    expect(planDeckPress({ type: 'model-reset' }, context)).toEqual({
      kind: 'vts',
      event: { type: 'model-reset', by: 'Dashboard' },
    });
  });

  it('says things in chat through the bot', () => {
    expect(planDeckPress({ type: 'say', message: 'Hydrate!' }, context)).toEqual({
      kind: 'say',
      message: 'Hydrate!',
    });
  });
});

describe('deckPressNote', () => {
  const obsPlan = planDeckPress({ type: 'scene', scene: 'Live' }, context);
  const vtsPlan = planDeckPress(
    button({ type: 'hotkey', hotkey: { id: '', name: 'Laugh' }, kind: 'expression' }).action,
    context,
  );

  it('warns when the overlay or OBS isn’t there', () => {
    expect(deckPressNote(obsPlan, status())).toBeNull();
    expect(deckPressNote(obsPlan, null)).toMatch(/isn’t open/);
    expect(deckPressNote(obsPlan, status({ obs: undefined }))).toMatch(/isn’t set up/);
    expect(
      deckPressNote(obsPlan, status({ obs: { ...status().obs!, state: 'auth-failed' } })),
    ).toMatch(/password/);
    expect(
      deckPressNote(obsPlan, status({ obs: { ...status().obs!, state: 'unreachable' } })),
    ).toMatch(/can’t reach OBS/);
  });

  it('warns when VTube Studio or the hotkey isn’t there', () => {
    expect(deckPressNote(vtsPlan, status())).toMatch(/doesn’t list a hotkey called “Laugh”/);
    expect(deckPressNote(vtsPlan, status({ vts: 'offline' }))).toMatch(/VTube Studio/);
    expect(deckPressNote(planDeckPress({ type: 'say', message: 'hi' }, context), null)).toBeNull();
  });
});

describe('Streamlabs instead of OBS', () => {
  const slobs = (over: Partial<NonNullable<TwitchBonkOverlayStatus['obs']>> = {}) =>
    status({ obs: { ...status().obs!, app: 'streamlabs', media: [], ...over } });
  const obsPlan = planDeckPress({ type: 'scene', scene: 'Live' }, context);
  const buttons = [
    button({ type: 'scene', scene: 'Live' }),
    button({ type: 'stream', mode: 'stop' }),
  ];

  it('knows which app the overlay talks to', () => {
    expect(deckStatusApp(slobs())).toBe('streamlabs');
    expect(deckStatusApp(status({ obs: { ...status().obs!, app: 'obs' } }))).toBe('obs');
    // Overlays from before Streamlabs support only spoke to OBS.
    expect(deckStatusApp(status())).toBe('obs');
    expect(deckStatusApp(status({ obs: { ...status().obs!, state: 'off' } }))).toBeNull();
    expect(deckStatusApp(null)).toBeNull();
  });

  it('names Streamlabs on the pills, toasts and notes', () => {
    const live = deckLive(slobs(), buttons);
    expect(live.app).toBe('streamlabs');
    expect(deckObsLabel(live)).toEqual({ tone: 'good', text: 'Streamlabs' });
    expect(deckObsLabel(deckLive(slobs({ state: 'auth-failed' }), buttons))).toEqual({
      tone: 'bad',
      text: 'Streamlabs token wrong',
    });
    expect(deckObsLabel(deckLive(slobs({ state: 'unreachable' }), buttons)).text).toBe(
      'Streamlabs not found',
    );
    expect(deckSentMessage(obsPlan, 'streamlabs')).toBe('Sent to Streamlabs.');
    expect(deckPressNote(obsPlan, slobs({ state: 'auth-failed' }))).toMatch(/API token/);
    expect(deckPressNote(obsPlan, slobs({ state: 'unreachable' }))).toMatch(
      /can’t reach Streamlabs/,
    );
    expect(deckPressNote(obsPlan, slobs())).toBeNull();
  });

  it('says “OBS or Streamlabs” while neither is set up', () => {
    const off = status({ obs: { ...status().obs!, state: 'off' } });
    expect(deckObsLabel(deckLive(off, buttons)).text).toBe('OBS or Streamlabs not set up');
    expect(deckPressNote(obsPlan, off, 'mod')).toMatch(/OBS or Streamlabs/);
    expect(deckPressNote(obsPlan, off)).toMatch(/Connect your streaming app/);
  });

  it('lights the buttons the same way', () => {
    const live = deckLive(slobs(), buttons);
    expect(deckButtonState(buttons[0]!, live)).toEqual({ on: true, badge: 'On air' });
    expect(deckButtonState(buttons[1]!, live)).toEqual({ on: true, badge: 'Live' });
  });
});

describe('deckLive and the buttons’ state', () => {
  const buttons = [
    button({ type: 'scene', scene: 'Live' }),
    button({ type: 'mute', input: 'Mic/Aux', mode: 'toggle' }),
    button({ type: 'stream', mode: 'stop' }),
    button({ type: 'source', scene: 'Live', source: 'Cam', mode: 'toggle' }),
    button({ type: 'media', input: 'BGM', mode: 'toggle' }),
  ];

  it('keeps only what the buttons use, so the mods’ deck never sees the rest of OBS', () => {
    const live = deckLive(status(), buttons);
    expect(live).toMatchObject({
      overlay: true,
      obs: 'connected',
      vts: 'connected',
      model: true,
      scene: 'Live',
      streaming: true,
      muted: { 'Mic/Aux': true },
      media: { BGM: 'paused' },
      shown: { [deckItemKey('Live', 'Cam')]: false },
    });
    expect(JSON.stringify(live)).not.toContain('Secret Scene');
    expect(JSON.stringify(live)).not.toContain('Discord');
    // The program scene only when a button switches to it.
    expect(deckLive(status(), [buttons[1]!]).scene).toBeNull();
    expect(deckLive(null, buttons)).toEqual(DECK_LIVE_NONE);
  });

  it('lights up the scene on air, the muted mic and the live stream', () => {
    const live = deckLive(status(), buttons);
    expect(deckButtonState(buttons[0]!, live)).toEqual({ on: true, badge: 'On air' });
    expect(deckButtonState(buttons[1]!, live)).toEqual({ on: true, badge: 'Muted' });
    expect(deckButtonState(buttons[2]!, live)).toEqual({ on: true, badge: 'Live' });
    expect(deckButtonState(buttons[3]!, live)).toEqual({ on: false, badge: 'Hidden' });
    expect(deckButtonState(buttons[4]!, live)).toEqual({ on: false, badge: 'Paused' });
    expect(deckButtonState(button({ type: 'scene', scene: 'BRB' }), live)).toEqual({
      on: false,
      badge: null,
    });
  });

  it('shows nothing lit without OBS', () => {
    const live = deckLive(status({ obs: { ...status().obs!, state: 'unreachable' } }), buttons);
    for (const entry of buttons)
      expect(deckButtonState(entry, live)).toEqual({ on: false, badge: null });
    expect(deckObsLabel(live)).toEqual({ tone: 'bad', text: 'OBS not found' });
    expect(deckObsLabel(DECK_LIVE_NONE)).toEqual({ tone: 'bad', text: 'Overlay closed' });
    expect(deckObsLabel(deckLive(status({ obs: undefined }), buttons)).text).toBe(
      'Refresh the overlay',
    );
  });

  it('finds the overlay’s answer to a press', () => {
    const live = deckLive(status(), buttons);
    expect(deckResultFor(live, 'press-0001')).toEqual({
      id: 'press-0001',
      ok: false,
      message: 'OBS has no scene called “x”.',
    });
    expect(deckResultFor(live, 'press-0002')).toBeNull();
  });

  it('knows which part of the setup a button needs', () => {
    const targets = (['scene', 'say', 'model-reset'] as const).map((type) =>
      deckButtonTarget(
        (type === 'scene'
          ? { type, scene: 'x' }
          : type === 'say'
            ? { type, message: 'x' }
            : { type }) as TwitchDeckAction,
      ),
    );
    expect(targets).toEqual(['obs', 'chat', 'vts']);
  });
});
