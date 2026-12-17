import { describe, expect, it, vi } from 'vitest';
import {
  DECK_DEVICE_ID,
  DECK_DEVICE_NONCE,
  parseDeckDeviceLink,
  type TwitchDeckDevice,
} from '@refx/shared';

/**
 * The Devices card's rows and the changes to the device list: names checked
 * and unique, at most 8, New link changes the nonce (and so the link), Remove
 * takes the device out, and a row never holds a nonce or a full link.
 */

vi.mock('@refx/database', () => ({ overlayLinkSecret: () => 'test-link-secret' }));

const {
  addDeckDevice,
  deckDeviceLinkFor,
  deckDeviceOrigin,
  deckDeviceRows,
  removeDeckDevice,
  renameDeckDevice,
  rotateDeckDevice,
} = await import('./frog-deck-device-admin');

const GUILD = '1569957462147080303';
const ORIGIN = 'https://thesleepyfroggo.com';
const desk: TwitchDeckDevice = {
  id: 'desk000001',
  name: 'Desk deck',
  kind: 'streamer',
  nonce: 'nonce-desk-aaaaaaaaaaaa',
  createdAt: '2026-12-17T10:00:00.000Z',
};

describe('the device list', () => {
  it('adds a named device with a fresh id and nonce', () => {
    const added = addDeckDevice([], { name: '  Desk deck ', kind: 'streamer' }, new Date(0));
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    expect(added.device).toMatchObject({
      name: 'Desk deck',
      kind: 'streamer',
      createdAt: '1970-01-01T00:00:00.000Z',
    });
    expect(added.device.id).toMatch(DECK_DEVICE_ID);
    expect(added.device.nonce).toMatch(DECK_DEVICE_NONCE);
    expect(added.devices).toHaveLength(1);
    const mods = addDeckDevice(added.devices, { name: 'Mod deck', kind: 'mods' });
    expect(mods.ok && mods.devices.map((device) => device.kind)).toEqual(['streamer', 'mods']);
  });

  it('refuses a bad or taken name, an unknown kind, and a ninth device', () => {
    expect(addDeckDevice([desk], { name: 'desk DECK', kind: 'mods' })).toMatchObject({
      ok: false,
      error: expect.stringMatching(/already a device/),
    });
    expect(addDeckDevice([], { name: '   ', kind: 'streamer' })).toMatchObject({ ok: false });
    expect(addDeckDevice([], { name: 'x'.repeat(25), kind: 'streamer' })).toMatchObject({
      ok: false,
    });
    expect(addDeckDevice([], { name: 'Bad\u0007name', kind: 'streamer' })).toMatchObject({
      ok: false,
    });
    expect(addDeckDevice([], { name: 'Desk', kind: 'admin' })).toMatchObject({ ok: false });
    expect(addDeckDevice([], { name: { toString: () => 'x' }, kind: 'streamer' })).toMatchObject({
      ok: false,
    });
    const eight = Array.from({ length: 8 }, (_, i) => ({
      ...desk,
      id: `device000${i}`,
      name: `Deck ${i}`,
    }));
    expect(addDeckDevice(eight, { name: 'One more', kind: 'streamer' })).toMatchObject({
      ok: false,
      error: expect.stringMatching(/Up to 8/),
    });
  });

  it('renames, keeping the nonce (the link still works)', () => {
    const renamed = renameDeckDevice([desk], desk.id, 'Big deck');
    expect(renamed).toMatchObject({ ok: true, device: { name: 'Big deck', nonce: desk.nonce } });
    // Its own name in another case is fine; another device's isn't.
    expect(renameDeckDevice([desk], desk.id, 'DESK DECK').ok).toBe(true);
    const mods = { ...desk, id: 'mods000002', name: 'Mod deck', kind: 'mods' as const };
    expect(renameDeckDevice([desk, mods], mods.id, 'desk deck').ok).toBe(false);
    expect(renameDeckDevice([desk], 'nope000000', 'X')).toMatchObject({ ok: false });
  });

  it('New link changes the nonce, so the link changes', () => {
    const rotated = rotateDeckDevice([desk], desk.id);
    expect(rotated.ok).toBe(true);
    if (!rotated.ok) return;
    expect(rotated.device.nonce).not.toBe(desk.nonce);
    expect(rotated.device.nonce).toMatch(DECK_DEVICE_NONCE);
    expect(deckDeviceLinkFor(ORIGIN, GUILD, rotated.device)).not.toBe(
      deckDeviceLinkFor(ORIGIN, GUILD, desk),
    );
    expect(rotateDeckDevice([desk], 'nope000000').ok).toBe(false);
  });

  it('removes a device', () => {
    expect(removeDeckDevice([desk], desk.id)).toMatchObject({ ok: true, devices: [] });
    expect(removeDeckDevice([desk], 'nope000000').ok).toBe(false);
  });
});

describe('the card’s rows and links', () => {
  it('shows last seen and firmware, and the link masked, never a nonce', () => {
    const [row] = deckDeviceRows(GUILD, [desk], ORIGIN, {
      [desk.id]: { seenAt: 1234, info: { fw: '1.0.0', driver: 'st7789', at: 1200 } },
    });
    const link = deckDeviceLinkFor(ORIGIN, GUILD, desk);
    expect(row).toEqual({
      id: desk.id,
      name: 'Desk deck',
      kind: 'streamer',
      createdAt: desk.createdAt,
      lastSeen: 1234,
      firmware: '1.0.0',
      driver: 'st7789',
      masked: `${ORIGIN}/api/deck-device/…${link.slice(-4)}`,
    });
    expect(JSON.stringify(row)).not.toContain(desk.nonce);
    expect(JSON.stringify(row)).not.toContain(link.split('/').pop()!.slice(-32, -4));
    expect(deckDeviceRows(GUILD, [desk], ORIGIN, {})[0]).toMatchObject({
      lastSeen: null,
      firmware: null,
    });
  });

  it('makes links the device can read, on the canonical address', () => {
    const link = deckDeviceLinkFor(
      deckDeviceOrigin({ AUTH_URL: `${ORIGIN}/` }, 'ignored'),
      GUILD,
      desk,
    );
    expect(parseDeckDeviceLink(link)).toMatchObject({ guildId: GUILD, deviceId: desk.id });
    expect(link.startsWith(`${ORIGIN}/api/deck-device/`)).toBe(true);
    expect(deckDeviceOrigin({}, 'localhost:3000')).toBe('https://localhost:3000');
  });

  it('uses the same canonical address as the middleware (DASHBOARD_URL first)', () => {
    // The middleware redirects www. to DASHBOARD_URL's host; the device
    // follows no redirects, so its link must be on that host.
    expect(
      deckDeviceOrigin(
        { DASHBOARD_URL: `${ORIGIN}/`, AUTH_URL: 'https://www.thesleepyfroggo.com' },
        'ignored',
      ),
    ).toBe(ORIGIN);
    expect(deckDeviceOrigin({ DASHBOARD_URL: 'not a url', AUTH_URL: ORIGIN }, 'x')).toBe(ORIGIN);
  });
});
