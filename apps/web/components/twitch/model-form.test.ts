import {
  TWITCH_MODEL_ACTIONS_MAX,
  twitchChatConfigProblems,
  twitchChatConfigSchema,
  type TwitchBonkModelHotkey,
} from '@refx/shared';
import { describe, expect, it } from 'vitest';
import {
  addModelSuggestions,
  blankModelAction,
  modelActionFromHotkey,
  modelActionSummary,
  modelActionUses,
  modelActionsProblem,
  modelHotkeyTypeLabel,
  modelKindForType,
  modelLabelFromHotkey,
  modelSuggestionRows,
  prepareModelActions,
} from './model-form';

const hotkey = (over: Partial<TwitchBonkModelHotkey>): TwitchBonkModelHotkey => ({
  id: 'a'.repeat(32),
  name: 'Anim Shake',
  type: 'TriggerAnimation',
  file: 'Anim Shake.motion3.json',
  ...over,
});

let counter = 0;
const makeId = () => `act-test${(counter += 1)}`;

const section = (actions: unknown[] = [], over: Record<string, unknown> = {}) =>
  twitchChatConfigSchema.parse({ modelActions: { enabled: true, actions, ...over } }).modelActions;

describe('model actions from hotkeys', () => {
  it('names and sorts hotkeys sensibly', () => {
    expect(modelKindForType('TriggerAnimation')).toBe('animation');
    expect(modelKindForType('ToggleExpression')).toBe('expression');
    expect(modelKindForType('ReloadTextures')).toBe('other');
    expect(modelHotkeyTypeLabel('ChangeIdleAnimation')).toBe('Change idle animation');
    expect(modelHotkeyTypeLabel('ToggleExpression')).toBe('Expression');
    expect(modelLabelFromHotkey('Anim Head Pat')).toBe('Head Pat');
    expect(modelLabelFromHotkey('EXP - Hair OFF')).toBe('Hair OFF');
    expect(modelLabelFromHotkey('POSE - Mic')).toBe('POSE - Mic');
  });

  it('makes a valid action with no triggers yet', () => {
    const action = modelActionFromHotkey(
      hotkey({ name: 'EXP - Hair OFF', type: 'ToggleExpression' }),
      'act-x',
    );
    expect(action).toMatchObject({
      label: 'Hair OFF',
      hotkey: { id: 'a'.repeat(32), name: 'EXP - Hair OFF' },
      kind: 'expression',
      expression: { mode: 'timed', seconds: 15 },
      command: { enabled: false },
    });
    expect(
      twitchChatConfigProblems({ modelActions: { enabled: true, actions: [action] } }),
    ).toEqual([]);
    // An unnamed hotkey goes by its id; an odd id is left out.
    expect(modelActionFromHotkey(hotkey({ id: 'weird', name: '' }), 'act-y').hotkey).toEqual({
      id: '',
      name: 'weird',
    });
  });
});

describe('Type-H4 suggestions', () => {
  const live = [
    // Re-imported: a new id for Head Pat.
    hotkey({ id: 'b'.repeat(32), name: 'Anim Head Pat' }),
    hotkey({ id: 'ffcf66d18fb44cefb50bc8dcd9fd2fa3', name: 'Anim Shake' }),
  ];

  it('shows which are added and which the loaded model has', () => {
    const rows = modelSuggestionRows(
      [modelActionFromHotkey(hotkey({ id: 'ffcf66d18fb44cefb50bc8dcd9fd2fa3' }), 'act-1')],
      live,
    );
    expect(rows.map((row) => [row.suggestion.label, row.added, row.live?.id ?? null])).toEqual([
      ['Gift', false, null],
      ['Shake', true, 'ffcf66d18fb44cefb50bc8dcd9fd2fa3'],
      ['Head pat', false, 'b'.repeat(32)],
      ['Bit drop', false, null],
      ['Hair off', false, null],
    ]);
    expect(modelSuggestionRows([], null).every((row) => row.live === undefined)).toBe(true);
  });

  it('doesn’t call a suggestion missing when the live list was cut short', () => {
    const rows = modelSuggestionRows([], live, true);
    // Found ones stay found; the rest are unknown, not "not on the model".
    expect(rows.map((row) => row.live?.id ?? row.live)).toEqual([
      undefined,
      'ffcf66d18fb44cefb50bc8dcd9fd2fa3',
      'b'.repeat(32),
      undefined,
      undefined,
    ]);
  });

  it('adds the missing ones with fresh ids (and the live id), and saves', () => {
    const existing = [
      modelActionFromHotkey(hotkey({ id: 'ffcf66d18fb44cefb50bc8dcd9fd2fa3' }), 'act-1'),
    ];
    const actions = addModelSuggestions(existing, live, makeId);
    expect(actions.map((action) => action.label)).toEqual([
      'Shake',
      'Gift',
      'Head pat',
      'Bit drop',
      'Hair off',
    ]);
    expect(actions.find((action) => action.label === 'Head pat')?.hotkey).toEqual({
      id: 'b'.repeat(32),
      name: 'Anim Head Pat',
    });
    expect(new Set(actions.map((action) => action.id)).size).toBe(5);
    expect(addModelSuggestions(actions, live, makeId)).toHaveLength(5);
    expect(twitchChatConfigProblems({ modelActions: { enabled: true, actions } })).toEqual([]);
  });

  it('stops at the limit', () => {
    const many = Array.from({ length: TWITCH_MODEL_ACTIONS_MAX - 2 }, (_, i) =>
      modelActionFromHotkey(
        hotkey({ id: i.toString(16).padStart(32, '0'), name: `Hotkey ${i}` }),
        `act-${i}`,
      ),
    );
    expect(addModelSuggestions(many, null, makeId)).toHaveLength(TWITCH_MODEL_ACTIONS_MAX);
  });

  it('knows an action uses a hotkey by id or by name', () => {
    const actions = [{ hotkey: { id: '', name: 'Anim Gift' } }];
    expect(modelActionUses(actions, { id: 'c'.repeat(32), name: 'anim gift' })).toBe(true);
    expect(modelActionUses(actions, { id: 'c'.repeat(32), name: 'Anim Shake' })).toBe(false);
  });
});

