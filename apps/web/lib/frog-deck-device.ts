import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { overlayLinkSecret } from '@refx/database';
import {
  DECK_DEVICE_BODY_MAX,
  DECK_DEVICE_ENDPOINTS,
  DECK_DEVICE_IP_LIMITS,
  DECK_DEVICE_LIMITS,
  DECK_DEVICE_MESSAGES,
  DECK_DEVICE_SEEN_TTL_SECONDS,
  DECK_DEVICE_TIMING,
  DECK_DEVICE_TOKEN_LENGTH,
  DECK_OBS_NAME_MAX,
  TWITCH_DECK_DEVICE_NAME_MAX,
  deckButtonsForDevice,
  deckDeviceDeck,
  deckDeviceHelloRequestSchema,
  deckDeviceInfoKey,
  deckDeviceKey,
  deckDeviceLitFromBadge,
  deckDevicePressRequestSchema,
  deckDevicePressTarget,
  deckDeviceSeenKey,
  deckDeviceStatusRequestSchema,
  deckDeviceText,
  deckDeviceTokenMessage,
  parseDeckDeviceKey,
  readDeckDeviceInfo,
  type DeckDeviceDeckResponse,
  type DeckDeviceEndpoint,
  type DeckDeviceError,
  type DeckDeviceHelloResponse,
  type DeckDeviceInfo,
  type DeckDeviceLimit,
  type DeckDeviceLit,
  type DeckDevicePressResponse,
  type DeckDeviceStatusResponse,
  type TwitchBonkOverlayStatus,
  type TwitchChatConfig,
  type TwitchDeckConfig,
  type TwitchDeckDevice,
} from '@refx/shared';
import {
  deckButtonState,
  deckLive,
  deckObsLabel,
  deckVtsLabel,
  type DeckPressResult,
} from './frog-deck';
import type { DeckPresser } from './frog-deck-press';

/**
 * The Frog Deck device's server side (docs/plans/FROG-DECK-DEVICE-API.md):
 * its link keys, what each endpoint answers, and when it says 404. The
 * device is a third kind of presser next to the dashboard and the mods' deck:
 * it only ever calls /api/deck-device/<key>/<endpoint>, and a press goes
 * through runDeckPress like theirs.
 *
 * The key is the only permission: "<guildId>-<deviceId>-<token>", the token an
 * HMAC over the device's nonce with the overlay links' secret. Removing the
 * device or "New link" (a new nonce) revokes it at once, since every call
 * reads the saved deck. Keys and nonces are never logged.
 *
 * Everything the handler touches comes in through `deps`, so it's tested
 * without Redis or a database (frog-deck-device.test.ts).
 */

// ── Keys ────────────────────────────────────────────────────────────────────

/** A device's token: base64url HMAC-SHA256 of its message, cut to 32 characters. */
export function deckDeviceToken(
  guildId: string,
  deviceId: string,
  nonce: string,
  secret: string = overlayLinkSecret(),
): string {
  return createHmac('sha256', secret)
    .update(deckDeviceTokenMessage(guildId, deviceId, nonce))
    .digest('base64url')
    .slice(0, DECK_DEVICE_TOKEN_LENGTH);
}

/** A device's key now (it's never stored: the dashboard recomputes it). */
export const deckDeviceKeyFor = (
  guildId: string,
  device: Pick<TwitchDeckDevice, 'id' | 'nonce'>,
  secret?: string,
): string =>
  deckDeviceKey(guildId, device.id, deckDeviceToken(guildId, device.id, device.nonce, secret));

/**
 * The device a key opens in this config, or null: unknown device id (never
 * added, or removed) or a token that doesn't match its nonce (a link from
 * before "New link"). Compared in constant time.
 */
export function deckDeviceForKey(
  config: Pick<TwitchChatConfig, 'deck'>,
  parts: { guildId: string; deviceId: string; token: string },
  secret?: string,
): TwitchDeckDevice | null {
  const device = config.deck.devices.find((entry) => entry.id === parts.deviceId);
  if (!device) return null;
  const expected = Buffer.from(deckDeviceToken(parts.guildId, device.id, device.nonce, secret));
  const given = Buffer.from(parts.token);
  return expected.length === given.length && timingSafeEqual(expected, given) ? device : null;
}

const ID_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';

