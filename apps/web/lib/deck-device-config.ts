import {
  TWITCH_DECK_DEVICES_MAX,
  twitchDeckDeviceSchema,
  type TwitchDeckDevice,
} from '@refx/shared';

/**
 * Keeping the Frog Deck devices (config `deck.devices`) on the server. Their
 * nonces make the device links, so:
 *
 * - pages never get them: the loaders behind every dashboard and public page
 *   hand out the config with `devices: []` (`withoutDeckDevices`), and the
 *   Devices card gets its own list without nonces;
 * - only the device actions change the list: every other save of the Twitch
 *   settings (a page, the generic module save, an imported backup, the TTS
 *   reward sync…) keeps the stored list, whatever it was given
 *   (`stripIncomingDeckDevices` before parsing, `withDeckDevices` after), so a
 *   stale tab or an old backup can't bring back a removed device or an old
 *   link.
 *
 * Pure, so the rules are tested without a database.
 */

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/**
 * A Twitch config (or anything shaped like one) as pages get it: the same,
 * with no devices. Returns a copy; anything without a deck comes back as is.
 */
export function withoutDeckDevices<T>(config: T): T {
  if (!isRecord(config) || !isRecord(config.deck)) return config;
  return { ...config, deck: { ...config.deck, devices: [] } } as T;
}

/**
 * The devices given to a save, taken out before it's parsed: what's stored
 * goes back in afterwards. A backup exported without nonces still imports.
 */
export const stripIncomingDeckDevices = withoutDeckDevices;

/**
 * The devices stored in a saved Twitch config (raw JSON from the database),
 * each one checked; anything that isn't a device is dropped.
 */
export function storedDeckDevices(raw: unknown): TwitchDeckDevice[] {
  if (!isRecord(raw) || !isRecord(raw.deck) || !Array.isArray(raw.deck.devices)) return [];
  const devices: TwitchDeckDevice[] = [];
  const ids = new Set<string>();
  const names = new Set<string>();
  for (const entry of raw.deck.devices) {
    const parsed = twitchDeckDeviceSchema.safeParse(entry);
    if (!parsed.success) continue;
    const name = parsed.data.name.toLowerCase();
    if (ids.has(parsed.data.id) || names.has(name)) continue;
    ids.add(parsed.data.id);
    names.add(name);
    devices.push(parsed.data);
    if (devices.length >= TWITCH_DECK_DEVICES_MAX) break;
  }
  return devices;
}

/** A parsed Twitch config with this device list. */
export function withDeckDevices<T>(config: T, devices: TwitchDeckDevice[]): T {
  if (!isRecord(config) || !isRecord(config.deck)) return config;
  return { ...config, deck: { ...config.deck, devices } } as T;
}
