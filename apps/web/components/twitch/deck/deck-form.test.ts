import { describe, expect, it } from 'vitest';
import { twitchChatConfigSchema, type TwitchBonkOverlayStatus } from '@refx/shared';
import {
  blankDeckButton,
  deckButtonColors,
  deckButtonProblem,
  deckProblem,
  matchName,
  moveDeckButton,
  starterDeckButtons,
} from './deck-form';

/** The Frog Deck editor's helpers: the starter set, reordering, colours and the checks before saving. */

const status = (over: Partial<TwitchBonkOverlayStatus> = {}): TwitchBonkOverlayStatus => ({
  at: Date.now(),
  vts: 'connected',
  model: { id: 'm', name: 'Froggo' },
  calibrated: true,
  calibration: { step: 'done', message: null },
  hotkeys: [
    { id: '1'.repeat(32), name: 'Wave', type: 'TriggerAnimation', file: '' },
    { id: '2'.repeat(32), name: 'EXP - Crying', type: 'ToggleExpression', file: '' },
    { id: '3'.repeat(32), name: 'Heart Eyes', type: 'ToggleExpression', file: '' },
    { id: '4'.repeat(32), name: 'Mad', type: 'ToggleExpression', file: '' },
  ],
  obs: {
    state: 'connected',
    scene: 'Main',
    scenes: ['Intro - Starting Soon', 'Main', 'Be Right Back', 'Outro'],
    inputs: [
      { name: 'Desktop Audio', muted: false },
      { name: 'Shure MV7', muted: false },
    ],
    media: [],
    items: [],
    streaming: false,
    results: [],
  },
  ...over,
});

const ids = (index: number) => `deck-s-${index}`;

describe('starterDeckButtons', () => {
  it('matches her scenes, expressions and mic', () => {
    const buttons = starterDeckButtons(status(), ids);
    expect(buttons.map((button) => button.label)).toEqual([
      'Starting',
      'Live',
      'BRB',
      'Cry',
      'Hearts',
      'Angry',
      'Mute Mic',
      'End Stream',
    ]);
    expect(buttons.slice(0, 3).map((button) => button.action)).toEqual([
      { type: 'scene', scene: 'Intro - Starting Soon' },
      { type: 'scene', scene: 'Main' },
      { type: 'scene', scene: 'Be Right Back' },
    ]);
    expect(buttons[3]!.action).toMatchObject({
      type: 'hotkey',
      hotkey: { id: '2'.repeat(32), name: 'EXP - Crying' },
      kind: 'expression',
    });
    expect(buttons[4]!.action).toMatchObject({ hotkey: { name: 'Heart Eyes' } });
    expect(buttons[5]!.action).toMatchObject({ hotkey: { name: 'Mad' } });
    expect(buttons[6]!.action).toEqual({ type: 'mute', input: 'Shure MV7', mode: 'toggle' });
    expect(buttons[7]!.action).toEqual({ type: 'stream', mode: 'stop' });
    expect(new Set(buttons.map((button) => button.id)).size).toBe(buttons.length);
  });

  it('lets mods press every starter button, End Stream included', () => {
    for (const button of starterDeckButtons(status(), ids)) expect(button.mods).toBe(true);
  });

  it('leaves placeholders to edit when OBS and VTube Studio aren’t there', () => {
    const buttons = starterDeckButtons(null, ids);
    expect(buttons[0]!.action).toEqual({ type: 'scene', scene: 'Starting Soon' });
    expect(buttons[2]!.action).toEqual({ type: 'scene', scene: 'BRB' });
    expect(buttons[3]!.action).toMatchObject({ hotkey: { id: '', name: 'Cry' } });
    expect(buttons[6]!.action).toEqual({ type: 'mute', input: 'Mic/Aux', mode: 'toggle' });
    // They still save once named (placeholders are valid names).
    const deck = twitchChatConfigSchema.parse({ deck: { buttons } }).deck;
    expect(deckProblem(deck)).toBeNull();
  });

  it('never matches one scene twice', () => {
    const buttons = starterDeckButtons(
      status({ obs: { ...status().obs!, scenes: ['Live'] } }),
      ids,
    );
    expect(buttons[1]!.action).toEqual({ type: 'scene', scene: 'Live' });
    expect(buttons[0]!.action).toEqual({ type: 'scene', scene: 'Starting Soon' });
  });

  it('tries patterns in order', () => {
    expect(matchName(['Gameplay', 'Live'], [/^live$/i, /game/i])).toBe('Live');
    expect(matchName(['Gameplay'], [/^live$/i, /game/i])).toBe('Gameplay');
    expect(matchName([], [/x/])).toBeNull();
  });
});

describe('moveDeckButton', () => {
  it('moves a button and leaves the rest in order', () => {
    expect(moveDeckButton(['a', 'b', 'c', 'd'], 0, 2)).toEqual(['b', 'c', 'a', 'd']);
    expect(moveDeckButton(['a', 'b', 'c', 'd'], 3, 0)).toEqual(['d', 'a', 'b', 'c']);
    expect(moveDeckButton(['a', 'b'], 1, 1)).toEqual(['a', 'b']);
    expect(moveDeckButton(['a', 'b'], 5, 0)).toEqual(['a', 'b']);
    expect(moveDeckButton(['a', 'b', 'c'], 0, 99)).toEqual(['b', 'c', 'a']);
  });
});

describe('colours', () => {
  it('has the deck’s own colours and works out a custom one', () => {
    expect(deckButtonColors('green').face).toBe('#a9cf8f');
    const light = deckButtonColors('#ffeeaa');
    expect(light.face).toBe('#ffeeaa');
    expect(light.ink).toBe('#2b1a15');
    expect(light.edge).not.toBe(light.face);
    expect(deckButtonColors('#1b2a4a').ink).toBe('#fffaf0');
    // Anything else falls back to pink rather than reaching the page's CSS.
    expect(deckButtonColors('red;background:url(x)').face).toBe(deckButtonColors('pink').face);
  });
});

describe('checks before saving', () => {
  it('names what’s missing', () => {
    expect(deckButtonProblem(blankDeckButton('deck-1', 'scene'))).not.toBeNull();
    expect(
      deckButtonProblem({
        ...blankDeckButton('deck-1', 'scene'),
        action: { type: 'scene', scene: 'BRB' },
      }),
    ).toBeNull();
    expect(blankDeckButton('deck-2', 'stream-start').mods).toBe(false);
    expect(blankDeckButton('deck-3', 'stream-stop').mods).toBe(true);
  });

  it('flags a button whose model action was deleted', () => {
    const { deck } = twitchChatConfigSchema.parse({
      deck: {
        buttons: [
          {
            id: 'deck-1',
            label: 'Wave',
            icon: 'star',
            color: 'pink',
            action: { type: 'model-action', actionId: 'gone' },
          },
        ],
      },
    });
    expect(deckProblem(deck, { actions: [] })).toMatch(/Wave/);
  });
});
