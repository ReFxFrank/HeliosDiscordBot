import { describe, expect, it } from 'vitest';
import {
  DECK_DEVICE_IP_LIMITS,
  DECK_DEVICE_LIMITS,
  DECK_DEVICE_TIMING,
  DECK_DEVICE_LIT,
  DECK_DEVICE_LIT_ALERT,
  DECK_DEVICE_LIT_ON,
  DECK_DEVICE_LIT_WORDS,
  DECK_DEVICE_MESSAGES,
  DECK_DEVICE_TOKEN_LENGTH,
  deckButtonColors,
  deckButtonsForDevice,
  deckDeviceActor,
  deckDeviceDeck,
  deckDeviceDeckRequestSchema,
  deckDeviceDeckResponseSchema,
  deckDeviceErrorSchema,
  deckDeviceHelloRequestSchema,
  deckDeviceHelloResponseSchema,
  deckDeviceKey,
  deckDeviceLink,
  deckDeviceLitFromBadge,
  deckDevicePressBucket,
  deckDevicePressRequestSchema,
  deckDevicePressResponseSchema,
  deckDevicePressTarget,
  deckDeviceRev,
  deckDeviceStatusRequestSchema,
  deckDeviceStatusResponseSchema,
  deckDeviceText,
  deckDeviceTokenMessage,
  deckDevicesPublic,
  deckKeepDevices,
  maskDeckDeviceLink,
  parseDeckDeviceKey,
  parseDeckDeviceLink,
  readDeckDeviceInfo,
  TWITCH_DECK_DEVICES_MAX,
  twitchChatConfigProblems,
  twitchChatConfigSchema,
  twitchDeckDeviceSchema,
  withoutDeckDeviceNonces,
  type TwitchDeckConfig,
} from './index';

const GUILD = '123456789012345678';
const TOKEN = 'abcDEF_-0123456789abcdefghijklmn';
const KEY = `${GUILD}-dev0000001-${TOKEN}`;

const device = (extra: Record<string, unknown> = {}) => ({
  id: 'dev0000001',
  name: 'Desk deck',
  kind: 'streamer',
  nonce: 'n0nce-n0nce-n0nce-n0',
  createdAt: '2026-12-17T10:00:00.000Z',
  ...extra,
});

/** A parsed deck: a scene, a mic mute (mods), End Stream (mods) and Go Live. */
function deck(extra: Record<string, unknown> = {}): TwitchDeckConfig {
  return twitchChatConfigSchema.parse({
    deck: {
      columns: 4,
      modsEnabled: true,
      buttons: [
        {
          id: 'b-scene',
          label: 'Just Chatting',
          icon: 'monitor',
          color: 'green',
          mods: false,
          action: { type: 'scene', scene: 'Chat' },
        },
        {
          id: 'b-mic',
          label: 'Mic',
          icon: 'mic-off',
          color: 'cream',
          action: { type: 'mute', input: 'Mic/Aux' },
        },
        {
          id: 'b-end',
          label: 'End Stream',
          icon: 'power',
          color: '#1b2a4a',
          action: { type: 'stream', mode: 'stop' },
        },
        {
          id: 'b-live',
          label: 'Go Live 🐸',
          icon: '🐸',
          color: 'pink',
          action: { type: 'stream', mode: 'start' },
        },
      ],
      ...extra,
    },
  }).deck;
}

