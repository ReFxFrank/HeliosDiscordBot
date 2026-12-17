import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The approve/reject core shared by the dashboard and the mods' queue page:
 * only a waiting message moves, a second click (or a second mod) is told it's
 * already handled, a reject only marks the row (the bot refunds it) and the
 * logs name who did it and from where.
 */

vi.mock('@refx/database', () => ({ prisma: {} }));
vi.mock('./audit', () => ({ writeAuditLog: vi.fn() }));

const { reviewTtsMessage, ttsReviewActor, quotedTts } = await import('./tts-review');
type Store = Parameters<typeof reviewTtsMessage>[1] & object;

const GUILD = '1569957462147080303';
const ID = '0f6b2a8e-5d7c-4b1e-9a3f-2c8d1e6b7a90';

interface Row {
  id: string;
  guildId: string;
  status: string;
  userLogin: string;
  userId: string;
  text: string;
}

let rows: Row[];
let audits: unknown[];
let logs: Record<string, unknown>[];

function memoryStore(overrides: Partial<Store> = {}): Store {
  return {
    find: async (guildId, id) => rows.find((r) => r.id === id && r.guildId === guildId) ?? null,
    decide: async (guildId, id, status) => {
      const row = rows.find((r) => r.id === id && r.guildId === guildId && r.status === 'pending');
      if (!row) return 0;
      row.status = status;
      return 1;
    },
    audit: async (entry) => {
      audits.push(entry);
    },
    modLog: async (entry) => {
      logs.push(entry as unknown as Record<string, unknown>);
    },
    ...overrides,
  };
}

const mod = { kind: 'mod-page', twitchUserId: '77', login: 'mossymod' } as const;
const dashboard = { kind: 'dashboard', userId: '123456789012345678' } as const;

beforeEach(() => {
  rows = [{ id: ID, guildId: GUILD, status: 'pending', userLogin: 'frogfan', userId: '42', text: 'hello pond' }];
  audits = [];
  logs = [];
});

describe('reviewTtsMessage', () => {
  it('approves a waiting message into the play queue', async () => {
    const result = await reviewTtsMessage({ guildId: GUILD, id: ID, decision: 'approve', reviewer: mod }, memoryStore());
    expect(result).toEqual({ ok: true, status: 'queued' });
    expect(rows[0]?.status).toBe('queued');
  });

  it('rejects by marking it rejected, which the bot settles and refunds', async () => {
    const result = await reviewTtsMessage({ guildId: GUILD, id: ID, decision: 'reject', reviewer: mod }, memoryStore());
    expect(result).toEqual({ ok: true, status: 'rejected' });
    // Exactly the status the bot's settlement refunds (twitchTts ttsSettlement).
    expect(rows[0]?.status).toBe('rejected');
  });

  it('only moves a message that is still waiting', async () => {
    for (const status of ['queued', 'playing', 'played', 'rejected', 'expired', 'skipped']) {
      rows[0]!.status = status;
      const result = await reviewTtsMessage({ guildId: GUILD, id: ID, decision: 'approve', reviewer: mod }, memoryStore());
      expect(result).toEqual({ ok: false, reason: 'handled' });
      expect(rows[0]?.status).toBe(status);
    }
    expect(logs).toEqual([]);
  });

  it('tells a double click or a second mod that it is already handled', async () => {
    const store = memoryStore();
    const [first, second] = await Promise.all([
      reviewTtsMessage({ guildId: GUILD, id: ID, decision: 'approve', reviewer: mod }, store),
      reviewTtsMessage({ guildId: GUILD, id: ID, decision: 'reject', reviewer: { ...mod, login: 'othermod' } }, store),
    ]);
    expect([first, second].filter((r) => r.ok)).toHaveLength(1);
    expect([first, second].filter((r) => !r.ok)).toEqual([{ ok: false, reason: 'handled' }]);
    expect(logs).toHaveLength(1);
  });

  it('trusts the guarded update, not the read, when they disagree', async () => {
    const store = memoryStore({ decide: async () => 0 });
    const result = await reviewTtsMessage({ guildId: GUILD, id: ID, decision: 'reject', reviewer: mod }, store);
    expect(result).toEqual({ ok: false, reason: 'handled' });
    expect(logs).toEqual([]);
  });

  it('never touches another server’s message', async () => {
    const result = await reviewTtsMessage(
      { guildId: '1569957462147080999', id: ID, decision: 'approve', reviewer: mod },
      memoryStore(),
    );
    expect(result).toEqual({ ok: false, reason: 'gone' });
    expect(rows[0]?.status).toBe('pending');
  });

  it('logs a mod page decision with the mod’s login, and no dashboard audit', async () => {
    await reviewTtsMessage({ guildId: GUILD, id: ID, decision: 'reject', reviewer: mod }, memoryStore());
    expect(audits).toEqual([]);
    expect(logs).toEqual([
      {
        guildId: GUILD,
        kind: 'tts',
        action: 'reject',
        detail: 'Rejected “hello pond” on the mod page',
        userLogin: 'frogfan',
        userId: '42',
        actor: 'modpage:mossymod',
        data: { messageId: ID, via: 'mod-page', moderatorId: '77' },
      },
    ]);
  });

  it('logs a dashboard decision as before, with its audit entry', async () => {
    await reviewTtsMessage({ guildId: GUILD, id: ID, decision: 'approve', reviewer: dashboard }, memoryStore());
    expect(audits).toEqual([
      {
        guildId: GUILD,
        userId: dashboard.userId,
        action: 'twitch.tts.approve',
        module: 'TWITCH_CHAT',
        before: { id: ID, status: 'pending' },
        after: { count: 1 },
      },
    ]);
    expect(logs).toEqual([
      expect.objectContaining({ action: 'approve', detail: 'Approved “hello pond”', actor: `dashboard:${dashboard.userId}` }),
    ]);
  });

  it('keeps the decision when a log can’t be written', async () => {
    const store = memoryStore({
      audit: async () => {
        throw new Error('db down');
      },
      modLog: async () => {
        throw new Error('db down');
      },
    });
    const result = await reviewTtsMessage({ guildId: GUILD, id: ID, decision: 'approve', reviewer: dashboard }, store);
    expect(result).toEqual({ ok: true, status: 'queued' });
  });

  it('names the actor and shortens long messages for the log', () => {
    expect(ttsReviewActor(mod)).toBe('modpage:mossymod');
    expect(ttsReviewActor(dashboard)).toBe(`dashboard:${dashboard.userId}`);
    const long = quotedTts('x'.repeat(300));
    expect(long.length).toBe(122);
    expect(long.endsWith('…”')).toBe(true);
  });
});
