import {
  TWITCH_MODEL_ACTIONS_MAX,
  TWITCH_MODEL_ACTION_SUGGESTIONS,
  bonkHotkeyMissing,
  findBonkHotkey,
  modelActionDefaultsForHotkey,
  type TwitchBonkModelHotkey,
  type TwitchModelAction,
  type TwitchModelActionKind,
  type TwitchModelActionsConfig,
  type TwitchModelExpressionMode,
  type TwitchModelHotkeyRef,
} from '@refx/shared';

/**
 * Pure helpers for the Model page (model actions: VTube Studio hotkeys played
 * through the Bonk overlay): turning a hotkey into an action, the Type-H4
 * suggestions, the summary line of each action, and tidying before saving.
 */

export type ModelActions = TwitchModelActionsConfig;
export type ModelAction = TwitchModelAction;

export const MODEL_KIND_LABELS: Record<TwitchModelActionKind, string> = {
  animation: 'Animation',
  expression: 'Expression',
  other: 'Other hotkey',
};

export const MODEL_EXPRESSION_MODE_LABELS: Record<TwitchModelExpressionMode, string> = {
  timed: 'Switch on, then back off after a while',
  toggle: 'Toggle (on if off, off if on)',
  on: 'Always switch on',
  off: 'Always switch off',
};

/** What kind of action a VTube Studio hotkey type makes. */
export function modelKindForType(type: string): TwitchModelActionKind {
  if (type === 'TriggerAnimation') return 'animation';
  if (type === 'ToggleExpression') return 'expression';
  return 'other';
}