describe('device config', () => {
  it('parses saved configs from before devices (none linked)', () => {
    expect(twitchChatConfigSchema.parse({}).deck.devices).toEqual([]);
    expect(twitchChatConfigSchema.parse({ deck: { columns: 5 } }).deck.devices).toEqual([]);
  });

  it('reads a device and defaults its kind', () => {
    const { kind: _kind, ...noKind } = device();
    expect(twitchDeckDeviceSchema.parse(noKind).kind).toBe('streamer');
    expect(
      twitchDeckDeviceSchema.parse(device({ kind: 'mods', name: '  Mod deck ' })),
    ).toMatchObject({
      kind: 'mods',
      name: 'Mod deck',
    });
  });

  it('refuses bad ids, names, nonces, kinds and times', () => {
    for (const bad of [
      { id: 'dev-000001' },
      { id: 'DEV0000001' },
      { id: 'dev00001' },
      { name: '' },
      { name: '   ' },
      { name: 'x'.repeat(25) },
      { name: 'Desk\u0007deck' },
      { nonce: 'short' },
      { nonce: 'has spaces in the nonce!' },
      { kind: 'viewers' },
      { createdAt: 'yesterday' },
    ]) {
      expect(twitchDeckDeviceSchema.safeParse(device(bad)).success, JSON.stringify(bad)).toBe(
        false,
      );
    }
  });

  it('holds up to 8 devices with different ids and names', () => {
    const many = Array.from({ length: 9 }, (_, index) =>
      device({ id: `dev000000${index}`, name: `Deck ${index}` }),
    );
    expect(twitchChatConfigSchema.safeParse({ deck: { devices: many.slice(0, 8) } }).success).toBe(
      true,
    );
    expect(twitchChatConfigSchema.safeParse({ deck: { devices: many } }).success).toBe(false);

    const sameId = [device(), device({ name: 'Other' })];
    expect(twitchChatConfigSchema.safeParse({ deck: { devices: sameId } }).success).toBe(false);
    const sameName = [device(), device({ id: 'dev0000002', name: 'DESK DECK' })];
    expect(twitchChatConfigProblems({ deck: { devices: sameName } })).toEqual([
      'Device “DESK DECK”: Two devices share a name.',
    ]);
  });

  it('keeps the stored devices when the editor saves the deck', () => {
    const stored = deck({ devices: [device()] });
    const fromEditor = { ...deck(), columns: 5 };
    const { devices: _dropped, ...withoutDevices } = fromEditor;
    expect(deckKeepDevices(withoutDevices, stored)).toMatchObject({
      columns: 5,
      devices: [{ id: 'dev0000001' }],
    });
    // A stale tab still holding a removed device can't bring it back.
    const stale = {
      ...fromEditor,
      devices: [device(), device({ id: 'dev0000009', name: 'Gone' })],
    };
    expect(deckKeepDevices(stale, stored).devices).toHaveLength(1);
    expect(deckKeepDevices(fromEditor, null).devices).toEqual([]);
  });

  it('never hands out nonces', () => {
    const parsed = deck({ devices: [device()] });
    expect(deckDevicesPublic(parsed.devices)).toEqual([
      {
        id: 'dev0000001',
        name: 'Desk deck',
        kind: 'streamer',
        createdAt: '2026-12-17T10:00:00.000Z',
      },
    ]);
    const config = { channel: 'thesleepyfroggo', deck: parsed };
    const clean = withoutDeckDeviceNonces(config);
    expect(JSON.stringify(clean)).not.toContain('n0nce');
    expect(clean.deck.devices[0]).toMatchObject({ id: 'dev0000001', name: 'Desk deck' });
    // A copy: the config itself is untouched.
    expect(config.deck.devices[0]?.nonce).toBe('n0nce-n0nce-n0nce-n0');
    expect(withoutDeckDeviceNonces(null)).toBeNull();
    expect(withoutDeckDeviceNonces({ deck: {} })).toEqual({ deck: {} });
  });
});

describe('device keys and links', () => {
  it('splits a key even when the token has dashes', () => {
    expect(TOKEN).toHaveLength(DECK_DEVICE_TOKEN_LENGTH);
    expect(parseDeckDeviceKey(KEY)).toEqual({
      guildId: GUILD,
      deviceId: 'dev0000001',
      token: TOKEN,
    });
    expect(deckDeviceKey(GUILD, 'dev0000001', TOKEN)).toBe(KEY);
    for (const bad of [
      `${GUILD}-dev0000001-${TOKEN}x`,
      `${GUILD}-dev0000001-${TOKEN.slice(1)}`,
      `${GUILD}-dev-000001-${TOKEN}`,
      `12345-dev0000001-${TOKEN}`,
      `${GUILD}-${TOKEN}`,
      '',
      42,
    ]) {
      expect(parseDeckDeviceKey(bad), String(bad)).toBeNull();
    }
  });

  it('names the HMAC input with the purpose, guild, device and nonce', () => {
    expect(deckDeviceTokenMessage(GUILD, 'dev0000001', 'abc')).toBe(
      `deck-device:${GUILD}:dev0000001:abc`,
    );
  });

  it('reads pasted links like the setup page does', () => {
    const link = deckDeviceLink('https://thesleepyfroggo.com/', KEY);
    expect(link).toBe(`https://thesleepyfroggo.com/api/deck-device/${KEY}`);
    expect(parseDeckDeviceLink(`  ${link}/ `)).toEqual({
      origin: 'https://thesleepyfroggo.com',
      key: KEY,
      guildId: GUILD,
      deviceId: 'dev0000001',
      token: TOKEN,
    });
    expect(parseDeckDeviceLink(`http://localhost:3000/api/deck-device/${KEY}`)?.origin).toBe(
      'http://localhost:3000',
    );
    for (const bad of [
      link.replace('https:', 'http:'),
      `${link}?x=1`,
      `${link}#frag`,
      `${link}/status`,
      `https://user:pw@thesleepyfroggo.com/api/deck-device/${KEY}`,
      `https://thesleepyfroggo.com/overlay/bonk/${KEY}`,
      'not a link',
      null,
    ]) {
      expect(parseDeckDeviceLink(bad), String(bad)).toBeNull();
    }
  });

  it('masks a link down to its last 4 characters', () => {
    const masked = maskDeckDeviceLink(deckDeviceLink('https://thesleepyfroggo.com', KEY));
    expect(masked).toBe('https://thesleepyfroggo.com/api/deck-device/…klmn');
    expect(masked).not.toContain(GUILD);
    expect(maskDeckDeviceLink('nope')).toBe('');
  });

  it('logs and limits each device on its own', () => {
    expect(deckDeviceActor('Desk deck')).toBe('device:Desk deck');
    expect(deckDevicePressBucket('dev0000001')).toBe('device:dev0000001');
  });
});