/** A new device id: 10 random lowercase letters and digits (DECK_DEVICE_ID). */
export function newDeckDeviceId(): string {
  let id = '';
  while (id.length < 10) {
    for (const byte of randomBytes(16)) {
      // 252 = 7 × 36: drop the rest so every character is equally likely.
      if (byte < 252 && id.length < 10) id += ID_ALPHABET[byte % 36];
    }
  }
  return id;
}

/** A new nonce (DECK_DEVICE_NONCE): 16 random bytes, base64url (22 characters). */
export const newDeckDeviceNonce = (): string => randomBytes(16).toString('base64url');

// ── Last seen (Redis) ──────────────────────────────────────────────────────

interface SeenStore {
  set(key: string, value: string, mode: 'EX', seconds: number): Promise<unknown>;
  mget(...keys: string[]): Promise<(string | null)[]>;
  del(...keys: string[]): Promise<number>;
}

/** Every good call: when the device was last heard from. */
export async function touchDeckDevice(
  store: SeenStore,
  guildId: string,
  deviceId: string,
  now: number,
): Promise<void> {
  await store.set(
    deckDeviceSeenKey(guildId, deviceId),
    String(now),
    'EX',
    DECK_DEVICE_SEEN_TTL_SECONDS,
  );
}

/** A hello: its firmware version and display driver. */
export async function recordDeckDeviceHello(
  store: SeenStore,
  guildId: string,
  deviceId: string,
  info: DeckDeviceInfo,
): Promise<void> {
  await store.set(
    deckDeviceInfoKey(guildId, deviceId),
    JSON.stringify(info),
    'EX',
    DECK_DEVICE_SEEN_TTL_SECONDS,
  );
}

export interface DeckDeviceSeen {
  /** Epoch ms of its last good call, or null (never, or over 30 days ago). */
  seenAt: number | null;
  info: DeckDeviceInfo | null;
}

/** Last seen and the last hello of these devices, by id (nothing when Redis is down). */
export async function readDeckDevicesSeen(
  store: SeenStore,
  guildId: string,
  deviceIds: readonly string[],
): Promise<Record<string, DeckDeviceSeen>> {
  const seen: Record<string, DeckDeviceSeen> = {};
  for (const id of deviceIds) seen[id] = { seenAt: null, info: null };
  if (deviceIds.length === 0) return seen;
  const keys = deviceIds.flatMap((id) => [
    deckDeviceSeenKey(guildId, id),
    deckDeviceInfoKey(guildId, id),
  ]);
  const values = await store.mget(...keys).catch(() => null);
  if (!values) return seen;
  deviceIds.forEach((id, index) => {
    const at = Number(values[index * 2]);
    seen[id] = {
      seenAt: Number.isSafeInteger(at) && at > 0 ? at : null,
      info: readDeckDeviceInfo(values[index * 2 + 1]),
    };
  });
  return seen;
}

/** A removed device: forget when it was seen. */
export async function forgetDeckDevice(
  store: SeenStore,
  guildId: string,
  deviceId: string,
): Promise<void> {
  await store.del(deckDeviceSeenKey(guildId, deviceId), deckDeviceInfoKey(guildId, deviceId));
}

// ── Answers ─────────────────────────────────────────────────────────────────

/**
 * What the device shows of the live state, for its own buttons only (a mods'
 * device never learns her other scene names, sources or inputs), with the
 * overlay's answers to the press ids it sent and none other.
 */
export function deckDeviceStatus(
  deck: Pick<TwitchDeckConfig, 'columns' | 'modsEnabled' | 'buttons'>,
  device: Pick<TwitchDeckDevice, 'name' | 'kind'>,
  status: TwitchBonkOverlayStatus | null,
  pressIds: readonly string[],
): DeckDeviceStatusResponse {
  const { off, buttons } = deckButtonsForDevice(deck, device.kind);
  if (off) {
    // The mods' deck is switched off: the device learns nothing of her stream
    // (live or not, which app, VTube Studio), like the web mods' deck.
    const neutral = { tone: 'warn' as const, text: 'Switched off' };
    return {
      rev: deckDeviceDeck(deck, device).rev,
      off: true,
      overlay: false,
      app: null,
      connected: false,
      obs: neutral,
      vts: neutral,
      live: false,
      scene: null,
      lit: {},
      answers: [],
    };
  }
  const live = deckLive(status, buttons, pressIds);
  const pill = (label: { tone: 'good' | 'warn' | 'bad'; text: string }) => ({
    tone: label.tone,
    text: deckDeviceText(label.text, 40),
  });
  const lit: Record<string, DeckDeviceLit> = {};
  for (const button of buttons) {
    const code = deckDeviceLitFromBadge(deckButtonState(button, live).badge);
    if (code) lit[button.id] = code;
  }
  return {
    rev: deckDeviceDeck(deck, device).rev,
    overlay: live.overlay,
    app: live.app,
    connected: live.obs === 'connected',
    obs: pill(deckObsLabel(live)),
    vts: pill(deckVtsLabel(live)),
    live: live.streaming,
    scene: !live.scene ? null : deckDeviceText(live.scene, DECK_OBS_NAME_MAX) || null,
    lit,
    answers: live.results.map((result) => ({
      pressId: result.id,
      ok: result.ok,
      message: deckDeviceText(result.message) || (result.ok ? 'Done.' : DECK_DEVICE_MESSAGES.error),
    })),
  };
}

