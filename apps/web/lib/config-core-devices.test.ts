import { beforeEach, describe, expect, it, vi } from 'vitest';
import { twitchChatConfigSchema } from '@refx/shared';

/**
 * applyModuleConfig and the Frog Deck devices: every Twitch save keeps the
 * stored device list (a stale deck editor, the generic save, an imported
 * backup), only the device actions ('write') change it, and the audit entry
 * never holds a nonce.
 */

const GUILD = '1569957462147080303';
const desk = {
  id: 'desk000001',
  name: 'Desk deck',
  kind: 'streamer',
  nonce: 'nonce-desk-aaaaaaaaaaaa',
  createdAt: '2026-12-17T10:00:00.000Z',
};
const removed = { ...desk, id: 'gone000000', name: 'Old deck', nonce: 'nonce-gone-dddddddddddd' };

const db = vi.hoisted(() => ({
  row: null as { config: unknown } | null,
  written: null as unknown,
}));
vi.mock('@refx/database', () => ({
  prisma: {
    guildModuleConfig: {
      findUnique: vi.fn(async () => db.row),
      upsert: vi.fn(async ({ update }: { update: { config: unknown } }) => {
        db.written = update.config;
        db.row = { config: update.config };
      }),
    },
  },
}));
const writeAuditLog = vi.hoisted(() => vi.fn(async (_entry: unknown) => undefined));
vi.mock('./audit', () => ({ writeAuditLog }));
vi.mock('./guild-row', () => ({ ensureGuildRow: vi.fn(async () => undefined) }));
vi.mock('./redis', () => ({
  publishConfigUpdate: vi.fn(async () => undefined),
  publishLiveCommand: vi.fn(async () => undefined),
}));

const { applyModuleConfig } = await import('./config-core');

const devicesWritten = () =>
  (db.written as { deck: { devices: { id: string }[] } }).deck.devices.map((device) => device.id);

beforeEach(() => {
  db.row = {
    config: twitchChatConfigSchema.parse({ channel: 'thesleepyfroggo', deck: { devices: [desk] } }),
  };
  db.written = null;
  vi.clearAllMocks();
});

describe('applyModuleConfig keeps the Frog Deck devices', () => {
  it('keeps the stored list on an ordinary save, whatever it was given', async () => {
    // The deck editor's copy has no devices.
    const editor = twitchChatConfigSchema.parse({
      channel: 'thesleepyfroggo',
      deck: { columns: 3 },
    });
    expect(await applyModuleConfig(GUILD, 'TWITCH_CHAT', editor, '42')).toEqual({ ok: true });
    expect(devicesWritten()).toEqual([desk.id]);
    expect((db.written as { deck: { columns: number } }).deck.columns).toBe(3);

    // A stale tab (or a crafted save) bringing back a removed device.
    const stale = { channel: 'thesleepyfroggo', deck: { devices: [desk, removed] } };
    expect((await applyModuleConfig(GUILD, 'TWITCH_CHAT', stale, '42')).ok).toBe(true);
    expect(devicesWritten()).toEqual([desk.id]);
  });

  it('imports a backup exported without nonces', async () => {
    const backup = {
      channel: 'thesleepyfroggo',
      deck: { devices: [{ ...removed, nonce: undefined }] },
    };
    expect((await applyModuleConfig(GUILD, 'TWITCH_CHAT', backup, '42')).ok).toBe(true);
    expect(devicesWritten()).toEqual([desk.id]);
  });

  it('lets the device actions write the list', async () => {
    const next = { channel: 'thesleepyfroggo', deck: { devices: [] } };
    expect(
      (await applyModuleConfig(GUILD, 'TWITCH_CHAT', next, '42', { deckDevices: 'write' })).ok,
    ).toBe(true);
    expect(devicesWritten()).toEqual([]);
  });

  it('never puts a nonce in the audit log', async () => {
    await applyModuleConfig(GUILD, 'TWITCH_CHAT', { channel: 'thesleepyfroggo' }, '42');
    const audit = JSON.stringify(writeAuditLog.mock.calls);
    expect(audit).toContain('Desk deck');
    expect(audit).not.toContain(desk.nonce);
    // The database still has it (the server needs it to check keys).
    expect(JSON.stringify(db.written)).toContain(desk.nonce);
  });
});