describe('which buttons a device gets', () => {
  it('gives the streamer every button', () => {
    const result = deckButtonsForDevice(deck(), 'streamer');
    expect(result.off).toBe(false);
    expect(result.buttons.map((button) => button.id)).toEqual([
      'b-scene',
      'b-mic',
      'b-end',
      'b-live',
    ]);
  });

  it('gives mods only their buttons, and none while the mods deck is off', () => {
    expect(deckButtonsForDevice(deck(), 'mods').buttons.map((button) => button.id)).toEqual([
      'b-mic',
      'b-end',
    ]);
    expect(deckButtonsForDevice(deck({ modsEnabled: false }), 'mods')).toEqual({
      off: true,
      buttons: [],
    });
    expect(deckButtonsForDevice(deck({ modsEnabled: false }), 'streamer').buttons).toHaveLength(4);
  });

  it('only presses saved buttons the device may press', () => {
    expect(deckDevicePressTarget(deck(), 'streamer', 'b-live')).toMatchObject({
      ok: true,
      button: { id: 'b-live', action: { type: 'stream', mode: 'start' } },
    });
    expect(deckDevicePressTarget(deck(), 'mods', 'b-mic')).toMatchObject({ ok: true });
    expect(deckDevicePressTarget(deck(), 'mods', 'b-live')).toEqual({
      ok: false,
      reason: 'forbidden',
      message: DECK_DEVICE_MESSAGES.forbidden,
    });
    expect(deckDevicePressTarget(deck(), 'streamer', 'b-nope')).toMatchObject({
      ok: false,
      reason: 'gone',
    });
    expect(deckDevicePressTarget(deck({ modsEnabled: false }), 'mods', 'b-mic')).toEqual({
      ok: false,
      reason: 'unavailable',
      message: "The mods' deck is switched off.",
    });
    expect(deckDevicePressTarget(deck({ modsEnabled: false }), 'streamer', 'b-mic')).toMatchObject({
      ok: true,
    });
  });
});

