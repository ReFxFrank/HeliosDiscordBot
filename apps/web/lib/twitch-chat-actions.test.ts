import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Twitch channel claims on the dashboard: a server can't name a channel
 * another server already has, and only ever disconnects its own broadcaster
 * account. Prisma, auth and Redis are faked; the claim helpers are the real
 * ones from @refx/database.
 */

interface Account {
  id: string;
  login: string;
  guildId: string | null;
  connectedBy: string;
}

const state = vi.hoisted(() => ({
  configs: new Map<string, unknown>(),
  accounts: [] as Account[],
  sessionUser: 'manager',
  owner: false,
  locks: [] as string[],
}));

const applyModuleConfig = vi.hoisted(() =>
  vi.fn(async (guildId: string, _module: string, input: unknown) => {
    state.configs.set(guildId, input);
    return { ok: true as const };
  }),
);

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('./audit', () => ({ writeAuditLog: vi.fn(async () => undefined) }));
vi.mock('./redis', () => ({
  getRedis: vi.fn(),
  publishConfigUpdate: vi.fn(async () => undefined),
}));
vi.mock('./config-core', () => ({ applyModuleConfig }));
vi.mock('./auth-guards', async () => {
  class TwitchBotOwnerOnlyError extends Error {}
  return {
    TwitchBotOwnerOnlyError,
    requireSession: vi.fn(async () => ({ user: { id: state.sessionUser } })),
    assertCanManage: vi.fn(async () => undefined),
    assertCanManageTwitchAccount: vi.fn(async (_s: unknown, _g: string, role: string) => {
      if (role === 'bot' && !state.owner) throw new TwitchBotOwnerOnlyError();
    }),
    getManageableGuilds: vi.fn(() => []),
  };
});

const deleteMany = vi.hoisted(() =>
  vi.fn(async (args: { where: { id: string; guildId?: string } }) => {
    const before = state.accounts.length;
    state.accounts = state.accounts.filter(
      (a) =>
        !(
          a.id === args.where.id &&
          (args.where.guildId === undefined || a.guildId === args.where.guildId)
        ),
    );
    return { count: before - state.accounts.length };
  }),
);

vi.mock('@refx/database', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@refx/database')>();
  const prisma = {
    guildModuleConfig: {
      findUnique: vi.fn(async (args: { where: { guildId_module: { guildId: string } } }) => {
        const config = state.configs.get(args.where.guildId_module.guildId);
        return config === undefined ? null : { config };
      }),
      // Every fake server has the bot in it and Twitch on.
      findMany: vi.fn(async () =>
        [...state.configs].map(([guildId, config]) => ({
          guildId,
          config,
          enabled: true,
          createdAt: new Date(0),
          updatedAt: new Date(),
        })),
      ),
    },
    twitchAccount: {
      findUnique: vi.fn(
        async (args: { where: { id: string } }) =>
          state.accounts.find((a) => a.id === args.where.id) ?? null,
      ),
      findMany: vi.fn(
        async (args: { where: { login?: { equals: string }; guildId?: string | null } }) =>
          state.accounts
            .filter((a) => a.id.startsWith('broadcaster:'))
            .filter(
              (a) =>
                (!args.where.login ||
                  a.login.toLowerCase() === args.where.login.equals.toLowerCase()) &&
                (args.where.guildId === undefined || a.guildId === args.where.guildId),
            )
            .map((a) => ({ ...a, twitchUserId: a.id.slice(12), scopes: [] })),
      ),
      updateMany: vi.fn(
        async (args: { where: { id: string; guildId: null }; data: { guildId: string } }) => {
          const row = state.accounts.find((a) => a.id === args.where.id && a.guildId === null);
          if (row) row.guildId = args.data.guildId;
          return { count: row ? 1 : 0 };
        },
      ),
      deleteMany,
    },
    // No audit history: settings count from when they were created.
    $queryRaw: vi.fn(async () => [{ since: null }]),
    $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        $executeRaw: vi.fn(async (_sql: TemplateStringsArray, key: string) => {
          state.locks.push(key);
          return 1;
        }),
      }),
    ),
  };
  return { ...actual, prisma };
});

const { disconnectTwitchAccount, saveTwitchSection } = await import('./twitch-chat-actions');

