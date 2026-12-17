'use server';

import { headers } from 'next/headers';
import { revalidatePath } from 'next/cache';
import type { TwitchDeckDevice } from '@refx/shared';
import { assertCanManage, getManageableGuilds, requireSession } from './auth-guards';
import { writeAuditLog } from './audit';
import { forgetDeckDevice, readDeckDevicesSeen } from './frog-deck-device';
import {
  addDeckDevice,
  deckDeviceLinkFor,
  deckDeviceOrigin,
  deckDeviceRows,
  removeDeckDevice,
  renameDeckDevice,
  rotateDeckDevice,
  type DeckDeviceRow,
} from './frog-deck-device-admin';
import { loadDeckConfig } from './frog-deck-press';
import { RateLimitError } from './rate-limit';
import { getRedis } from './redis';
import { applyTwitchChatConfig } from './twitch-channel-claim';

/**
 * The Frog Deck page's Devices card: add a device, rename it, give it a new
 * link (the old one stops working), remove it, and show its link. The same
 * access as saving the deck (Manage Server and the dashboard's mutation
 * limit). The device list belongs to the server: these are the only writes
 * that change it (applyModuleConfig keeps it for every other save).
 *
 * A device's full link only ever goes back to the person who asked for it,
 * and its nonce never does. Each change writes its own audit entry naming
 * the device ({id, name, kind}), never a nonce or a link.
 */

export interface DeckDeviceActionResult {
  ok: boolean;
  error?: string;
  /** The card's rows after the change. */
  devices?: DeckDeviceRow[];
  /** The full link, after Add, New link or Show link only. */
  link?: string;
  /** The device the change was about. */
  id?: string;
}

const GUILD_ID = /^\d{17,20}$/;

/** Signed in with Manage Server (spending the mutation limit), or why not. */
async function manager(guildId: string): Promise<{ userId: string } | { error: string }> {
  if (!GUILD_ID.test(guildId)) return { error: 'That server isn’t available.' };
  let session: Awaited<ReturnType<typeof requireSession>>;
  try {
    session = await requireSession();
  } catch {
    return { error: 'You’re signed out of the dashboard. Sign in again.' };
  }
  try {
    await assertCanManage(session, guildId);
  } catch (error) {
    if (error instanceof RateLimitError)
      return { error: 'That’s a lot of changes. Wait a moment.' };
    const text = error instanceof Error ? error.message : '';
    if (text.startsWith('Forbidden')) return { error: 'You need Manage Server on this server.' };
    if (text.includes('bot isn’t in this server')) {
      return { error: 'The bot isn’t in this server any more. Invite it again first.' };
    }
    console.error('Frog Deck device access check failed', { guildId, error });
    return { error: 'Something went wrong. Try again in a moment.' };
  }
  return { userId: session.user.id };
}

async function origin(): Promise<string> {
  return deckDeviceOrigin(process.env, (await headers()).get('host') ?? '');
}

async function rows(
  guildId: string,
  devices: readonly TwitchDeckDevice[],
): Promise<DeckDeviceRow[]> {
  const seen = await readDeckDevicesSeen(
    getRedis(),
    guildId,
    devices.map((device) => device.id),
  ).catch(() => ({}));
  return deckDeviceRows(guildId, devices, await origin(), seen);
}

/**
 * Load the saved settings, change the device list, save it back through the
 * same checked path as every Twitch save (allowed to write devices), and
 * audit the change.
 */