describe('the deck a device draws', () => {
  it('sends small, ASCII buttons with colours and the confirm flag', () => {
    const payload = deckDeviceDeck(deck(), { name: 'Desk deck', kind: 'streamer' });
    expect(deckDeviceDeckResponseSchema.parse(payload)).toEqual(payload);
    expect(payload).toMatchObject({ name: 'Desk deck', kind: 'streamer', columns: 4 });
    expect(payload.off).toBeUndefined();
    expect(payload.buttons[0]).toEqual({
      id: 'b-scene',
      label: 'Just Chatting',
      icon: 'monitor',
      emoji: null,
      color: deckButtonColors('green').face,
      edge: deckButtonColors('green').edge,
      ink: deckButtonColors('green').ink,
      confirm: false,
    });
    expect(payload.buttons[2]).toMatchObject({ color: '#1b2a4a', ink: '#fffaf0', confirm: true });
    expect(payload.buttons[3]).toMatchObject({
      label: 'Go Live',
      icon: null,
      emoji: '🐸',
      confirm: true,
    });
    // Well under what an ESP32 parses comfortably.
    expect(JSON.stringify(payload).length).toBeLessThan(1_000);
  });

  it('tells a mods device when its deck is off', () => {
    const payload = deckDeviceDeck(deck({ modsEnabled: false }), {
      name: 'Mod deck',
      kind: 'mods',
    });
    expect(payload).toMatchObject({ off: true, buttons: [], kind: 'mods' });
    expect(deckDeviceDeckResponseSchema.safeParse(payload).success).toBe(true);
  });

  it('changes rev when what the device draws changes, and only then', () => {
    const base = deckDeviceDeck(deck(), { name: 'Desk deck', kind: 'streamer' });
    expect(base.rev).toMatch(/^[0-9a-f]{14}$/);
    expect(deckDeviceDeck(deck(), { name: 'Desk deck', kind: 'streamer' }).rev).toBe(base.rev);
    expect(
      deckDeviceDeck(deck({ columns: 5 }), { name: 'Desk deck', kind: 'streamer' }).rev,
    ).not.toBe(base.rev);
    expect(deckDeviceDeck(deck(), { name: 'Desk', kind: 'streamer' }).rev).not.toBe(base.rev);
    expect(deckDeviceDeck(deck(), { name: 'Desk deck', kind: 'mods' }).rev).not.toBe(base.rev);
    // A change the mods' device can't see leaves its rev alone.
    const mods = deckDeviceDeck(deck(), { name: 'M', kind: 'mods' }).rev;
    const renamedScene = deck();
    renamedScene.buttons[0]!.label = 'Chatting';
    expect(deckDeviceDeck(renamedScene, { name: 'M', kind: 'mods' }).rev).toBe(mods);
    expect(deckDeviceDeck(renamedScene, { name: 'M', kind: 'streamer' }).rev).not.toBe(
      deckDeviceDeck(deck(), { name: 'M', kind: 'streamer' }).rev,
    );
    expect(deckDeviceRev({ a: 1 })).not.toBe(deckDeviceRev({ a: 2 }));
  });

  it('gives a label with nothing printable a fallback', () => {
    const payload = deckDeviceDeck(
      deck({
        buttons: [{ id: 'b-1', label: '🐸🐸', icon: 'star', action: { type: 'model-reset' } }],
      }),
      { name: '🐸', kind: 'streamer' },
    );
    expect(payload.name).toBe('Frog Deck');
    expect(payload.buttons[0]?.label).toBe('Button 1');
  });
});

describe('device text', () => {
  it('turns typography and accents into ASCII and drops the rest', () => {
    expect(deckDeviceText('That’s a lot of presses… “Wait” – ok')).toBe(
      'That\'s a lot of presses... "Wait" - ok',
    );
    expect(deckDeviceText('Café Straße Ærø')).toBe('Cafe Strasse AEro');
    expect(deckDeviceText('Go  Live\n🐸 now')).toBe('Go Live now');
    expect(deckDeviceText('ＢＲＢ')).toBe('BRB');
    expect(deckDeviceText('配信')).toBe('');
    expect(deckDeviceText('x'.repeat(30), 24)).toHaveLength(24);
    expect(/^[\x20-\x7e]*$/.test(deckDeviceText('Sent, but OBS isn’t connected — retry'))).toBe(
      true,
    );
  });
});

describe('lit states', () => {
  it('maps every web deck badge to a code', () => {
    for (const badge of [
      'On air',
      'Muted',
      'On',
      'Live',
      'Offline',
      'Shown',
      'Hidden',
      'Playing',
      'Paused',
    ]) {
      const code = deckDeviceLitFromBadge(badge);
      expect(code, badge).not.toBeNull();
      expect(DECK_DEVICE_LIT_WORDS[code!]).toBe(badge);
    }
    expect(deckDeviceLitFromBadge(null)).toBeNull();
    expect(deckDeviceLitFromBadge('Sparkly')).toBeNull();
    expect(DECK_DEVICE_LIT_ON.every((code) => DECK_DEVICE_LIT.includes(code))).toBe(true);
    expect(DECK_DEVICE_LIT_ALERT.every((code) => DECK_DEVICE_LIT_ON.includes(code))).toBe(true);
  });
});