/** The press core's answer as the device gets it (ASCII; `needsConfirm` for the second tap). */
export function deckDevicePressReply(result: DeckPressResult): DeckDevicePressResponse {
  return {
    ok: result.ok,
    message: deckDeviceText(result.message) || (result.ok ? 'Sent.' : DECK_DEVICE_MESSAGES.error),
    ...(result.pressId ? { pressId: result.pressId } : {}),
    ...(result.warn ? { warn: true as const } : {}),
    ...(result.reason === 'confirm' ? { needsConfirm: true as const } : {}),
    ...(result.reason ? { reason: result.reason } : {}),
  };
}

// ── The endpoints ───────────────────────────────────────────────────────────

export interface DeckDeviceDeps {
  now(): number;
  /** Per IP, every device endpoint (fails open). */
  ipAllowed(ip: string | null): Promise<boolean>;
  /** Per device and endpoint (fails closed for press). */
  deviceAllowed(guildId: string, deviceId: string, endpoint: DeckDeviceEndpoint): Promise<boolean>;
  /** The saved Twitch settings, or null when missing or they don't parse. */
  loadConfig(guildId: string): Promise<TwitchChatConfig | null>;
  /** The Bonk overlay's heartbeat when fresh. */
  readStatus(guildId: string): Promise<TwitchBonkOverlayStatus | null>;
  /** runDeckPress with the device as the presser. */
  press(input: {
    guildId: string;
    action: TwitchDeckConfig['buttons'][number]['action'];
    label: string;
    buttonId: string;
    confirm: boolean;
    config: TwitchChatConfig;
    who: Extract<DeckPresser, { kind: 'device' }>;
  }): Promise<DeckPressResult>;
  /** Last seen, on every good call. */
  touch(guildId: string, deviceId: string, now: number): Promise<void>;
  /** A hello's firmware version and driver. */
  hello(guildId: string, deviceId: string, info: DeckDeviceInfo): Promise<void>;
}

const NO_STORE = { 'Cache-Control': 'no-store' } as const;

const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  Response.json(data, { status, headers: { ...NO_STORE, ...headers } });

/** A plain 404 with no body, like the overlays: nothing says why. */
export const deckDeviceNotFound = () => new Response(null, { status: 404, headers: NO_STORE });

const invalid = (message: string) =>
  json({ ok: false, reason: 'invalid', message } satisfies DeckDeviceError, 400);

/** Seconds until the shortest of these windows starts again (at least 1). */
export function deckDeviceRetryAfter(windows: readonly DeckDeviceLimit[], now: number): number {
  const seconds = Math.min(...windows.map((window) => window.seconds));
  const into = Math.floor(now / 1000) % seconds;
  return Math.max(1, seconds - into);
}

const slowDown = (windows: readonly DeckDeviceLimit[], now: number) =>
  json(
    {
      ok: false,
      reason: 'rate_limited',
      message: "That's a lot of requests. Wait a moment.",
    } satisfies DeckDeviceError,
    429,
    { 'Retry-After': String(deckDeviceRetryAfter(windows, now)) },
  );

const isEndpoint = (value: string): value is DeckDeviceEndpoint =>
  (DECK_DEVICE_ENDPOINTS as readonly string[]).includes(value);

