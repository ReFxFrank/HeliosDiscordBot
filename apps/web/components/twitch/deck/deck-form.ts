import {
  DECK_HEX_COLOR,
  TWITCH_DECK_BUTTONS_MAX,
  deckModsDefault,
  modelActionDefaultsForHotkey,
  twitchDeckButtonSchema,
  type TwitchBonkOverlayStatus,
  type TwitchDeckAction,
  type TwitchDeckActionType,
  type TwitchDeckButton,
  type TwitchDeckConfig,
  type TwitchModelActionsConfig,
} from '@refx/shared';

/**
 * The Frog Deck editor's helpers: new buttons, the starter set, reordering,
 * colours and the checks before saving. Pure, so they're tested on their own.
 */

/** What the "What it does" picker offers, in order. */
export type DeckChoice = Exclude<TwitchDeckActionType, 'stream'> | 'stream-start' | 'stream-stop';

export const DECK_ACTION_CHOICES: readonly {
  type: DeckChoice;
  label: string;
  group: 'OBS' | 'VTube Studio' | 'Chat';
}[] = [
  { type: 'scene', label: 'Switch scene', group: 'OBS' },
  { type: 'mute', label: 'Mute / unmute audio', group: 'OBS' },
  { type: 'stream-start', label: 'Go live (start stream)', group: 'OBS' },
  { type: 'stream-stop', label: 'End stream', group: 'OBS' },
  { type: 'source', label: 'Show / hide a source', group: 'OBS' },
  { type: 'media', label: 'Play / pause media', group: 'OBS' },
  { type: 'hotkey', label: 'Expression or hotkey', group: 'VTube Studio' },
  { type: 'model-action', label: 'Saved model action', group: 'VTube Studio' },
  { type: 'model-reset', label: 'Reset model', group: 'VTube Studio' },
  { type: 'say', label: 'Say in chat', group: 'Chat' },
];

export function deckChoiceOf(action: TwitchDeckAction): DeckChoice {
  if (action.type === 'stream') return action.mode === 'start' ? 'stream-start' : 'stream-stop';
  return action.type;
}

/** A fresh action of this kind (names left blank for the streamer to pick). */
export function blankDeckAction(choice: DeckChoice): TwitchDeckAction {
  switch (choice) {
    case 'scene':
      return { type: 'scene', scene: '' };
    case 'mute':
      return { type: 'mute', input: '', mode: 'toggle' };
    case 'stream-start':
      return { type: 'stream', mode: 'start' };
    case 'stream-stop':
      return { type: 'stream', mode: 'stop' };
    case 'source':
      return { type: 'source', scene: '', source: '', mode: 'toggle' };
    case 'media':
      return { type: 'media', input: '', mode: 'toggle' };
    case 'hotkey':
      return {
        type: 'hotkey',
        hotkey: { id: '', name: '' },
        kind: 'expression',
        length: 5,
        expression: { mode: 'timed', seconds: 15 },
      };
    case 'model-action':
      return { type: 'model-action', actionId: '' };
    case 'model-reset':
      return { type: 'model-reset' };
    case 'say':
      return { type: 'say', message: '' };
  }
}

/** A sensible icon and label for a new button of this kind. */
const CHOICE_LOOKS: Record<DeckChoice, { icon: string; label: string; color: string }> = {
  scene: { icon: 'clapperboard', label: 'Scene', color: 'green' },
  mute: { icon: 'mic-off', label: 'Mute Mic', color: 'cream' },
  'stream-start': { icon: 'radio', label: 'Go Live', color: 'green' },
  'stream-stop': { icon: 'power', label: 'End Stream', color: 'pink' },
  source: { icon: 'eye', label: 'Show / Hide', color: 'cream' },
  media: { icon: 'music', label: 'Play BGM', color: 'green' },
  hotkey: { icon: 'sparkles', label: 'Expression', color: 'pink' },
  'model-action': { icon: 'star', label: 'Model action', color: 'pink' },
  'model-reset': { icon: 'refresh', label: 'Reset model', color: 'cream' },
  say: { icon: 'message', label: 'Say', color: 'cream' },
};

export function deckChoiceLook(choice: DeckChoice): { icon: string; label: string; color: string } {
  return CHOICE_LOOKS[choice];
}

