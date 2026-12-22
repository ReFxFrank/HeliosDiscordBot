import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The dashboard's TTS queue controls, for approve and reject: still checked
 * by the dashboard session and server access first, then run through the
 * same core as the mods' queue page (tts-review.ts), with its answers kept.
 */

const GUILD = '1569957462147080303';
const ID = '0f6b2a8e-5d7c-4b1e-9a3f-2c8d1e6b7a90';

const fake = vi.hoisted(() => ({
  rows: [] as { id: string; guildId: string; status: string; userLogin: string; userId: string; text: string }[],
  audits: [] as unknown[],
  logs: [] as unknown[],
  canManage: true,
}));

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('./auth-guards', () => ({
  requireSession: async () => ({ user: { id: '123456789012345678' } }),
  assertCanManage: async () => {
    if (!fake.canManage) throw new Error('Forbidden');
  },
}));
vi.mock('./audit', () => ({
  writeAuditLog: async (entry: unknown) => {
    fake.audits.push(entry);
  },
}));
vi.mock('./config-core', () => ({ applyModuleConfig: vi.fn() }));
vi.mock('./redis', () => ({ getRedis: () => ({}) }));
vi.mock('./twitch-chat-actions', () => ({ runTwitchBotCommand: vi.fn() }));
vi.mock('@refx/database', () => ({
  prisma: {
    twitchTtsMessage: {
      findFirst: async ({ where }: { where: { id: string; guildId: string } }) =>
        fake.rows.find((r) => r.id === where.id && r.guildId === where.guildId) ?? null,
      updateMany: async ({ where, data }: { where: { id: string; guildId: string; status: string | { in: string[] } }; data: { status: string } }) => {
        const row = fake.rows.find((r) => r.id === where.id && r.guildId === where.guildId && (typeof where.status === 'string' ? r.status === where.status : where.status.in.includes(r.status)));
        if (row) row.status = data.status;
        return { count: row ? 1 : 0 };
      },
    },
    twitchModLog: {
      create: async ({ data }: { data: unknown }) => {
        fake.logs.push(data);
      },
    },
  },
}));

const { ttsQueueAction } = await import('./twitch-tts-actions');

beforeEach(() => {
  fake.rows = [{ id: ID, guildId: GUILD, status: 'pending', userLogin: 'frogfan', userId: '42', text: 'hello pond' }];
  fake.audits = [];
  fake.logs = [];
  fake.canManage = true;
});

describe('ttsQueueAction approve / reject', () => {
  it('approves a waiting message and logs it as the dashboard', async () => {
    expect(await ttsQueueAction(GUILD, 'approve', ID)).toEqual({ ok: true });
    expect(fake.rows[0]?.status).toBe('queued');
    expect(fake.audits).toEqual([expect.objectContaining({ action: 'twitch.tts.approve', userId: '123456789012345678' })]);
    expect(fake.logs).toEqual([
      expect.objectContaining({ action: 'approve', actor: 'dashboard:123456789012345678', detail: 'Approved “hello pond”' }),
    ]);
  });

  it('rejects (the bot refunds it) and refuses a second click', async () => {
    expect(await ttsQueueAction(GUILD, 'reject', ID)).toEqual({ ok: true });
    expect(fake.rows[0]?.status).toBe('rejected');
    expect(await ttsQueueAction(GUILD, 'approve', ID)).toEqual({
      ok: false,
      error: 'That message isn’t waiting any more.',
    });
    expect(fake.rows[0]?.status).toBe('rejected');
  });

  it('says a message from another server is gone', async () => {
    fake.rows[0]!.guildId = '1569957462147080999';
    expect(await ttsQueueAction(GUILD, 'approve', ID)).toEqual({ ok: false, error: 'That message is gone.' });
  });

  it('still needs dashboard access first', async () => {
    fake.canManage = false;
    await expect(ttsQueueAction(GUILD, 'approve', ID)).rejects.toThrow('Forbidden');
    expect(fake.rows[0]?.status).toBe('pending');
  });

  it('needs a message to approve', async () => {
    expect(await ttsQueueAction(GUILD, 'approve')).toEqual({ ok: false, error: 'Pick a message.' });
  });
});

describe('skip', () => {
  const NEXT = '1a6b2a8e-5d7c-4b1e-9a3f-2c8d1e6b7a91';
  const playing = (id: string, status: string) => ({
    id,
    guildId: GUILD,
    status,
    userLogin: 'frogfan',
    userId: '42',
    text: 'hello pond',
  });

  it('skips the message it was pressed for, and a second press leaves the next one alone', async () => {
    fake.rows = [playing(ID, 'playing'), playing(NEXT, 'queued')];
    expect(await ttsQueueAction(GUILD, 'skip', ID)).toEqual({ ok: true });
    // The overlay has moved on by the time the second press lands.
    fake.rows[1]!.status = 'playing';
    expect(await ttsQueueAction(GUILD, 'skip', ID)).toEqual({
      ok: false,
      error: 'That message already finished, so nothing was skipped.',
    });
    expect(fake.rows.map((row) => row.status)).toEqual(['skipped', 'playing']);
    expect(fake.logs).toHaveLength(1);
  });

  it('never skips without knowing which message', async () => {
    fake.rows = [playing(ID, 'playing')];
    expect((await ttsQueueAction(GUILD, 'skip')).ok).toBe(false);
    expect(fake.rows[0]!.status).toBe('playing');
  });
});
