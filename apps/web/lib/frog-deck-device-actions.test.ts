import { beforeEach, describe, expect, it, vi } from 'vitest';
import { parseDeckDeviceLink, twitchChatConfigSchema, type TwitchChatConfig } from '@refx/shared';

/**
 * The Devices card's actions: Manage Server (and the mutation limit) for
 * every change, the list saved through the Twitch save allowed to write
 * devices, an audit entry naming the device but never its nonce or link, the
 * full link only after Add, New link or Show link, and Remove forgetting
 * last seen. The poll only for manageable servers.
 */

const GUILD = '1569957462147080303';
const desk = {
  id: 'desk000001',
  name: 'Desk deck',
  kind: 'streamer' as const,
  nonce: 'nonce-desk-aaaaaaaaaaaa',
  createdAt: '2026-12-17T10:00:00.000Z',
};

const fake = vi.hoisted(() => ({
  canManage: 'yes' as 'yes' | 'limited' | 'no',
  signedIn: true,
  manageable: ['1569957462147080303'],
  config: null as unknown,
  saveOk: true,
}));

const { RateLimitError } = vi.hoisted(() => ({
  RateLimitError: class RateLimitError extends Error {},
}));
vi.mock('./rate-limit', () => ({ RateLimitError }));
vi.mock('@refx/database', () => ({ overlayLinkSecret: () => 'test-link-secret' }));
vi.mock('next/headers', () => ({
  headers: async () => new Headers({ host: 'thesleepyfroggo.com' }),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
const assertCanManage = vi.hoisted(() =>
  vi.fn(async () => {
    if (fake.canManage === 'limited') throw new RateLimitError('slow');
    if (fake.canManage === 'no') throw new Error('Forbidden: Manage Server required');
  }),
);
vi.mock('./auth-guards', () => ({
  requireSession: async () => {
    if (!fake.signedIn) throw new Error('Unauthorized');
    return { user: { id: '42' } };
  },
  assertCanManage,
  getManageableGuilds: () => fake.manageable.map((id) => ({ id })),
}));
const writeAuditLog = vi.hoisted(() => vi.fn(async (_entry: unknown) => undefined));
vi.mock('./audit', () => ({ writeAuditLog }));
vi.mock('./frog-deck-press', () => ({ loadDeckConfig: async () => fake.config }));
const store = vi.hoisted(() => ({
  set: vi.fn(async () => 'OK'),
  mget: vi.fn(async (...keys: string[]) => keys.map(() => null)),
  del: vi.fn(async (...keys: string[]) => keys.length),
}));
vi.mock('./redis', () => ({ getRedis: () => store }));
const applyTwitchChatConfig = vi.hoisted(() =>
  vi.fn(async (_guildId: string, input: unknown, _userId: string, _options?: unknown) => {
    if (!fake.saveOk) return { ok: false, error: 'Another server already uses that channel.' };
    fake.config = input;
    return { ok: true };
  }),
);
vi.mock('./twitch-channel-claim', () => ({ applyTwitchChatConfig }));

const actions = await import('./frog-deck-device-actions');

const stored = () => fake.config as TwitchChatConfig;

beforeEach(() => {
  process.env.AUTH_URL = 'https://thesleepyfroggo.com';
  fake.canManage = 'yes';
  fake.signedIn = true;
  fake.manageable = [GUILD];
  fake.saveOk = true;
  fake.config = twitchChatConfigSchema.parse({
    channel: 'thesleepyfroggo',
    deck: { devices: [desk] },
  });
  vi.clearAllMocks();
});

describe('adding a device', () => {
  it('saves it, audits it without secrets, and gives its link once', async () => {
    const result = await actions.addDeckDeviceAction(GUILD, { name: 'Mod deck', kind: 'mods' });
    expect(result.ok).toBe(true);
    const added = stored().deck.devices.find((device) => device.name === 'Mod deck')!;
    expect(added.kind).toBe('mods');
    expect(applyTwitchChatConfig).toHaveBeenCalledWith(
      GUILD,
      expect.objectContaining({ channel: 'thesleepyfroggo' }),
      '42',
      { deckDevices: 'write' },
    );
    // The link opens the new device; the rows don't hold it.
    expect(parseDeckDeviceLink(result.link)).toMatchObject({ guildId: GUILD, deviceId: added.id });
    expect(result.link!.startsWith('https://thesleepyfroggo.com/api/deck-device/')).toBe(true);
    expect(result.devices?.map((row) => row.name)).toEqual(['Desk deck', 'Mod deck']);
    const rows = JSON.stringify(result.devices);
    expect(rows).not.toContain(added.nonce);
    expect(rows).not.toContain(parseDeckDeviceLink(result.link)!.token);
    expect(writeAuditLog).toHaveBeenCalledWith({
      guildId: GUILD,
      userId: '42',
      action: 'twitch.deck.device_add',
      module: 'TWITCH_CHAT',
      after: { id: added.id, name: 'Mod deck', kind: 'mods' },
    });
    const audit = JSON.stringify(writeAuditLog.mock.calls);
    expect(audit).not.toContain(added.nonce);
    expect(audit).not.toContain('api/deck-device');
  });

  it('says why it can’t', async () => {
    expect(
      await actions.addDeckDeviceAction(GUILD, { name: 'desk deck', kind: 'mods' }),
    ).toMatchObject({
      ok: false,
      error: expect.stringMatching(/already a device/),
    });
    fake.saveOk = false;
    expect(await actions.addDeckDeviceAction(GUILD, { name: 'New', kind: 'mods' })).toMatchObject({
      ok: false,
      error: expect.stringMatching(/Another server/),
    });
    fake.config = null;
    expect(await actions.addDeckDeviceAction(GUILD, { name: 'New', kind: 'mods' })).toMatchObject({
      ok: false,
    });
    expect(writeAuditLog).not.toHaveBeenCalled();
  });
});

describe('who may change devices', () => {
  it('needs Manage Server and stays within the mutation limit', async () => {
    fake.canManage = 'no';
    expect(await actions.removeDeckDeviceAction(GUILD, desk.id)).toMatchObject({
      ok: false,
      error: expect.stringMatching(/Manage Server/),
    });
    fake.canManage = 'limited';
    expect(await actions.newDeckDeviceLinkAction(GUILD, desk.id)).toMatchObject({
      ok: false,
      error: expect.stringMatching(/lot of changes/),
    });
    fake.canManage = 'yes';
    fake.signedIn = false;
    expect(await actions.showDeckDeviceLinkAction(GUILD, desk.id)).toMatchObject({
      ok: false,
      error: expect.stringMatching(/signed out/),
    });
    expect(
      await actions.addDeckDeviceAction('not-a-guild', { name: 'X', kind: 'mods' }),
    ).toMatchObject({
      ok: false,
    });
    expect(applyTwitchChatConfig).not.toHaveBeenCalled();
  });
});

describe('changing a device', () => {
  it('renames it, keeping its link', async () => {
    const result = await actions.renameDeckDeviceAction(GUILD, desk.id, 'Big deck');
    expect(result).toMatchObject({ ok: true });
    expect(result.link).toBeUndefined();
    expect(stored().deck.devices[0]).toMatchObject({ name: 'Big deck', nonce: desk.nonce });
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'twitch.deck.device_rename',
        before: { name: 'Desk deck' },
        after: { id: desk.id, name: 'Big deck', kind: 'streamer' },
      }),
    );
  });

  it('New link: a new nonce and a new link, the old one gone', async () => {
    const before = await actions.showDeckDeviceLinkAction(GUILD, desk.id);
    const result = await actions.newDeckDeviceLinkAction(GUILD, desk.id);
    expect(result.ok).toBe(true);
    expect(stored().deck.devices[0]!.nonce).not.toBe(desk.nonce);
    expect(result.link).toBeTruthy();
    expect(result.link).not.toBe(before.link);
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'twitch.deck.device_new_link' }),
    );
  });

  it('removes it and forgets when it was seen', async () => {
    const result = await actions.removeDeckDeviceAction(GUILD, desk.id);
    expect(result).toMatchObject({ ok: true, devices: [] });
    expect(stored().deck.devices).toEqual([]);
    expect(store.del).toHaveBeenCalledWith(
      `frogdeck:device:seen:${GUILD}:${desk.id}`,
      `frogdeck:device:info:${GUILD}:${desk.id}`,
    );
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'twitch.deck.device_remove' }),
    );
    expect(await actions.removeDeckDeviceAction(GUILD, desk.id)).toMatchObject({ ok: false });
  });

  it('shows a link only for a device that is still there', async () => {
    const shown = await actions.showDeckDeviceLinkAction(GUILD, desk.id);
    expect(parseDeckDeviceLink(shown.link)).toMatchObject({ deviceId: desk.id });
    expect(assertCanManage).toHaveBeenCalled();
    expect(await actions.showDeckDeviceLinkAction(GUILD, 'nope000000')).toMatchObject({
      ok: false,
    });
  });
});

describe('the card’s poll', () => {
  it('lists the rows for a manageable server only, without spending the mutation limit', async () => {
    const rows = await actions.deckDevicesAction(GUILD);
    expect(rows?.map((row) => row.id)).toEqual([desk.id]);
    expect(JSON.stringify(rows)).not.toContain(desk.nonce);
    expect(assertCanManage).not.toHaveBeenCalled();
    fake.manageable = [];
    expect(await actions.deckDevicesAction(GUILD)).toBeNull();
    fake.signedIn = false;
    expect(await actions.deckDevicesAction(GUILD)).toBeNull();
  });
});
