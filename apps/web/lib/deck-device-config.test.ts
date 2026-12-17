import { describe, expect, it } from 'vitest';
import {
  DECK_DEVICE_LIT,
  DECK_DEVICE_LIT_WORDS,
  deckDeviceLitFromBadge,
  twitchChatConfigSchema,
  withoutDeckDeviceNonces,
  type DeckApp,
  type DeckMediaState,
  type TwitchDeckAction,
} from '@refx/shared';
import {
  storedDeckDevices,
  stripIncomingDeckDevices,
  withDeckDevices,
  withoutDeckDevices,
} from './deck-device-config';
import { DECK_LIVE_NONE, deckButtonState, deckItemKey, type DeckLive } from './frog-deck';

/**
 * The device list stays on the server: pages get no devices, a save keeps
 * the stored list whatever it was given (a stale tab, an old backup), and
 * every badge the web deck can show has a code for the device.
 */

const desk = {
  id: 'desk000001',
  name: 'Desk deck',
  kind: 'streamer',
  nonce: 'nonce-desk-aaaaaaaaaaaa',
  createdAt: '2026-12-17T10:00:00.000Z',
};
const stored = twitchChatConfigSchema.parse({
  channel: 'thesleepyfroggo',
  deck: { devices: [desk] },
});

describe('keeping devices on the server', () => {
  it('gives pages the config without devices', () => {
    const page = withoutDeckDevices(stored);
    expect(page.deck.devices).toEqual([]);
    expect(page.channel).toBe('thesleepyfroggo');
    expect(JSON.stringify(page)).not.toContain(desk.nonce);
    // The original is untouched.
    expect(stored.deck.devices).toHaveLength(1);
    expect(withoutDeckDevices(null)).toBeNull();
    expect(withoutDeckDevices({ channel: 'x' })).toEqual({ channel: 'x' });
  });

  it('drops the devices a save was given and puts the stored ones back', () => {
    const forged = {
      ...stored,
      deck: {
        ...stored.deck,
        devices: [{ ...desk, id: 'evil000000', nonce: 'nonce-evil-cccccccccccc' }],
      },
    };
    const incoming = twitchChatConfigSchema.parse(stripIncomingDeckDevices(forged));
    expect(incoming.deck.devices).toEqual([]);
    const saved = twitchChatConfigSchema.parse(
      withDeckDevices(incoming, storedDeckDevices(stored)),
    );
    expect(saved.deck.devices).toEqual(stored.deck.devices);

    // A backup exported without nonces still parses once its devices are taken out.
    const backup = withoutDeckDeviceNonces(stored);
    expect(twitchChatConfigSchema.safeParse(backup).success).toBe(false);
    expect(twitchChatConfigSchema.safeParse(stripIncomingDeckDevices(backup)).success).toBe(true);
  });

  it('reads only real devices from what is stored', () => {
    expect(storedDeckDevices(null)).toEqual([]);
    expect(storedDeckDevices({ deck: { devices: 'no' } })).toEqual([]);
    expect(
      storedDeckDevices({
        deck: {
          devices: [
            desk,
            { ...desk },
            { ...desk, id: 'BAD' },
            { ...desk, id: 'other00000', name: 'DESK DECK' },
          ],
        },
      }),
    ).toEqual([desk]);
  });
});

describe('lit states for the device', () => {
  it('has a code for every badge the web deck shows', () => {
    const connected: DeckLive = {
      ...DECK_LIVE_NONE,
      overlay: true,
      obs: 'connected',
      app: 'obs' as DeckApp,
    };
    const actions: TwitchDeckAction[] = [
      { type: 'scene', scene: 'Live' },
      { type: 'mute', input: 'Mic', mode: 'toggle' },
      { type: 'stream', mode: 'stop' },
      { type: 'source', scene: 'Live', source: 'Cam', mode: 'toggle' },
      { type: 'media', input: 'BGM', mode: 'toggle' },
    ] as TwitchDeckAction[];
    const lives: DeckLive[] = [];
    for (const flag of [true, false]) {
      for (const media of ['playing', 'paused', 'stopped'] as DeckMediaState[]) {
        lives.push({
          ...connected,
          scene: flag ? 'Live' : null,
          streaming: flag,
          muted: { Mic: flag },
          shown: { [deckItemKey('Live', 'Cam')]: flag },
          media: { BGM: media },
        });
      }
    }
    const badges = new Set<string>();
    for (const live of lives) {
      for (const action of actions) {
        const badge = deckButtonState({ action }, live).badge;
        if (badge) badges.add(badge);
      }
    }
    expect(badges.size).toBeGreaterThanOrEqual(DECK_DEVICE_LIT.length);
    for (const badge of badges) expect(deckDeviceLitFromBadge(badge), badge).not.toBeNull();
    for (const code of DECK_DEVICE_LIT)
      expect(badges.has(DECK_DEVICE_LIT_WORDS[code]), code).toBe(true);
  });
});
