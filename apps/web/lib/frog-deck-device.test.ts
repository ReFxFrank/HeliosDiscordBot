import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DECK_DEVICE_ID,
  DECK_DEVICE_KEY,
  DECK_DEVICE_NONCE,
  deckDeviceDeckResponseSchema,
  deckDeviceHelloResponseSchema,
  deckDevicePressResponseSchema,
  deckDeviceStatusResponseSchema,
  twitchChatConfigSchema,
  type TwitchBonkOverlayStatus,
  type TwitchChatConfig,
} from '@refx/shared';

/**
 * The Frog Deck device's endpoints, without Redis or a database: keys (made,
 * checked, revoked by New link and Remove), the order of checks and the
 * empty 404, the limits, what each kind of device sees and may press, the
 * confirm flow, and status filtering.
 */

vi.mock('@refx/database', () => ({ overlayLinkSecret: () => 'test-link-secret' }));

const {
  deckDeviceForKey,
  deckDeviceKeyFor,
  deckDevicePressReply,
  deckDeviceRetryAfter,
  deckDeviceStatus,
  deckDeviceToken,
  handleDeckDeviceRequest,
  newDeckDeviceId,
  newDeckDeviceNonce,
  readDeckDevicesSeen,
  touchDeckDevice,
  recordDeckDeviceHello,
  forgetDeckDevice,
} = await import('./frog-deck-device');

const GUILD = '1569957462147080303';
const OTHER_GUILD = '1400000000000000000';
const DESK = {
  id: 'desk000001',
  name: 'Desk deck',
  kind: 'streamer',
  nonce: 'nonce-desk-aaaaaaaaaaaa',
  createdAt: '2026-12-17T10:00:00.000Z',
};
const MODS = {
  id: 'mods000002',
  name: 'Mod deck',
  kind: 'mods',
  nonce: 'nonce-mods-bbbbbbbbbbbb',
  createdAt: '2026-12-17T10:00:00.000Z',
};

function makeConfig(deck: Record<string, unknown> = {}): TwitchChatConfig {
  return twitchChatConfigSchema.parse({
    channel: 'thesleepyfroggo',
    deck: {
      modsEnabled: true,
      columns: 3,
      buttons: [
        {
          id: 'deck-chat',
          label: 'Just Chatting',
          icon: 'monitor',
          color: 'green',
          action: { type: 'scene', scene: 'Just Chatting' },
        },
        {
          id: 'deck-secret',
          label: 'Secret “Scene”',
          icon: 'eye',
          color: 'cream',
          mods: false,
          action: { type: 'scene', scene: 'Secret' },
        },
        {
          id: 'deck-mic',
          label: 'Mic',
          icon: 'mic-off',
          color: 'cream',
          action: { type: 'mute', input: 'Mic/Aux', mode: 'toggle' },
        },
        {
          id: 'deck-end',
          label: 'End Stream',
          icon: 'power',
          color: 'pink',
          action: { type: 'stream', mode: 'stop' },
        },
        {
          id: 'deck-live',
          label: 'Go Live',
          icon: 'radio',
          color: 'green',
          action: { type: 'stream', mode: 'start' },
        },
        {
          id: 'deck-frog',
          label: 'Café',
          icon: '🐸',
          color: '#1b2a4a',
          action: { type: 'say', message: 'ribbit' },
        },
      ],
      devices: [DESK, MODS],
      ...deck,
    },
  });
}

const keyFor = (device: { id: string; nonce: string }, guildId = GUILD) =>
  deckDeviceKeyFor(guildId, device);

const PRESS_ID = '3f1c2a9e-1111-4222-8333-944455556666';
const OTHER_PRESS = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';