async function change(
  guildId: string,
  audit: {
    action: string;
    /** What the audit entry's `before` says, from the list before the change. */
    before?: (devices: readonly TwitchDeckDevice[]) => Record<string, string> | undefined;
  },
  apply: (
    devices: TwitchDeckDevice[],
  ) =>
    | { ok: true; devices: TwitchDeckDevice[]; device: TwitchDeckDevice }
    | { ok: false; error: string },
  options: { link?: boolean; after?: (device: TwitchDeckDevice) => Promise<void> } = {},
): Promise<DeckDeviceActionResult> {
  const who = await manager(guildId);
  if ('error' in who) return { ok: false, error: who.error };
  const config = await loadDeckConfig(guildId);
  if (!config) {
    return {
      ok: false,
      error: 'The Twitch settings couldn’t be read. Save them on the Overview page first.',
    };
  }
  const before = audit.before?.(config.deck.devices);
  const changed = apply(config.deck.devices);
  if (!changed.ok) return { ok: false, error: changed.error };
  const saved = await applyTwitchChatConfig(
    guildId,
    { ...config, deck: { ...config.deck, devices: changed.devices } },
    who.userId,
    { deckDevices: 'write' },
  );
  if (!saved.ok) return { ok: false, error: saved.error ?? 'Couldn’t save the device.' };
  const { device } = changed;
  await writeAuditLog({
    guildId,
    userId: who.userId,
    action: audit.action,
    module: 'TWITCH_CHAT',
    ...(before ? { before } : {}),
    after: { id: device.id, name: device.name, kind: device.kind },
  }).catch(() => undefined);
  await options.after?.(device).catch(() => undefined);
  revalidatePath(`/servers/${guildId}/twitch/deck`);
  return {
    ok: true,
    id: device.id,
    devices: await rows(guildId, changed.devices),
    ...(options.link ? { link: deckDeviceLinkFor(await origin(), guildId, device) } : {}),
  };
}

/** Add a device: its link comes back once, to copy into the device's setup page. */
export async function addDeckDeviceAction(
  guildId: string,
  input: { name: unknown; kind: unknown },
): Promise<DeckDeviceActionResult> {
  return change(
    guildId,
    { action: 'twitch.deck.device_add' },
    (devices) => addDeckDevice(devices, { name: input?.name, kind: input?.kind }),
    { link: true },
  );
}

export async function renameDeckDeviceAction(
  guildId: string,
  deviceId: unknown,
  name: unknown,
): Promise<DeckDeviceActionResult> {
  return change(
    guildId,
    {
      action: 'twitch.deck.device_rename',
      before: (devices) => {
        const old = devices.find((device) => device.id === deviceId);
        return old ? { name: old.name } : undefined;
      },
    },
    (devices) => renameDeckDevice(devices, deviceId, name),
  );
}

/** "New link": the old link stops working at once; the new one comes back to copy. */
export async function newDeckDeviceLinkAction(
  guildId: string,
  deviceId: unknown,
): Promise<DeckDeviceActionResult> {
  return change(
    guildId,
    { action: 'twitch.deck.device_new_link' },
    (devices) => rotateDeckDevice(devices, deviceId),
    { link: true },
  );
}

/** Remove a device: its link stops working at once. */
export async function removeDeckDeviceAction(
  guildId: string,
  deviceId: unknown,
): Promise<DeckDeviceActionResult> {
  return change(
    guildId,
    { action: 'twitch.deck.device_remove' },
    (devices) => removeDeckDevice(devices, deviceId),
    { after: (device) => forgetDeckDevice(getRedis(), guildId, device.id) },
  );
}

/** A device's link again (to set it up once more): Manage Server, like the changes. */
export async function showDeckDeviceLinkAction(
  guildId: string,
  deviceId: unknown,
): Promise<DeckDeviceActionResult> {
  const who = await manager(guildId);
  if ('error' in who) return { ok: false, error: who.error };
  const config = await loadDeckConfig(guildId);
  const device = config?.deck.devices.find((entry) => entry.id === deviceId);
  if (!device) return { ok: false, error: 'That device isn’t linked any more. Reload the page.' };
  return { ok: true, id: device.id, link: deckDeviceLinkFor(await origin(), guildId, device) };
}

/**
 * The card's rows (last seen, firmware), polled while the card is open. A
 * read, so it checks access without spending the mutation limit.
 */
export async function deckDevicesAction(guildId: string): Promise<DeckDeviceRow[] | null> {
  const session = await requireSession().catch(() => null);
  if (!session || !getManageableGuilds(session).some((guild) => guild.id === guildId)) return null;
  const config = await loadDeckConfig(guildId);
  return config ? rows(guildId, config.deck.devices) : null;
}