beforeEach(() => {
  state.configs = new Map();
  state.accounts = [];
  state.sessionUser = 'manager';
  state.owner = false;
  state.locks = [];
  applyModuleConfig.mockClear();
  deleteMany.mockClear();
});

describe('saving the Twitch channel', () => {
  it('refuses a channel another server already uses', async () => {
    state.configs.set('victim', { channel: 'froggo' });
    state.configs.set('attacker', {});
    const result = await saveTwitchSection('attacker', 'channel', '@Froggo');
    expect(result.ok).toBe(false);
    expect(result.ok ? '' : result.error).toContain('Another server already uses');
    expect(applyModuleConfig).not.toHaveBeenCalled();
    // Checked under the channel's lock, so a racing save waits for this one.
    expect(state.locks).toEqual(['twitch-channel:froggo']);
  });

  it('refuses a channel whose broadcaster connected from another server', async () => {
    state.configs.set('victim', { channel: 'somethingelse' });
    state.accounts.push({
      id: 'broadcaster:1',
      login: 'froggo',
      guildId: 'victim',
      connectedBy: 'streamer',
    });
    const result = await saveTwitchSection('attacker', 'channel', 'froggo');
    expect(result.ok).toBe(false);
  });

  it('saves a free channel, and other settings of a server that already has one', async () => {
    state.configs.set('victim', { channel: 'froggo' });
    expect((await saveTwitchSection('victim', 'channel', 'newname')).ok).toBe(true);
    // An existing duplicate never blocks a server's other settings, and an
    // unchanged channel isn't even locked.
    state.configs.set('other', { channel: 'newname' });
    state.locks = [];
    expect((await saveTwitchSection('other', 'commands', [])).ok).toBe(true);
    expect(state.locks).toEqual([]);
    expect(applyModuleConfig).toHaveBeenCalledTimes(2);
  });
});

describe('disconnectTwitchAccount', () => {
  it('never deletes a broadcaster account bound to another server', async () => {
    state.configs.set('attacker', { channel: 'froggo' });
    state.accounts.push({
      id: 'broadcaster:1',
      login: 'froggo',
      guildId: 'victim',
      connectedBy: 'streamer',
    });
    expect((await disconnectTwitchAccount('attacker', 'broadcaster')).ok).toBe(true);
    expect(state.accounts).toHaveLength(1);
  });

  it('never deletes an older unbound account another server also claims', async () => {
    state.configs.set('victim', { channel: 'froggo' });
    state.configs.set('attacker', { channel: 'froggo' });
    state.accounts.push({ id: 'broadcaster:1', login: 'froggo', guildId: null, connectedBy: 's' });
    await disconnectTwitchAccount('attacker', 'broadcaster');
    expect(state.accounts).toEqual([
      { id: 'broadcaster:1', login: 'froggo', guildId: null, connectedBy: 's' },
    ]);
  });

  it('deletes the server’s own broadcaster account, even for a channel it changed', async () => {
    state.configs.set('victim', { channel: 'newname' });
    state.accounts.push(
      { id: 'broadcaster:1', login: 'froggo', guildId: 'victim', connectedBy: 's' },
      // Older and unbound, for the channel only this server names: bound, then removed.
      { id: 'broadcaster:2', login: 'newname', guildId: null, connectedBy: 's' },
      { id: 'broadcaster:3', login: 'someone', guildId: 'elsewhere', connectedBy: 's' },
    );
    await disconnectTwitchAccount('victim', 'broadcaster');
    expect(state.accounts.map((a) => a.id)).toEqual(['broadcaster:3']);
  });

  it('only lets the bot’s owner remove the shared bot account', async () => {
    state.accounts.push({ id: 'bot', login: 'hoppsbot', guildId: null, connectedBy: 'frank' });
    // Not even whoever connected it, once they're no longer an owner.
    state.sessionUser = 'frank';
    const refused = await disconnectTwitchAccount('any', 'bot');
    expect(refused.ok).toBe(false);
    expect(refused.error).toContain('only the bot’s owner');
    expect(state.accounts).toHaveLength(1);

    state.owner = true;
    expect((await disconnectTwitchAccount('any', 'bot')).ok).toBe(true);
    expect(state.accounts).toHaveLength(0);
  });
});