const status: TwitchBonkOverlayStatus = {
  at: Date.now(),
  vts: 'connected',
  model: { id: 'm', name: 'Froggo' },
  calibrated: true,
  calibration: { step: 'done', message: null },
  obs: {
    state: 'connected',
    app: 'streamlabs',
    scene: 'Secret',
    scenes: ['Just Chatting', 'Secret'],
    inputs: [{ name: 'Mic/Aux', muted: true }],
    media: [],
    items: [],
    streaming: true,
    results: [
      { id: PRESS_ID, ok: true, message: 'Switched to “Just Chatting”.' },
      { id: OTHER_PRESS, ok: true, message: 'Switched to “Secret”.' },
    ],
  },
} as TwitchBonkOverlayStatus;

const fake = {
  config: null as TwitchChatConfig | null,
  ipAllowed: true,
  deviceAllowed: true,
};

function makeDeps() {
  return {
    now: () => 1_765_000_000_000,
    ipAllowed: vi.fn(async (_ip: string | null) => fake.ipAllowed),
    deviceAllowed: vi.fn(async (_g: string, _d: string, _e: string) => fake.deviceAllowed),
    // Only this server has these devices.
    loadConfig: vi.fn(async (guildId: string) => (guildId === GUILD ? fake.config : null)),
    readStatus: vi.fn(async (_guildId: string) => status),
    press: vi.fn(async (input: { confirm: boolean; action: { type: string } }) =>
      input.action.type === 'stream' && !input.confirm
        ? { ok: false, reason: 'confirm' as const, message: 'Tap again to end the stream.' }
        : { ok: true, message: 'Sent to Streamlabs.', pressId: PRESS_ID },
    ),
    touch: vi.fn(async () => undefined),
    hello: vi.fn(async () => undefined),
  };
}
let deps = makeDeps();