/** The body as text, or null when it's bigger than DECK_DEVICE_BODY_MAX. */
async function readBody(request: Request): Promise<string | null> {
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > DECK_DEVICE_BODY_MAX) return null;
  const text = await request.text().catch(() => '');
  return new TextEncoder().encode(text).length > DECK_DEVICE_BODY_MAX ? null : text;
}

/** An empty body counts as {}; anything else must be JSON. */
function parseJson(text: string): { ok: true; value: unknown } | { ok: false } {
  if (!text.trim()) return { ok: true, value: {} };
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false };
  }
}

/**
 * One device call, in the contract's order (section 3): body size, the
 * per-IP limit, the key's shape, the saved deck, the device and its token,
 * the device's limit for this endpoint, the request body, then last seen and
 * the answer. Nothing is read before the per-IP limit, and every way a key
 * can be wrong is the same empty 404.
 */
export async function handleDeckDeviceRequest(
  request: Request,
  params: { key: string; endpoint: string },
  ip: string | null,
  deps: DeckDeviceDeps,
): Promise<Response> {
  const now = deps.now();
  const text = await readBody(request);
  if (text === null) return invalid('That request is too big.');

  if (!(await deps.ipAllowed(ip))) return slowDown(DECK_DEVICE_IP_LIMITS, now);

  const parts = parseDeckDeviceKey(params.key);
  if (!parts || !isEndpoint(params.endpoint)) return deckDeviceNotFound();
  const endpoint = params.endpoint;

  const config = await deps.loadConfig(parts.guildId);
  if (!config) return deckDeviceNotFound();
  const device = deckDeviceForKey(config, parts);
  if (!device) return deckDeviceNotFound();
  const { guildId } = parts;

  if (!(await deps.deviceAllowed(guildId, device.id, endpoint))) {
    return slowDown(DECK_DEVICE_LIMITS[endpoint], now);
  }

  const body = parseJson(text);
  if (!body.ok) return invalid("That request isn't JSON.");

  await deps.touch(guildId, device.id, now).catch(() => undefined);

  switch (endpoint) {
    case 'hello': {
      const parsed = deckDeviceHelloRequestSchema.safeParse(body.value);
      if (!parsed.success) return invalid('Send the firmware version and the display driver.');
      await deps
        .hello(guildId, device.id, { fw: parsed.data.fw, driver: parsed.data.driver, at: now })
        .catch(() => undefined);
      const reply: DeckDeviceHelloResponse = {
        ok: true,
        name: deckDeviceText(device.name, TWITCH_DECK_DEVICE_NAME_MAX) || 'Frog Deck',
        kind: device.kind,
        channel: config.channel ?? null,
        poll: { status: DECK_DEVICE_TIMING.statusMs, deck: DECK_DEVICE_TIMING.deckMs },
      };
      return json(reply);
    }
    case 'deck': {
      if (!isPlainObject(body.value)) return invalid('Send an empty object.');
      const reply: DeckDeviceDeckResponse = deckDeviceDeck(config.deck, device);
      return json(reply);
    }
    case 'status': {
      const parsed = deckDeviceStatusRequestSchema.safeParse(body.value);
      if (!parsed.success) return invalid('Send the press ids you are waiting on (up to 8).');
      const status = await deps.readStatus(guildId).catch(() => null);
      return json(deckDeviceStatus(config.deck, device, status, parsed.data.ids));
    }
    case 'press': {
      const parsed = deckDevicePressRequestSchema.safeParse(body.value);
      if (!parsed.success) return invalid('Send the id of a button on the deck.');
      // Only the id comes from the device: what the button does is read from the saved deck.
      const target = deckDevicePressTarget(config.deck, device.kind, parsed.data.buttonId);
      if (!target.ok) {
        const reply: DeckDevicePressResponse = {
          ok: false,
          reason: target.reason,
          message: target.message,
        };
        return json(reply);
      }
      const { button } = target;
      let result: DeckPressResult;
      try {
        result = await deps.press({
          guildId,
          action: button.action,
          label: button.label,
          buttonId: button.id,
          confirm: parsed.data.confirm,
          config,
          who: { kind: 'device', deviceId: device.id, name: device.name, deviceKind: device.kind },
        });
      } catch (error) {
        // Never the key: only which channel and device.
        console.error('Frog Deck device press failed', { guildId, deviceId: device.id, error });
        result = { ok: false, reason: 'error', message: DECK_DEVICE_MESSAGES.error };
      }
      return json(deckDevicePressReply(result));
    }
  }
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);