/** A readable name for a VTube Studio hotkey type ("TriggerAnimation" → "Animation"). */
export function modelHotkeyTypeLabel(type: string): string {
  if (type === 'TriggerAnimation') return 'Animation';
  if (type === 'ToggleExpression') return 'Expression';
  if (!type) return 'Hotkey';
  // "ChangeIdleAnimation" → "Change idle animation".
  const words = type.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** An action label from a hotkey name: "Anim Head Pat" → "Head Pat", "EXP - Hair OFF" → "Hair OFF". */
export function modelLabelFromHotkey(name: string): string {
  const cleaned = name
    .replace(/^\s*(anim(ation)?|exp(ression)?)\b\s*[-–:]?\s*/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  return (cleaned || name.trim() || 'Action').slice(0, 40);
}

const HOTKEY_ID = /^[0-9a-fA-F]{32}$/;

/**
 * How an action refers to a live hotkey: its id (when it looks like VTube
 * Studio's) and its name, or the id as the name for an unnamed hotkey.
 */
export function modelHotkeyRef(
  hotkey: Pick<TwitchBonkModelHotkey, 'id' | 'name'>,
): TwitchModelHotkeyRef {
  return {
    id: HOTKEY_ID.test(hotkey.id) ? hotkey.id : '',
    name: (hotkey.name.trim() || hotkey.id).slice(0, 64),
  };
}

/** A new action for one of the loaded model's hotkeys (no triggers yet). */
export function modelActionFromHotkey(hotkey: TwitchBonkModelHotkey, id: string): ModelAction {
  const kind = modelKindForType(hotkey.type);
  const defaults = modelActionDefaultsForHotkey(hotkey);
  return {
    id,
    enabled: true,
    label: modelLabelFromHotkey(hotkey.name),
    // An unnamed hotkey goes by its id (it's found by id first anyway).
    hotkey: modelHotkeyRef(hotkey),
    kind,
    length: defaults.length,
    expression: defaults.expression,
    command: { enabled: false, name: '', permission: 'everyone', cost: 0, userCooldown: 30 },
    reward: { enabled: false, title: '' },
    bits: { enabled: false, min: 100 },
    subs: false,
    giftSubs: false,
    follows: false,
    raids: false,
  };
}

/** A blank action to fill in by hand. */
export const blankModelAction = (id: string): ModelAction => ({
  ...modelActionFromHotkey({ id: '', name: '', type: 'TriggerAnimation', file: '' }, id),
  label: '',
});

/** Whether an action already presses this hotkey (same id, or same name ignoring case). */
export function modelActionUses(
  actions: readonly Pick<ModelAction, 'hotkey'>[],
  ref: TwitchModelHotkeyRef,
): boolean {
  return actions.some(
    (action) =>
      (ref.id !== '' && action.hotkey.id === ref.id) ||
      (ref.name.trim() !== '' &&
        action.hotkey.name.trim().toLowerCase() === ref.name.trim().toLowerCase()),
  );
}

export type ModelSuggestion = (typeof TWITCH_MODEL_ACTION_SUGGESTIONS)[number];

/** One suggested action and whether it's added already / on the loaded model. */
export interface ModelSuggestionRow {
  suggestion: ModelSuggestion;
  added: boolean;
  /** The live model's matching hotkey; null when it has none; undefined when it isn't known. */
  live: TwitchBonkModelHotkey | null | undefined;
}

/** The Type-H4 suggestions, checked against the actions and the live hotkey list. */
export function modelSuggestionRows(
  actions: readonly Pick<ModelAction, 'hotkey'>[],
  hotkeys: readonly TwitchBonkModelHotkey[] | null | undefined,
  /** The overlay's list is only part of the model's: a hotkey it lacks isn't known to be missing. */
  truncated = false,
): ModelSuggestionRow[] {
  return TWITCH_MODEL_ACTION_SUGGESTIONS.map((suggestion) => {
    if (!hotkeys)
      return { suggestion, added: modelActionUses(actions, suggestion.hotkey), live: undefined };
    const found = findBonkHotkey(hotkeys, suggestion.hotkey);
    return {
      suggestion,
      added: modelActionUses(actions, suggestion.hotkey),
      live:
        found ??
        (bonkHotkeyMissing(
          { hotkeys: [...hotkeys], hotkeysTruncated: truncated },
          suggestion.hotkey,
        )
          ? null
          : undefined),
    };
  });
}

/**
 * Add the suggestions not added yet (up to the limit). When the live model
 * has a suggested hotkey under another id (imported again), its live id is
 * used, so it matches straight away.
 */
export function addModelSuggestions(
  actions: readonly ModelAction[],
  hotkeys: readonly TwitchBonkModelHotkey[] | null | undefined,
  makeId: () => string,
  truncated = false,
): ModelAction[] {
  const next = [...actions];
  for (const row of modelSuggestionRows(actions, hotkeys, truncated)) {
    if (row.added || next.length >= TWITCH_MODEL_ACTIONS_MAX) continue;
    const hotkey =
      row.live && HOTKEY_ID.test(row.live.id)
        ? { id: row.live.id, name: row.suggestion.hotkey.name }
        : { ...row.suggestion.hotkey };
    next.push({
      ...row.suggestion,
      id: makeId(),
      hotkey,
      expression: { ...row.suggestion.expression },
      command: { ...row.suggestion.command },
      reward: { ...row.suggestion.reward },
      bits: { ...row.suggestion.bits },
    });
  }
  return next;
}

/** What sets an action off, in a few words ("!shake · 100+ bits · gift subs"). */
export function modelActionSummary(action: ModelAction, currency = 'points'): string {
  const parts: string[] = [];
  if (action.command.enabled && action.command.name) {
    parts.push(
      `!${action.command.name}${action.command.cost > 0 ? ` (${action.command.cost.toLocaleString('en-US')} ${currency})` : ''}`,
    );
  }
  if (action.reward.enabled && action.reward.title.trim()) {
    parts.push(`reward “${action.reward.title.trim()}”`);
  }
  if (action.bits.enabled) parts.push(`${action.bits.min.toLocaleString('en-US')}+ bits`);
  if (action.subs) parts.push('subs');
  if (action.giftSubs) parts.push('gift subs');
  if (action.follows) parts.push('follows');
  if (action.raids) parts.push('raids');
  return parts.length > 0 ? parts.join(' · ') : 'Only from the dashboard';
}

/**
 * Tidy before checking and saving: trimmed text, command names without "!".
 * Numbers of a trigger that is off are out of sight, so a bad one there goes
 * back to its first value instead of blocking the save.
 */
export function prepareModelActions(section: ModelActions): ModelActions {
  const first = blankModelAction('');
  return {
    ...section,
    actions: section.actions.map((action) => ({
      ...action,
      label: action.label.trim(),
      hotkey: { id: action.hotkey.id.trim(), name: action.hotkey.name.trim() },
      command: {
        ...action.command,
        name: action.command.name.trim().toLowerCase().replace(/^!+/, ''),
        ...(!action.command.enabled && {
          cost: isWhole(action.command.cost, 0, Number.MAX_SAFE_INTEGER)
            ? action.command.cost
            : first.command.cost,
          userCooldown: isWhole(action.command.userCooldown, 0, 3600)
            ? action.command.userCooldown
            : first.command.userCooldown,
        }),
      },
      bits:
        action.bits.enabled || isWhole(action.bits.min, 1, 1_000_000)
          ? action.bits
          : { ...action.bits, min: first.bits.min },
      reward: { ...action.reward, title: action.reward.title.trim() },
    })),
  };
}

const isWhole = (value: number, min: number, max: number) =>
  Number.isInteger(value) && value >= min && value <= max;

/** A readable problem before the schema's own checks (empty number boxes and such). */
export function modelActionsProblem(section: ModelActions): string | null {
  if (!isWhole(section.globalCooldown, 0, 600)) return 'Channel cooldown: use 0 to 600 seconds.';
  if (section.actions.length > TWITCH_MODEL_ACTIONS_MAX) {
    return `${TWITCH_MODEL_ACTIONS_MAX} model actions at most.`;
  }
  for (const action of section.actions) {
    const name = action.label.trim() || 'An action';
    if (!action.label.trim()) return 'Give every model action a name.';
    if (!action.hotkey.name.trim()) {
      return `${name}: pick a hotkey from the model, or type its name.`;
    }
    if (action.kind !== 'expression' && !(action.length >= 0.5 && action.length <= 60)) {
      return `${name}: length: use 0.5 to 60 seconds.`;
    }
    if (action.kind === 'expression' && action.expression.mode === 'timed') {
      if (!isWhole(action.expression.seconds, 1, 600)) {
        return `${name}: switch back after 1 to 600 seconds.`;
      }
    }
    if (!isWhole(action.command.cost, 0, Number.MAX_SAFE_INTEGER)) {
      return `${name}: the cost has to be a whole number.`;
    }
    if (!isWhole(action.command.userCooldown, 0, 3600)) {
      return `${name}: per-viewer cooldown: use 0 to 3600 seconds.`;
    }
    if (!isWhole(action.bits.min, 1, 1_000_000)) {
      return `${name}: minimum bits: use 1 to 1,000,000.`;
    }
  }
  return null;
}