function call(key: string, endpoint: string, body?: unknown, raw?: string) {
  const text = raw ?? (body === undefined ? '' : JSON.stringify(body));
  const request = new Request(`https://thesleepyfroggo.com/api/deck-device/${key}/${endpoint}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: text,
  });
  return handleDeckDeviceRequest(request, { key, endpoint }, '203.0.113.9', deps as never);
}

async function expectNotFound(response: Response) {
  expect(response.status).toBe(404);
  expect(await response.text()).toBe('');
  expect(response.headers.get('cache-control')).toBe('no-store');
}

beforeEach(() => {
  fake.config = makeConfig();
  fake.ipAllowed = true;
  fake.deviceAllowed = true;
  deps = makeDeps();
});

describe('device keys', () => {
  it('makes well-formed ids, nonces and keys', () => {
    for (let i = 0; i < 50; i++) {
      expect(newDeckDeviceId()).toMatch(DECK_DEVICE_ID);
      expect(newDeckDeviceNonce()).toMatch(DECK_DEVICE_NONCE);
    }
    expect(keyFor(DESK)).toMatch(DECK_DEVICE_KEY);
    expect(keyFor(DESK)).toBe(keyFor(DESK));
    // The secret matters: another secret, another token.
    expect(deckDeviceToken(GUILD, DESK.id, DESK.nonce, 'other')).not.toBe(
      deckDeviceToken(GUILD, DESK.id, DESK.nonce),
    );
  });

  it('opens its own device only, and stops after New link or Remove', () => {
    const config = makeConfig();
    const parts = (key: string) => {
      const [, guildId, deviceId, token] = DECK_DEVICE_KEY.exec(key)!;
      return { guildId: guildId!, deviceId: deviceId!, token: token! };
    };
    expect(deckDeviceForKey(config, parts(keyFor(DESK)))?.id).toBe(DESK.id);
    expect(deckDeviceForKey(config, parts(keyFor(MODS)))?.id).toBe(MODS.id);
    // Desk's token on the mods' id, or for another server: nothing.
    const desk = parts(keyFor(DESK));
    expect(deckDeviceForKey(config, { ...desk, deviceId: MODS.id })).toBeNull();
    expect(deckDeviceForKey(config, { ...desk, guildId: OTHER_GUILD })).toBeNull();
    // New link (a new nonce) and Remove revoke the old key.
    const rotated = makeConfig({ devices: [{ ...DESK, nonce: 'nonce-desk-rotated00000' }, MODS] });
    expect(deckDeviceForKey(rotated, desk)).toBeNull();
    expect(deckDeviceForKey(makeConfig({ devices: [MODS] }), desk)).toBeNull();
  });
});

describe('the endpoints: who gets in', () => {
  it('answers an unknown, malformed, revoked or other-server key with an empty 404', async () => {
    await expectNotFound(await call('nope', 'deck', {}));
    expect(deps.loadConfig).not.toHaveBeenCalled();

    // Right shape, wrong token.
    const good = keyFor(DESK);
    await expectNotFound(
      await call(`${good.slice(0, -1)}${good.endsWith('A') ? 'B' : 'A'}`, 'deck', {}),
    );
    // Unknown device id.
    await expectNotFound(await call(keyFor({ id: 'zzzzzzzzzz', nonce: DESK.nonce }), 'deck', {}));
    // A key made for another server (which has no such device).
    await expectNotFound(await call(keyFor(DESK, OTHER_GUILD), 'deck', {}));
    expect(deps.loadConfig).toHaveBeenLastCalledWith(OTHER_GUILD);
    // After New link.
    fake.config = makeConfig({ devices: [{ ...DESK, nonce: 'nonce-desk-rotated00000' }, MODS] });
    await expectNotFound(await call(good, 'deck', {}));
    // After Remove.
    fake.config = makeConfig({ devices: [MODS] });
    await expectNotFound(await call(good, 'press', { buttonId: 'deck-chat' }));
    // No Twitch settings (or they don't parse).
    fake.config = null;
    await expectNotFound(await call(good, 'deck', {}));
    expect(deps.press).not.toHaveBeenCalled();
    expect(deps.touch).not.toHaveBeenCalled();
  });

  it('answers an unknown endpoint with an empty 404, before reading anything', async () => {
    await expectNotFound(await call(keyFor(DESK), 'admin', {}));
    expect(deps.loadConfig).not.toHaveBeenCalled();
  });

  it('counts every call per IP before the key is looked at', async () => {
    fake.ipAllowed = false;
    const response = await call(keyFor(DESK), 'status', {});
    expect(response.status).toBe(429);
    expect(Number(response.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(await response.json()).toMatchObject({ ok: false, reason: 'rate_limited' });
    expect(deps.loadConfig).not.toHaveBeenCalled();
    expect(deps.ipAllowed).toHaveBeenCalledWith('203.0.113.9');
  });

  it('limits each device per endpoint once its key is good', async () => {
    fake.deviceAllowed = false;
    const response = await call(keyFor(DESK), 'press', { buttonId: 'deck-chat' });
    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBeTruthy();
    expect(deps.deviceAllowed).toHaveBeenCalledWith(GUILD, DESK.id, 'press');
    expect(deps.press).not.toHaveBeenCalled();
  });

  it('turns away a body that is too big, not JSON or not the endpoint’s', async () => {
    const big = await call(
      keyFor(DESK),
      'status',
      undefined,
      JSON.stringify({ ids: [], pad: 'x'.repeat(2000) }),
    );
    expect(big.status).toBe(400);
    expect(deps.ipAllowed).not.toHaveBeenCalled();
    const notJson = await call(keyFor(DESK), 'status', undefined, '{nope');
    expect(notJson.status).toBe(400);
    expect(await notJson.json()).toMatchObject({ ok: false, reason: 'invalid' });
    expect((await call(keyFor(DESK), 'hello', { fw: 'one', driver: 'st7789' })).status).toBe(400);
    expect((await call(keyFor(DESK), 'press', { buttonId: 'DROP TABLE' })).status).toBe(400);
    expect((await call(keyFor(DESK), 'status', { ids: ['*'] })).status).toBe(400);
    expect((await call(keyFor(DESK), 'deck', [])).status).toBe(400);
    expect(deps.press).not.toHaveBeenCalled();
  });

  it('never answers with a cache', async () => {
    const response = await call(keyFor(DESK), 'deck');
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
  });
});

describe('hello', () => {
  it('records the firmware and driver and says who the device is', async () => {
    const response = await call(keyFor(MODS), 'hello', {
      fw: '1.0.0',
      driver: 'ili9341',
      extra: 1,
    });
    const body = deckDeviceHelloResponseSchema.parse(await response.json());
    expect(body).toEqual({
      ok: true,
      name: 'Mod deck',
      kind: 'mods',
      channel: 'thesleepyfroggo',
      poll: { status: 2000, deck: 30000 },
    });
    expect(deps.hello).toHaveBeenCalledWith(GUILD, MODS.id, {
      fw: '1.0.0',
      driver: 'ili9341',
      at: 1_765_000_000_000,
    });
    expect(deps.touch).toHaveBeenCalledWith(GUILD, MODS.id, 1_765_000_000_000);
  });
});

describe('deck', () => {
  it('gives the streamer’s device every button, in ASCII', async () => {
    const body = deckDeviceDeckResponseSchema.parse(
      await (await call(keyFor(DESK), 'deck')).json(),
    );
    expect(body.buttons.map((button) => button.id)).toEqual([
      'deck-chat',
      'deck-secret',
      'deck-mic',
      'deck-end',
      'deck-live',
      'deck-frog',
    ]);
    expect(body.buttons.find((button) => button.id === 'deck-secret')?.label).toBe(
      'Secret "Scene"',
    );
    expect(body.buttons.find((button) => button.id === 'deck-frog')).toMatchObject({
      label: 'Cafe',
      icon: null,
      emoji: '🐸',
    });
    expect(body.buttons.find((button) => button.id === 'deck-end')?.confirm).toBe(true);
    expect(body).toMatchObject({ name: 'Desk deck', kind: 'streamer', columns: 3 });
    expect(JSON.stringify(body)).not.toContain('nonce');
  });

  it('gives a mods’ device only the buttons mods can press, and nothing while it’s off', async () => {
    const body = deckDeviceDeckResponseSchema.parse(
      await (await call(keyFor(MODS), 'deck')).json(),
    );
    expect(body.buttons.map((button) => button.id)).toEqual([
      'deck-chat',
      'deck-mic',
      'deck-end',
      'deck-frog',
    ]);
    expect(JSON.stringify(body)).not.toContain('Secret');

    fake.config = makeConfig({ modsEnabled: false });
    const off = deckDeviceDeckResponseSchema.parse(await (await call(keyFor(MODS), 'deck')).json());
    expect(off).toMatchObject({ off: true, buttons: [], kind: 'mods' });
    // Her own device doesn't care.
    const desk = deckDeviceDeckResponseSchema.parse(
      await (await call(keyFor(DESK), 'deck')).json(),
    );
    expect(desk.off).toBeUndefined();
    expect(desk.buttons).toHaveLength(6);
  });
});

describe('status', () => {
  it('shows a device the state of its own buttons and the answers to its own presses', async () => {
    const response = await call(keyFor(MODS), 'status', { ids: [PRESS_ID] });
    const body = deckDeviceStatusResponseSchema.parse(await response.json());
    expect(body).toMatchObject({
      overlay: true,
      app: 'streamlabs',
      connected: true,
      obs: { tone: 'good', text: 'Streamlabs' },
      vts: { tone: 'good', text: 'VTube Studio' },
      live: true,
      // The program scene is "Secret", which no mods' button switches to.
      scene: null,
      lit: { 'deck-mic': 'muted', 'deck-end': 'live' },
      answers: [{ pressId: PRESS_ID, ok: true, message: 'Switched to "Just Chatting".' }],
    });
    expect(JSON.stringify(body)).not.toContain('Secret');
    // The rev is the deck's: the same as …/deck answers.
    const deck = deckDeviceDeckResponseSchema.parse(
      await (await call(keyFor(MODS), 'deck')).json(),
    );
    expect(body.rev).toBe(deck.rev);
  });

  it('gives no answers without press ids, and only the ones asked for', async () => {
    const none = deckDeviceStatusResponseSchema.parse(
      await (await call(keyFor(DESK), 'status')).json(),
    );
    expect(none.answers).toEqual([]);
    // Her device sees the Secret scene on air, since one of its buttons switches to it.
    expect(none.scene).toBe('Secret');
    expect(none.lit['deck-secret']).toBe('on_air');
  });

  it('says off for a mods’ device while the mods’ deck is off, with nothing about her stream', async () => {
    fake.config = makeConfig({ modsEnabled: false });
    const body = deckDeviceStatusResponseSchema.parse(
      await (await call(keyFor(MODS), 'status', { ids: [PRESS_ID] })).json(),
    );
    // She is live on Streamlabs with VTube Studio connected; none of it shows.
    expect(body).toEqual({
      rev: body.rev,
      off: true,
      overlay: false,
      app: null,
      connected: false,
      obs: { tone: 'warn', text: 'Switched off' },
      vts: { tone: 'warn', text: 'Switched off' },
      live: false,
      scene: null,
      lit: {},
      answers: [],
    });
    expect(JSON.stringify(body)).not.toMatch(/Streamlabs|VTube|Secret|Chatting/);
    // Her own device still sees everything.
    const desk = deckDeviceStatusResponseSchema.parse(
      await (await call(keyFor(DESK), 'status')).json(),
    );
    expect(desk).toMatchObject({ overlay: true, app: 'streamlabs', live: true });
    expect(desk.off).toBeUndefined();
  });

  it('describes a closed overlay', () => {
    const config = makeConfig();
    const body = deckDeviceStatus(config.deck, DESK as never, null, []);
    expect(body).toMatchObject({
      overlay: false,
      app: null,
      connected: false,
      obs: { tone: 'bad', text: 'Overlay closed' },
      live: false,
      lit: {},
    });
  });
});

describe('press', () => {
  it('presses a saved button by id, as the device', async () => {
    const response = await call(keyFor(DESK), 'press', { buttonId: 'deck-secret' });
    expect(deckDevicePressResponseSchema.parse(await response.json())).toEqual({
      ok: true,
      message: 'Sent to Streamlabs.',
      pressId: PRESS_ID,
    });
    expect(deps.press).toHaveBeenCalledWith({
      guildId: GUILD,
      action: { type: 'scene', scene: 'Secret' },
      label: 'Secret “Scene”',
      buttonId: 'deck-secret',
      confirm: false,
      config: fake.config,
      who: { kind: 'device', deviceId: DESK.id, name: 'Desk deck', deviceKind: 'streamer' },
    });
  });

  it('refuses a button that isn’t on the deck', async () => {
    const body = await (await call(keyFor(DESK), 'press', { buttonId: 'deck-gone' })).json();
    expect(body).toEqual({
      ok: false,
      reason: 'gone',
      message: "That button isn't on the deck any more.",
    });
    expect(deps.press).not.toHaveBeenCalled();
  });

  it('refuses a mods’ device the streamer’s buttons, and everything while the mods’ deck is off', async () => {
    for (const buttonId of ['deck-secret', 'deck-live']) {
      const body = await (await call(keyFor(MODS), 'press', { buttonId })).json();
      expect(body).toEqual({
        ok: false,
        reason: 'forbidden',
        message: 'Only the streamer can press that one.',
      });
    }
    expect(deps.press).not.toHaveBeenCalled();
    // A button mods can press goes through, named as the mods' device.
    await call(keyFor(MODS), 'press', { buttonId: 'deck-chat' });
    expect(deps.press).toHaveBeenLastCalledWith(
      expect.objectContaining({
        who: { kind: 'device', deviceId: MODS.id, name: 'Mod deck', deviceKind: 'mods' },
      }),
    );

    fake.config = makeConfig({ modsEnabled: false });
    deps.press.mockClear();
    const off = await (await call(keyFor(MODS), 'press', { buttonId: 'deck-chat' })).json();
    expect(off).toEqual({
      ok: false,
      reason: 'unavailable',
      message: "The mods' deck is switched off.",
    });
    expect(deps.press).not.toHaveBeenCalled();
  });

  it('needs the second tap for End Stream, then sends it', async () => {
    const first = await (await call(keyFor(DESK), 'press', { buttonId: 'deck-end' })).json();
    expect(first).toEqual({
      ok: false,
      reason: 'confirm',
      needsConfirm: true,
      message: 'Tap again to end the stream.',
    });
    const second = await (
      await call(keyFor(DESK), 'press', { buttonId: 'deck-end', confirm: true })
    ).json();
    expect(second).toMatchObject({ ok: true, pressId: PRESS_ID });
    expect(deps.press).toHaveBeenLastCalledWith(expect.objectContaining({ confirm: true }));
  });

  it('passes on the press core’s limit as a 200, and never throws', async () => {
    deps.press.mockResolvedValueOnce({
      ok: false,
      reason: 'rate_limited',
      message: 'That’s a lot of presses. Wait a few seconds.',
    } as never);
    const limited = await call(keyFor(DESK), 'press', { buttonId: 'deck-chat' });
    expect(limited.status).toBe(200);
    expect(await limited.json()).toEqual({
      ok: false,
      reason: 'rate_limited',
      message: "That's a lot of presses. Wait a few seconds.",
    });

    deps.press.mockRejectedValueOnce(new Error('redis down'));
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const failed = await call(keyFor(DESK), 'press', { buttonId: 'deck-chat' });
    expect(await failed.json()).toMatchObject({ ok: false, reason: 'error' });
    // The log names the channel and device, never the key.
    expect(JSON.stringify(error.mock.calls)).not.toContain(keyFor(DESK).slice(-32));
    error.mockRestore();
  });

  it('turns the press core’s answers into ASCII', () => {
    expect(
      deckDevicePressReply({
        ok: true,
        warn: true,
        message:
          'Sent, but the Bonk overlay isn’t open in OBS or Streamlabs, so nothing will happen.',
      }),
    ).toEqual({
      ok: true,
      warn: true,
      message:
        "Sent, but the Bonk overlay isn't open in OBS or Streamlabs, so nothing will happen.",
    });
  });
});

describe('last seen', () => {
  it('writes, reads and forgets a device’s last call and hello', async () => {
    const data = new Map<string, string>();
    const store = {
      set: vi.fn(async (key: string, value: string) => {
        data.set(key, value);
        return 'OK';
      }),
      mget: vi.fn(async (...keys: string[]) => keys.map((key) => data.get(key) ?? null)),
      del: vi.fn(async (...keys: string[]) => {
        keys.forEach((key) => data.delete(key));
        return keys.length;
      }),
    };
    await touchDeckDevice(store, GUILD, DESK.id, 1234);
    await recordDeckDeviceHello(store, GUILD, DESK.id, { fw: '1.0.0', driver: 'st7789', at: 1234 });
    expect(store.set).toHaveBeenCalledWith(
      `frogdeck:device:seen:${GUILD}:${DESK.id}`,
      '1234',
      'EX',
      30 * 24 * 3600,
    );
    expect(await readDeckDevicesSeen(store, GUILD, [DESK.id, MODS.id])).toEqual({
      [DESK.id]: { seenAt: 1234, info: { fw: '1.0.0', driver: 'st7789', at: 1234 } },
      [MODS.id]: { seenAt: null, info: null },
    });
    await forgetDeckDevice(store, GUILD, DESK.id);
    expect(data.size).toBe(0);
  });

  it('says when to come back after a limit', () => {
    expect(deckDeviceRetryAfter([{ limit: 1, seconds: 60 }], 30_000)).toBe(30);
    expect(
      deckDeviceRetryAfter(
        [
          { limit: 1, seconds: 60 },
          { limit: 1, seconds: 3600 },
        ],
        59_999,
      ),
    ).toBe(1);
  });
});
