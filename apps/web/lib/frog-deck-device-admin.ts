import {
  DECK_DEVICE_KINDS,
  TWITCH_DECK_DEVICES_MAX,
  deckDeviceLink,
  maskDeckDeviceLink,
  twitchDeckDeviceSchema,
  type DeckDeviceDriver,
  type DeckDeviceKind,
  type TwitchDeckDevice,
} from '@refx/shared';
import {
  deckDeviceKeyFor,
  newDeckDeviceId,
  newDeckDeviceNonce,
  type DeckDeviceSeen,
} from './frog-deck-device';

/**
 * The dashboard's side of the Frog Deck devices: the Devices card's rows and
 * the changes its buttons make to the device list (add, rename, new link,
 * remove). Pure; the server actions (frog-deck-device-actions.ts) load and
 * save around them. A row never holds a nonce or a full link: the full link
 * only goes out when asked for (Add, New link, Show link).
 */

/** One device on the Devices card. */
export interface DeckDeviceRow {
  id: string;
  name: string;
  kind: DeckDeviceKind;
  createdAt: string;
  /** Epoch ms of its last call, or null. */
  lastSeen: number | null;
  /** From its last hello. */
  firmware: string | null;
  driver: DeckDeviceDriver | null;
  /** The link with all but the last 4 characters of its token hidden. */
  masked: string;
}

/**
 * The site's address for device links: the canonical origin the middleware
 * redirects www. to (DASHBOARD_URL, else AUTH_URL), else this request's
 * host. The device follows no redirects, so it must be the address the site
 * answers on, never one the middleware sends elsewhere.
 */
export function deckDeviceOrigin(env: Record<string, string | undefined>, host: string): string {
  for (const raw of [env.DASHBOARD_URL, env.AUTH_URL]) {
    if (!raw) continue;
    try {
      const url = new URL(raw);
      if (url.protocol === 'https:' || url.protocol === 'http:') return url.origin;
    } catch {
      // Not a URL: try the next one.
    }
  }
  return `https://${host}`;
}

/** A device's full link (the key is recomputed; it's never stored). */
export const deckDeviceLinkFor = (
  origin: string,
  guildId: string,
  device: Pick<TwitchDeckDevice, 'id' | 'nonce'>,
  secret?: string,
): string => deckDeviceLink(origin, deckDeviceKeyFor(guildId, device, secret));

export function deckDeviceRows(
  guildId: string,
  devices: readonly TwitchDeckDevice[],
  origin: string,
  seen: Record<string, DeckDeviceSeen>,
  secret?: string,
): DeckDeviceRow[] {
  return devices.map((device) => ({
    id: device.id,
    name: device.name,
    kind: device.kind,
    createdAt: device.createdAt,
    lastSeen: seen[device.id]?.seenAt ?? null,
    firmware: seen[device.id]?.info?.fw ?? null,
    driver: seen[device.id]?.info?.driver ?? null,
    masked: maskDeckDeviceLink(deckDeviceLinkFor(origin, guildId, device, secret)),
  }));
}

// ── Changes to the list ─────────────────────────────────────────────────────

type Change =
  | { ok: true; devices: TwitchDeckDevice[]; device: TwitchDeckDevice }
  | { ok: false; error: string };

/** A name as saved (trimmed), or why it can't be one. */
export function deckDeviceName(
  value: unknown,
  devices: readonly TwitchDeckDevice[],
  except: string | null = null,
): { ok: true; name: string } | { ok: false; error: string } {
  const parsed = twitchDeckDeviceSchema.shape.name.safeParse(
    typeof value === 'string' ? value : '',
  );
  if (!parsed.success)
    return { ok: false, error: parsed.error.issues[0]?.message ?? 'Give the device a name.' };
  const name = parsed.data;
  const taken = devices.some(
    (device) => device.id !== except && device.name.toLowerCase() === name.toLowerCase(),
  );
  return taken
    ? { ok: false, error: `There’s already a device called “${name}”.` }
    : { ok: true, name };
}

export function addDeckDevice(
  devices: readonly TwitchDeckDevice[],
  input: { name: unknown; kind: unknown },
  now: Date = new Date(),
): Change {
  if (devices.length >= TWITCH_DECK_DEVICES_MAX) {
    return {
      ok: false,
      error: `Up to ${TWITCH_DECK_DEVICES_MAX} devices can be linked. Remove one first.`,
    };
  }
  const name = deckDeviceName(input.name, devices);
  if (!name.ok) return name;
  if (!(DECK_DEVICE_KINDS as readonly unknown[]).includes(input.kind)) {
    return { ok: false, error: 'Pick what the device is for.' };
  }
  let id = newDeckDeviceId();
  while (devices.some((device) => device.id === id)) id = newDeckDeviceId();
  const device: TwitchDeckDevice = {
    id,
    name: name.name,
    kind: input.kind as DeckDeviceKind,
    nonce: newDeckDeviceNonce(),
    createdAt: now.toISOString(),
  };
  return { ok: true, devices: [...devices, device], device };
}

const GONE = 'That device isn’t linked any more. Reload the page.';

export function renameDeckDevice(
  devices: readonly TwitchDeckDevice[],
  id: unknown,
  name: unknown,
): Change {
  const device = devices.find((entry) => entry.id === id);
  if (!device) return { ok: false, error: GONE };
  const checked = deckDeviceName(name, devices, device.id);
  if (!checked.ok) return checked;
  const renamed = { ...device, name: checked.name };
  return {
    ok: true,
    devices: devices.map((entry) => (entry.id === device.id ? renamed : entry)),
    device: renamed,
  };
}

/** "New link": a fresh nonce, so the old link stops working at once. */
export function rotateDeckDevice(devices: readonly TwitchDeckDevice[], id: unknown): Change {
  const device = devices.find((entry) => entry.id === id);
  if (!device) return { ok: false, error: GONE };
  let nonce = newDeckDeviceNonce();
  while (nonce === device.nonce) nonce = newDeckDeviceNonce();
  const rotated = { ...device, nonce };
  return {
    ok: true,
    devices: devices.map((entry) => (entry.id === device.id ? rotated : entry)),
    device: rotated,
  };
}

export function removeDeckDevice(devices: readonly TwitchDeckDevice[], id: unknown): Change {
  const device = devices.find((entry) => entry.id === id);
  if (!device) return { ok: false, error: GONE };
  return { ok: true, devices: devices.filter((entry) => entry.id !== device.id), device };
}
