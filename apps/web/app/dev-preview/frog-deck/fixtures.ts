import {
  TWITCH_DECK_BUTTONS_MAX,
  TWITCH_DECK_LABEL_MAX,
  emptyDeckObsStatus,
  twitchChatConfigSchema,
  type DeckApp,
  type TwitchBonkOverlayStatus,
  type TwitchChatConfig,
} from '@refx/shared';
import type { DeckDeviceRow } from '../../../lib/frog-deck-device-admin';

/**
 * DEV ONLY: made-up Frog Deck data for the previews (/dev-preview/frog-deck
 * and /dev-preview/frog-deck-mod): an overlay connected to OBS (or Streamlabs
 * Desktop) and VTube Studio, and a deck like the starter one plus a few extras.
 */

export const PREVIEW_GUILD_ID = '100000000000000001';

/**
 * Two Frog Deck devices for the Devices card (the 2-pack): hers, online on
 * the latest firmware, and a mod's, never set up. `now`: the page's render time.
 */
export function previewDevices(now: number): DeckDeviceRow[] {
  return [
    {
      id: 'desk000001',
      name: 'Desk deck',
      kind: 'streamer',
      createdAt: new Date(now - 3 * 86_400_000).toISOString(),
      lastSeen: now - 4_000,
      firmware: '1.0.0',
      driver: 'st7789',
      masked: 'https://thesleepyfroggo.com/api/deck-device/…Q2xX',
    },
    {
      id: 'mods000002',
      name: 'Mod deck',
      kind: 'mods',
      createdAt: new Date(now - 86_400_000).toISOString(),
      lastSeen: null,
      firmware: null,
      driver: null,
      masked: 'https://thesleepyfroggo.com/api/deck-device/…mZQ9',
    },
  ];
}
const HOTKEY = (n: number) => `${'0'.repeat(31)}${n}`;

export function previewStatus(
  obsState: 'connected' | 'unreachable' | 'none' = 'connected',
  app: DeckApp = 'obs',
): TwitchBonkOverlayStatus {
  return {
    at: Date.now(),
    vts: 'connected',
    model: { id: 'model-froggo', name: 'Sleepy Froggo' },
    calibrated: true,
    calibration: { step: 'done', message: null },
    hotkeys: [
      { id: HOTKEY(1), name: 'Cry', type: 'ToggleExpression', file: 'cry.exp3.json' },
      { id: HOTKEY(2), name: 'Hearts', type: 'ToggleExpression', file: 'hearts.exp3.json' },
      { id: HOTKEY(3), name: 'Angry', type: 'ToggleExpression', file: 'angry.exp3.json' },
      { id: HOTKEY(4), name: 'Wave', type: 'TriggerAnimation', file: 'wave.motion3.json' },
    ],
    obs:
      obsState === 'none'
        ? undefined
        : obsState === 'unreachable'
          ? { ...emptyDeckObsStatus('unreachable'), app }
          : {
              app,
              state: 'connected',
              scene: 'Live',
              scenes: ['Starting Soon', 'Live', 'BRB', 'Ending'],
              inputs: [
                { name: 'Mic/Aux', muted: true },
                { name: 'Desktop Audio', muted: false },
              ],
              // Streamlabs can't report or control media.
              media: app === 'streamlabs' ? [] : [{ name: 'BGM', state: 'playing' }],
              items: [
                { scene: 'Live', source: 'Webcam', id: 3, enabled: true },
                { scene: 'Live', source: 'Rain', id: 5, enabled: false },
              ],
              streaming: true,
              results: [],
            },
  };
}

const deck = {
  columns: 4,
  modsEnabled: true,
  buttons: [
    {
      id: 'deck-1',
      label: 'Starting',
      icon: 'clapperboard',
      color: 'green',
      action: { type: 'scene', scene: 'Starting Soon' },
    },
    {
      id: 'deck-2',
      label: 'Live',
      icon: 'radio',
      color: 'green',
      action: { type: 'scene', scene: 'Live' },
    },
    {
      id: 'deck-3',
      label: 'BRB',
      icon: 'coffee',
      color: 'green',
      action: { type: 'scene', scene: 'BRB' },
    },
    {
      id: 'deck-4',
      label: 'Ending',
      icon: 'moon',
      color: 'green',
      action: { type: 'scene', scene: 'Ending' },
    },
    {
      id: 'deck-5',
      label: 'Cry',
      icon: 'frown',
      color: 'pink',
      action: {
        type: 'hotkey',
        hotkey: { id: HOTKEY(1), name: 'Cry' },
        kind: 'expression',
        expression: { mode: 'timed', seconds: 15 },
      },
    },
    {
      id: 'deck-6',
      label: 'Hearts',
      icon: 'heart',
      color: 'pink',
      action: {
        type: 'hotkey',
        hotkey: { id: HOTKEY(2), name: 'Hearts' },
        kind: 'expression',
        expression: { mode: 'timed', seconds: 15 },
      },
    },
    {
      id: 'deck-7',
      label: 'Angry',
      icon: 'angry',
      color: 'pink',
      action: {
        type: 'hotkey',
        hotkey: { id: HOTKEY(3), name: 'Angry' },
        kind: 'expression',
        expression: { mode: 'timed', seconds: 15 },
      },
    },
    {
      id: 'deck-8',
      label: 'Mute Mic',
      icon: 'mic-off',
      color: 'cream',
      action: { type: 'mute', input: 'Mic/Aux', mode: 'toggle' },
    },
    {
      id: 'deck-9',
      label: 'BGM',
      icon: 'music',
      color: '#b9a3e3',
      action: { type: 'media', input: 'BGM', mode: 'toggle' },
    },
    {
      id: 'deck-10',
      label: 'Rain',
      icon: '🌧️',
      color: 'cream',
      action: { type: 'source', scene: 'Live', source: 'Rain', mode: 'toggle' },
    },
    {
      id: 'deck-11',
      label: 'Hydrate!',
      icon: 'message',
      color: 'cream',
      action: { type: 'say', message: 'Hydration check! Everyone grab a sip 🐸' },
    },
    {
      id: 'deck-12',
      label: 'End Stream',
      icon: 'power',
      color: 'pink',
      action: { type: 'stream', mode: 'stop' },
    },
  ],
};

/** As many buttons as a deck holds, with labels as long as they get. */
export function manyButtons(
  buttons: TwitchChatConfig['deck']['buttons'],
): TwitchChatConfig['deck']['buttons'] {
  return Array.from({ length: TWITCH_DECK_BUTTONS_MAX }, (_, i) => {
    const button = buttons[i % buttons.length]!;
    const label =
      i % 3 === 1 ? 'Supercalifragilistic Froggo'.slice(0, TWITCH_DECK_LABEL_MAX) : button.label;
    return { ...button, id: `many-${i}`, label };
  });
}

export function previewConfig(
  options: { empty?: boolean; modsEnabled?: boolean } = {},
): TwitchChatConfig {
  return twitchChatConfigSchema.parse({
    channel: 'thesleepyfroggo',
    points: { enabled: true, name: 'Ribbits' },
    rewards: { viewerSite: true },
    deck: {
      ...deck,
      modsEnabled: options.modsEnabled ?? true,
      buttons: options.empty ? [] : deck.buttons,
    },
  });
}