/** A new button: mods may press it unless it starts the stream. */
export function blankDeckButton(id: string, choice: DeckChoice = 'scene'): TwitchDeckButton {
  const action = blankDeckAction(choice);
  const look = CHOICE_LOOKS[choice];
  return {
    id,
    label: look.label,
    icon: look.icon,
    color: look.color,
    mods: deckModsDefault(action),
    action,
  };
}

/** Move a button from one place to another (drag and drop, or the arrow buttons). */
export function moveDeckButton<T>(buttons: readonly T[], from: number, to: number): T[] {
  if (from === to || from < 0 || from >= buttons.length) return [...buttons];
  const next = [...buttons];
  const [moved] = next.splice(from, 1);
  next.splice(Math.max(0, Math.min(to, next.length)), 0, moved as T);
  return next;
}

/** The first name in `names` matching any pattern, trying the patterns in order. */
export function matchName(names: readonly string[], patterns: readonly RegExp[]): string | null {
  for (const pattern of patterns) {
    const hit = names.find((name) => pattern.test(name));
    if (hit) return hit;
  }
  return null;
}

const SCENE_STARTERS = [
  {
    label: 'Starting',
    icon: 'clapperboard',
    fallback: 'Starting Soon',
    patterns: [/start/i, /soon/i, /intro/i],
  },
  {
    label: 'Live',
    icon: 'radio',
    fallback: 'Live',
    patterns: [/^live$/i, /live/i, /main/i, /chat/i, /game/i],
  },
  {
    label: 'BRB',
    icon: 'coffee',
    fallback: 'BRB',
    patterns: [/brb/i, /be right back/i, /break/i, /away/i, /afk/i],
  },
] as const;

const EXPRESSION_STARTERS = [
  { label: 'Cry', icon: 'frown', patterns: [/cry/i, /tear/i, /sad/i] },
  { label: 'Hearts', icon: 'heart', patterns: [/heart/i, /love/i] },
  { label: 'Angry', icon: 'angry', patterns: [/angry/i, /mad/i, /rage/i] },
] as const;

const MIC_PATTERNS = [
  /mic/i,
  /aux/i,
  /microphone/i,
  /wave ?link/i,
  /yeti/i,
  /shure/i,
  /rode/i,
  /voice/i,
];

/**
 * The starter deck for an empty one: Starting / Live / BRB scenes, Cry /
 * Hearts / Angry expressions, Mute Mic and End Stream. Names are matched
 * from what the overlay sees in OBS and VTube Studio when it can; otherwise
 * they're placeholders for her to edit.
 */
export function starterDeckButtons(
  status: TwitchBonkOverlayStatus | null,
  newId: (index: number) => string,
): TwitchDeckButton[] {
  const scenes = status?.obs?.state === 'connected' ? status.obs.scenes : [];
  const inputs =
    status?.obs?.state === 'connected' ? status.obs.inputs.map((input) => input.name) : [];
  const hotkeys = status?.hotkeys ?? [];
  const expressions = hotkeys.filter((hotkey) => hotkey.type === 'ToggleExpression');
  const buttons: TwitchDeckButton[] = [];
  const add = (button: Omit<TwitchDeckButton, 'id' | 'mods'>) =>
    buttons.push({ ...button, id: newId(buttons.length), mods: deckModsDefault(button.action) });

  const usedScenes = new Set<string>();
  for (const starter of SCENE_STARTERS) {
    const match = matchName(
      scenes.filter((scene) => !usedScenes.has(scene)),
      starter.patterns,
    );
    if (match) usedScenes.add(match);
    add({
      label: starter.label,
      icon: starter.icon,
      color: 'green',
      action: { type: 'scene', scene: match ?? starter.fallback },
    });
  }
  for (const starter of EXPRESSION_STARTERS) {
    const names = (expressions.length > 0 ? expressions : hotkeys).map((hotkey) => hotkey.name);
    const match = matchName(names, starter.patterns);
    const hotkey = match ? hotkeys.find((entry) => entry.name === match) : undefined;
    const defaults = modelActionDefaultsForHotkey({
      name: match ?? starter.label,
      type: hotkey?.type ?? 'ToggleExpression',
    });
    add({
      label: starter.label,
      icon: starter.icon,
      color: 'pink',
      action: {
        type: 'hotkey',
        hotkey: {
          id: hotkey && /^[0-9a-fA-F]{32}$/.test(hotkey.id) ? hotkey.id : '',
          name: match ?? starter.label,
        },
        kind: defaults.kind,
        length: defaults.length,
        expression: defaults.expression,
      },
    });
  }
  add({
    label: 'Mute Mic',
    icon: 'mic-off',
    color: 'cream',
    action: {
      type: 'mute',
      input: matchName(inputs, MIC_PATTERNS) ?? inputs[0] ?? 'Mic/Aux',
      mode: 'toggle',
    },
  });
  add({
    label: 'End Stream',
    icon: 'power',
    color: 'pink',
    action: { type: 'stream', mode: 'stop' },
  });
  return buttons.slice(0, TWITCH_DECK_BUTTONS_MAX);
}