describe('summary, tidying and problems', () => {
  it('sums up the triggers', () => {
    const [, shake, , bits] = addModelSuggestions([], null, makeId);
    expect(modelActionSummary(shake!)).toBe('!shake');
    expect(
      modelActionSummary({ ...shake!, command: { ...shake!.command, cost: 1500 } }, 'flies'),
    ).toBe('!shake (1,500 flies)');
    expect(modelActionSummary(bits!)).toBe('100+ bits');
    expect(modelActionSummary(blankModelAction('act-z'))).toBe('Only from the dashboard');
  });

  it('tidies names before saving', () => {
    const action = {
      ...blankModelAction('act-t'),
      label: '  Pat  ',
      hotkey: { id: '', name: ' Anim Head Pat ' },
      command: {
        enabled: true,
        name: ' !HeadPat',
        permission: 'everyone' as const,
        cost: 0,
        userCooldown: 30,
      },
    };
    const tidy = prepareModelActions(section([], { actions: [] }));
    expect(tidy.actions).toEqual([]);
    const [prepared] = prepareModelActions({ ...section(), actions: [action] }).actions;
    expect(prepared).toMatchObject({
      label: 'Pat',
      hotkey: { name: 'Anim Head Pat' },
      command: { name: 'headpat' },
    });
  });

  it('puts a bad number of a trigger that is off back, and leaves one that is on', () => {
    const blank = blankModelAction('x');
    const command = { ...blank.command, cost: Number.NaN, userCooldown: 9999 };
    const bits = { ...blank.bits, min: Number.NaN };
    const tidy = (enabled: boolean) =>
      prepareModelActions({
        ...section(),
        actions: [{ ...blank, command: { ...command, enabled }, bits: { ...bits, enabled } }],
      }).actions[0]!;
    expect(tidy(false).command).toMatchObject({ cost: 0, userCooldown: 30 });
    expect(tidy(false).bits.min).toBe(100);
    expect(tidy(true).command).toMatchObject({ cost: Number.NaN, userCooldown: 9999 });
    expect(tidy(true).bits.min).toBeNaN();
    const kept = { ...blank, command: { ...blank.command, cost: 50 } };
    expect(prepareModelActions({ ...section(), actions: [kept] }).actions[0]!.command.cost).toBe(
      50,
    );
  });

  it('adds interact expressions as timed 3 s and animations with their length', () => {
    const squeeze = modelActionFromHotkey(
      { id: '', name: 'INTERACT - Squeeze', type: 'ToggleExpression', file: '' },
      'a',
    );
    expect(squeeze.expression).toEqual({ mode: 'timed', seconds: 3 });
    const gift = modelActionFromHotkey(
      { id: '', name: 'Anim Gift', type: 'TriggerAnimation', file: '' },
      'b',
    );
    expect(gift.length).toBe(4.5);
  });

  it('checks the length of animations', () => {
    const bad = {
      ...blankModelAction('x'),
      label: 'A',
      hotkey: { id: '', name: 'Anim X' },
      length: 0,
    };
    expect(modelActionsProblem({ ...section(), actions: [bad] })).toMatch(/length/);
  });

  it('explains empty boxes before the schema does', () => {
    const blank = blankModelAction('act-b');
    expect(modelActionsProblem(section())).toBeNull();
    expect(modelActionsProblem({ ...section(), globalCooldown: Number.NaN })).toMatch(
      /Channel cooldown/,
    );
    expect(modelActionsProblem({ ...section(), actions: [blank] })).toBe(
      'Give every model action a name.',
    );
    expect(modelActionsProblem({ ...section(), actions: [{ ...blank, label: 'Wave' }] })).toBe(
      'Wave: pick a hotkey from the model, or type its name.',
    );
    expect(
      modelActionsProblem({
        ...section(),
        actions: [
          {
            ...blank,
            label: 'Hair',
            hotkey: { id: '', name: 'EXP - Hair OFF' },
            kind: 'expression',
            expression: { mode: 'timed', seconds: 0 },
          },
        ],
      }),
    ).toBe('Hair: switch back after 1 to 600 seconds.');
  });
});