describe('endpoint schemas', () => {
  it('reads hello', () => {
    expect(deckDeviceHelloRequestSchema.parse({ fw: '1.0.0', driver: 'st7789' })).toEqual({
      fw: '1.0.0',
      driver: 'st7789',
    });
    expect(
      deckDeviceHelloRequestSchema.safeParse({ fw: '1.0.0-beta.1', driver: 'ili9341' }).success,
    ).toBe(true);
    expect(deckDeviceHelloRequestSchema.safeParse({ fw: 'v1', driver: 'st7789' }).success).toBe(
      false,
    );
    expect(deckDeviceHelloRequestSchema.safeParse({ fw: '1.0.0', driver: 'ssd1306' }).success).toBe(
      false,
    );
    expect(
      deckDeviceHelloResponseSchema.safeParse({
        ok: true,
        name: 'Desk deck',
        kind: 'streamer',
        channel: 'thesleepyfroggo',
        poll: { status: 2000, deck: 30000 },
      }).success,
    ).toBe(true);
  });

  it('reads deck and status', () => {
    expect(deckDeviceDeckRequestSchema.parse({ extra: 1 })).toEqual({});
    expect(deckDeviceStatusRequestSchema.parse({})).toEqual({ ids: [] });
    const id = '3f1c2a9e-1111-4222-8333-944455556666';
    expect(deckDeviceStatusRequestSchema.parse({ ids: [id] })).toEqual({ ids: [id] });
    expect(deckDeviceStatusRequestSchema.safeParse({ ids: ['NOT AN ID'] }).success).toBe(false);
    expect(deckDeviceStatusRequestSchema.safeParse({ ids: Array(9).fill(id) }).success).toBe(false);
    const status = {
      rev: '00a1b2c3d4e5f6',
      overlay: true,
      app: 'streamlabs',
      connected: true,
      obs: { tone: 'good', text: 'Streamlabs' },
      vts: { tone: 'warn', text: 'No model' },
      live: true,
      scene: 'Chat',
      lit: { 'b-scene': 'on_air', 'b-end': 'live', 'b-mic': 'unmuted' },
      answers: [{ pressId: id, ok: true, message: 'Switched to Chat.' }],
    };
    expect(deckDeviceStatusResponseSchema.safeParse(status).success).toBe(true);
    expect(
      deckDeviceStatusResponseSchema.safeParse({ ...status, lit: { 'b-1': 'glowing' } }).success,
    ).toBe(false);
  });

  it('reads press', () => {
    expect(deckDevicePressRequestSchema.parse({ buttonId: 'b-end' })).toEqual({
      buttonId: 'b-end',
      confirm: false,
    });
    expect(deckDevicePressRequestSchema.safeParse({ buttonId: 'B END' }).success).toBe(false);
    expect(
      deckDevicePressRequestSchema.safeParse({ action: { type: 'stream', mode: 'stop' } }).success,
    ).toBe(false);
    expect(
      deckDevicePressResponseSchema.safeParse({
        ok: false,
        message: 'Tap again to end the stream.',
        needsConfirm: true,
        reason: 'confirm',
      }).success,
    ).toBe(true);
    expect(
      deckDeviceErrorSchema.safeParse({ ok: false, reason: 'rate_limited', message: 'Slow down.' })
        .success,
    ).toBe(true);
  });

  it('reads a stored hello', () => {
    expect(readDeckDeviceInfo(JSON.stringify({ fw: '1.0.0', driver: 'st7789', at: 5 }))).toEqual({
      fw: '1.0.0',
      driver: 'st7789',
      at: 5,
    });
    expect(readDeckDeviceInfo('{')).toBeNull();
    expect(readDeckDeviceInfo(null)).toBeNull();
    expect(readDeckDeviceInfo(JSON.stringify({ fw: 'x' }))).toBeNull();
  });
});

describe('rate limits', () => {
  it('lets every device a deck can have poll all day from one home router', () => {
    const perMinute = 60_000 / DECK_DEVICE_TIMING.statusMs + 60_000 / DECK_DEVICE_TIMING.deckMs;
    const [minute, hour] = DECK_DEVICE_IP_LIMITS;
    expect(minute?.seconds).toBe(60);
    expect(hour?.seconds).toBe(3_600);
    // A few presses a minute each on top of the polling.
    expect(minute!.limit).toBeGreaterThanOrEqual(TWITCH_DECK_DEVICES_MAX * (perMinute + 5));
    expect(hour!.limit).toBeGreaterThan(TWITCH_DECK_DEVICES_MAX * perMinute * 60 * 1.2);
  });
  it('lets one device poll within its own limits', () => {
    expect(DECK_DEVICE_LIMITS.status[0]!.limit).toBeGreaterThan(
      60_000 / DECK_DEVICE_TIMING.statusMs,
    );
    expect(DECK_DEVICE_LIMITS.deck[0]!.limit).toBeGreaterThan(60_000 / DECK_DEVICE_TIMING.deckMs);
  });
});