// ── Colours ─────────────────────────────────────────────────────────────────

/** The deck's own colours: face, the darker bottom edge, and the text. */
export const DECK_SWATCHES: Record<
  'pink' | 'green' | 'cream',
  { face: string; edge: string; ink: string }
> = {
  pink: { face: '#f4b9c4', edge: '#c9848f', ink: '#4a2c24' },
  green: { face: '#a9cf8f', edge: '#6f9e5d', ink: '#2f3f22' },
  cream: { face: '#fbf1de', edge: '#d8c29d', ink: '#4a2c24' },
};

function hexToRgb(hex: string): [number, number, number] {
  const value = parseInt(hex.slice(1), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

const toHex = (rgb: [number, number, number]) =>
  `#${rgb
    .map((part) =>
      Math.max(0, Math.min(255, Math.round(part)))
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;

/** How a button of this colour looks; a custom "#rrggbb" gets its own darker edge and a readable text colour. */
export function deckButtonColors(color: string): { face: string; edge: string; ink: string } {
  if (color === 'pink' || color === 'green' || color === 'cream') return DECK_SWATCHES[color];
  const hex = DECK_HEX_COLOR.test(color) ? color : DECK_SWATCHES.pink.face;
  const rgb = hexToRgb(hex);
  const edge = toHex([rgb[0] * 0.72, rgb[1] * 0.72, rgb[2] * 0.72]);
  // Relative luminance (sRGB), to pick dark or light text.
  const channel = (value: number) => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const luminance = 0.2126 * channel(rgb[0]) + 0.7152 * channel(rgb[1]) + 0.0722 * channel(rgb[2]);
  return { face: hex, edge, ink: luminance > 0.36 ? '#2b1a15' : '#fffaf0' };
}

// ── Before saving ───────────────────────────────────────────────────────────

/** The deck tidied for saving: labels and names trimmed. */
export function prepareDeck(deck: TwitchDeckConfig): TwitchDeckConfig {
  return {
    ...deck,
    buttons: deck.buttons.map((button) => ({ ...button, label: button.label.trim() })),
  };
}

/** The first problem with one button, in words, or null. */
export function deckButtonProblem(button: TwitchDeckButton): string | null {
  const parsed = twitchDeckButtonSchema.safeParse(button);
  if (parsed.success) return null;
  return parsed.error.issues[0]?.message ?? 'Finish this button first.';
}

/** The first problem with the deck ("Button “BRB”: Pick a scene."), or null. */
export function deckProblem(
  deck: TwitchDeckConfig,
  modelActions?: Pick<TwitchModelActionsConfig, 'actions'>,
): string | null {
  if (deck.buttons.length > TWITCH_DECK_BUTTONS_MAX) {
    return `A deck holds up to ${TWITCH_DECK_BUTTONS_MAX} buttons.`;
  }
  for (const [index, button] of deck.buttons.entries()) {
    const problem = deckButtonProblem(button);
    if (problem) return `Button “${button.label.trim() || index + 1}”: ${problem}`;
    if (
      button.action.type === 'model-action' &&
      modelActions &&
      !modelActions.actions.some(
        (action) => action.id === (button.action as { actionId: string }).actionId,
      )
    ) {
      return `Button “${button.label}”: pick one of your saved model actions.`;
    }
  }
  return null;
}
