import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * One Twitch channel per server on every other dashboard path that writes
 * Twitch settings or the broadcaster account: the generic module save, the
 * module toggles, config import and the Twitch OAuth callback. Plus the FiveM
 * host check on save. Prisma, auth and Redis are faked; the claim helpers are
 * the real ones from @refx/database.
 */

interface Config {
  config: unknown;
  enabled: boolean;
  /** Last change (default: now, so the claim holds). */
  updatedAt?: Date;
}
interface Account {
  id: string;
  login: string;
  guildId: string | null;
}

const state = vi.hoisted(() => ({
  configs: new Map<string, Config>(),
  fivem: new Map<string, unknown>(),
  accounts: [] as Account[],
  locks: [] as string[],
  owner: false,
}));

const GUILD = '1569957462147080303';
const OTHER = '1569957462147080304';

const applyModuleConfig = vi.hoisted(() =>
  vi.fn(async (guildId: string, module: string, input: unknown) => {
    if (module === 'FIVEM') state.fivem.set(guildId, input);
    if (module !== 'TWITCH_CHAT') return { ok: true as const };
    const enabled = state.configs.get(guildId)?.enabled ?? false;
    state.configs.set(guildId, { config: input, enabled, updatedAt: new Date() });
    return { ok: true as const };
  }),
);
const applyModuleEnabled = vi.hoisted(() =>
  vi.fn(async (guildId: string, module: string, enabled: boolean) => {
    if (module !== 'TWITCH_CHAT') return;
    const row = state.configs.get(guildId) ?? { config: {}, enabled: false };
    state.configs.set(guildId, { ...row, enabled, updatedAt: new Date() });
  }),
);

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('./audit', () => ({ writeAuditLog: vi.fn(async () => undefined) }));
vi.mock('./redis', () => ({
  publishConfigUpdate: vi.fn(async () => undefined),
  publishLiveCommand: vi.fn(async () => undefined),
  runLiveCommand: vi.fn(async () => null),
}));
vi.mock('./modules', () => ({
  MODULE_META: [{ module: 'TWITCH_CHAT' }, { module: 'POLLS' }],
}));
vi.mock('./setup-presets', () => ({
  setupPreset: (key: string) =>
    key === 'streamer' ? { key, modules: ['TWITCH_CHAT', 'POLLS'] } : null,
}));
vi.mock('./config-core', () => ({
  applyModuleConfig,
  applyModuleEnabled,
  applyGuildSettings: vi.fn(),
  triggerTicketsAutoSetupIfNeeded: vi.fn(async () => undefined),
}));
vi.mock('./auth-guards', async () => {
  class TwitchBotOwnerOnlyError extends Error {}
  return {
    TwitchBotOwnerOnlyError,
    requireSession: vi.fn(async () => ({ user: { id: 'manager' } })),
    assertCanManage: vi.fn(async () => undefined),
    assertCanManageTwitchAccount: vi.fn(async (_s: unknown, _g: string, role: string) => {
      if (role === 'bot' && !state.owner) throw new TwitchBotOwnerOnlyError();
    }),
  };
});
let cookieValue = '';
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => (cookieValue ? { value: cookieValue } : undefined) }),
}));

vi.mock('@refx/database', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@refx/database')>();
  const prisma = {
    globalModuleFlag: {
      findUnique: vi.fn(async () => null),
      findMany: vi.fn(async () => []),
    },
    guildModuleConfig: {
      findUnique: vi.fn(
        async (args: { where: { guildId_module: { guildId: string; module: string } } }) => {
          const { guildId, module } = args.where.guildId_module;
          if (module === 'FIVEM') {
            const config = state.fivem.get(guildId);
            return config === undefined ? null : { config };
          }
          const row = state.configs.get(guildId);
          return row
            ? { config: row.config, enabled: row.enabled, updatedAt: row.updatedAt ?? new Date() }
            : null;
        },
      ),
      // findMany serves both the claim helpers (every fake server has the
      // bot) and setAllModulesEnabled's "what's on already" read.
      findMany: vi.fn(async (args: { where: { guildId?: string } }) =>
        args.where.guildId
          ? []
          : [...state.configs].map(([guildId, row]) => ({
              guildId,
              config: row.config,
              enabled: row.enabled,
              createdAt: new Date(0),
              updatedAt: row.updatedAt ?? new Date(),
            })),
      ),
    },
    guild: { update: vi.fn(async () => undefined) },
    twitchAccount: {
      findMany: vi.fn(async (args: { where: { login: { equals: string } } }) =>
        state.accounts.filter(
          (a) => a.login.toLowerCase() === args.where.login.equals.toLowerCase(),
        ),
      ),
      upsert: vi.fn(
        async (args: { where: { id: string }; update: { login: string; guildId?: string } }) => {
          const existing = state.accounts.find((a) => a.id === args.where.id);
          if (existing) {
            if (args.update.guildId !== undefined) existing.guildId = args.update.guildId;
          } else {
            state.accounts.push({
              id: args.where.id,
              login: args.update.login,
              guildId: args.update.guildId ?? null,
            });
          }
        },
      ),
    },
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

const configActions = await import('./config-actions');
const { importGuildConfig } = await import('./config-transfer');
const { applySetupPreset } = await import('./setup-actions');
const { TWITCH_CLAIM_IDLE_MS } = await import('@refx/database');

/** Twitch switched off and untouched for longer than a claim lasts. */
const lapsed = () => new Date(Date.now() - TWITCH_CLAIM_IDLE_MS - 60_000);
const callback = await import('../app/api/twitch/callback/route');

beforeEach(() => {
  state.configs = new Map();
  state.fivem = new Map();
  state.accounts = [];
  state.locks = [];
  state.owner = false;
  applyModuleConfig.mockClear();
  applyModuleEnabled.mockClear();
  cookieValue = '';
});

describe('saveTwitchChatConfig', () => {
  it('runs the same channel claim check as the Twitch pages', async () => {
    state.configs.set(OTHER, { config: { channel: 'froggo' }, enabled: true });
    const refused = await configActions.saveTwitchChatConfig(GUILD, {
      channel: 'froggo',
    } as never);
    expect(refused.ok).toBe(false);
    expect(refused.error).toContain('Another server already uses');
    expect(state.locks).toEqual(['twitch-channel:froggo']);
    expect(applyModuleConfig).not.toHaveBeenCalled();

    expect((await configActions.saveTwitchChatConfig(GUILD, { channel: 'mine' } as never)).ok).toBe(
      true,
    );
  });

  it('keeps an unchanged channel editable without a check while the claim holds', async () => {
    state.configs.set(GUILD, { config: { channel: 'froggo' }, enabled: false });
    const result = await configActions.saveTwitchChatConfig(GUILD, {
      channel: 'froggo',
    } as never);
    expect(result.ok).toBe(true);
    expect(state.locks).toEqual([]);
  });

  it('won’t revive a lapsed claim on a channel another server has taken since', async () => {
    // GUILD named froggo first, then left Twitch off for over 30 days; OTHER
    // named it meanwhile. Saving GUILD's other settings must not hand it back.
    const since = lapsed();
    state.configs.set(GUILD, { config: { channel: 'froggo' }, enabled: false, updatedAt: since });
    state.configs.set(OTHER, { config: { channel: 'froggo' }, enabled: true });
    const refused = await configActions.saveTwitchChatConfig(GUILD, {
      channel: 'froggo',
    } as never);
    expect(refused.ok).toBe(false);
    expect(refused.error).toContain('Another server already uses');
    expect(state.locks).toEqual(['twitch-channel:froggo']);
    expect(applyModuleConfig).not.toHaveBeenCalled();
    expect(state.configs.get(GUILD)?.updatedAt).toBe(since);
  });

  it('lets a lapsed server pick its channel back up while nobody else has it', async () => {
    state.configs.set(GUILD, {
      config: { channel: 'froggo' },
      enabled: false,
      updatedAt: lapsed(),
    });
    const result = await configActions.saveTwitchChatConfig(GUILD, {
      channel: 'froggo',
    } as never);
    expect(result.ok).toBe(true);
    expect(state.locks).toEqual(['twitch-channel:froggo']);
  });
});

describe('switching Twitch on', () => {
  it('refuses a server whose channel now belongs to another server, with a readable error', async () => {
    state.configs.set(OTHER, { config: { channel: 'froggo' }, enabled: true });
    state.accounts.push({ id: 'broadcaster:1', login: 'froggo', guildId: OTHER });
    state.configs.set(GUILD, { config: { channel: 'froggo' }, enabled: false });
    // Returned, not thrown: production Next.js hides thrown messages.
    const refused = await configActions.setModuleEnabled(GUILD, 'TWITCH_CHAT', true);
    expect(refused.ok).toBe(false);
    expect(refused.error).toMatch(/Another server already uses/);
    expect(applyModuleEnabled).not.toHaveBeenCalled();
    // The bulk toggle still switches everything else on.
    await configActions.setAllModulesEnabled(GUILD, true);
    expect(applyModuleEnabled.mock.calls.map((call) => [call[1], call[2]])).toEqual([
      ['POLLS', true],
    ]);
  });

  it('lets the server that owns its channel switch Twitch on, and off again', async () => {
    state.configs.set(GUILD, { config: { channel: 'froggo' }, enabled: false });
    expect(await configActions.setModuleEnabled(GUILD, 'TWITCH_CHAT', true)).toEqual({ ok: true });
    expect(state.configs.get(GUILD)?.enabled).toBe(true);
    expect(await configActions.setModuleEnabled(GUILD, 'TWITCH_CHAT', false)).toEqual({ ok: true });
    expect(state.configs.get(GUILD)?.enabled).toBe(false);
  });

  it('doesn’t rewrite Twitch that is already off (that would revive a lapsed claim)', async () => {
    const since = lapsed();
    state.configs.set(GUILD, { config: { channel: 'froggo' }, enabled: false, updatedAt: since });
    expect(await configActions.setModuleEnabled(GUILD, 'TWITCH_CHAT', false)).toEqual({ ok: true });
    expect(applyModuleEnabled).not.toHaveBeenCalled();
    expect(state.configs.get(GUILD)?.updatedAt).toBe(since);
  });

  it('reports an operator-disabled module as a result, not a thrown error', async () => {
    const { prisma } = await import('@refx/database');
    vi.mocked(prisma.globalModuleFlag.findUnique).mockResolvedValueOnce({
      enabled: false,
    } as never);
    const refused = await configActions.setModuleEnabled(GUILD, 'POLLS', true);
    expect(refused).toEqual({
      ok: false,
      error: 'This module is currently disabled by the bot operator.',
    });
    expect(applyModuleEnabled).not.toHaveBeenCalled();
  });
});

describe('applySetupPreset', () => {
  it('leaves Twitch off when its channel belongs to another server, and applies the rest', async () => {
    state.configs.set(OTHER, { config: { channel: 'froggo' }, enabled: true });
    state.accounts.push({ id: 'broadcaster:1', login: 'froggo', guildId: OTHER });
    state.configs.set(GUILD, { config: { channel: 'froggo' }, enabled: false });
    await applySetupPreset(GUILD, 'streamer');
    expect(applyModuleEnabled.mock.calls.map((call) => [call[1], call[2]])).toEqual([
      ['POLLS', true],
    ]);
    expect(state.configs.get(GUILD)?.enabled).toBe(false);
  });

  it('switches Twitch on for the server that owns its channel', async () => {
    state.configs.set(GUILD, { config: { channel: 'froggo' }, enabled: false });
    await applySetupPreset(GUILD, 'streamer');
    expect(state.configs.get(GUILD)?.enabled).toBe(true);
  });
});

describe('importGuildConfig', () => {
  it('skips Twitch settings that name another server’s channel', async () => {
    state.configs.set(OTHER, { config: { channel: 'froggo' }, enabled: true });
    const summary = await importGuildConfig(
      GUILD,
      JSON.stringify({
        version: 1,
        modules: {
          TWITCH_CHAT: { enabled: true, config: { channel: 'froggo' } },
          POLLS: { enabled: true, config: {} },
        },
      }),
    );
    expect(summary.skipped).toEqual([
      { module: 'TWITCH_CHAT', reason: 'its Twitch channel belongs to another server' },
    ]);
    expect(summary.applied).toEqual(['POLLS']);
    expect(state.configs.has(GUILD)).toBe(false);
  });

  it('runs the FiveM host check on a host that differs from the saved one', async () => {
    const summary = await importGuildConfig(
      GUILD,
      JSON.stringify({
        version: 1,
        modules: {
          FIVEM: { enabled: true, config: { host: '10.0.0.5', port: 30120 } },
          POLLS: { enabled: true, config: {} },
        },
      }),
    );
    expect(summary.skipped).toHaveLength(1);
    expect(summary.skipped[0]?.module).toBe('FIVEM');
    expect(summary.skipped[0]?.reason).toMatch(/FiveM server address was refused/);
    expect(summary.applied).toEqual(['POLLS']);
    expect(state.fivem.has(GUILD)).toBe(false);
    expect(applyModuleEnabled.mock.calls.map((call) => call[1])).toEqual(['POLLS']);
  });

  it('imports a FiveM config whose host is the one already saved', async () => {
    state.fivem.set(GUILD, { host: 'legacy-name' });
    const summary = await importGuildConfig(
      GUILD,
      JSON.stringify({
        version: 1,
        modules: { FIVEM: { enabled: true, config: { host: 'legacy-name', port: 30120 } } },
      }),
    );
    expect(summary.skipped).toEqual([]);
    expect(summary.applied).toEqual(['FIVEM']);
  });

  it('doesn’t rewrite Twitch that is already off', async () => {
    const since = lapsed();
    state.configs.set(GUILD, { config: { channel: 'froggo' }, enabled: false, updatedAt: since });
    const summary = await importGuildConfig(
      GUILD,
      JSON.stringify({ version: 1, modules: { TWITCH_CHAT: { enabled: false } } }),
    );
    expect(summary.applied).toEqual(['TWITCH_CHAT']);
    expect(applyModuleEnabled).not.toHaveBeenCalled();
    expect(state.configs.get(GUILD)?.updatedAt).toBe(since);
  });
});

describe('saveFivemConfig', () => {
  const base = { host: '', port: 30120 } as never;

  it('refuses an internal or malformed host', async () => {
    for (const host of ['tts:5000/voices#', 'redis', '127.0.0.1', '169.254.169.254']) {
      const result = await configActions.saveFivemConfig(GUILD, {
        ...(base as object),
        host,
      } as never);
      expect(result.ok, host).toBe(false);
    }
    expect(applyModuleConfig).not.toHaveBeenCalled();
  });

  it('saves a public address, and keeps an already-saved host editable', async () => {
    const ok = await configActions.saveFivemConfig(GUILD, {
      ...(base as object),
      host: '203.0.114.10',
    } as never);
    expect(ok.ok).toBe(true);
    // A host saved before the check existed is not re-checked on other edits.
    state.fivem.set(OTHER, { host: 'legacy-name' });
    const other = await configActions.saveFivemConfig(OTHER, {
      ...(base as object),
      host: 'legacy-name',
    } as never);
    expect(other.ok).toBe(true);
  });
});

describe('/api/twitch/callback (broadcaster)', () => {
  const STATE = 'a'.repeat(48);
  const fetchMock = vi.fn(async (url: string) => {
    if (url.startsWith('https://id.twitch.tv/oauth2/token')) {
      return new Response(
        JSON.stringify({
          access_token: 'at',
          refresh_token: 'rt',
          expires_in: 3600,
          scope: (await import('@refx/shared')).TWITCH_BROADCASTER_SCOPES,
        }),
      );
    }
    return new Response(
      JSON.stringify({ data: [{ id: '42', login: 'Froggo', display_name: 'Froggo' }] }),
    );
  });

  beforeEach(() => {
    process.env.TWITCH_CLIENT_ID = 'client';
    process.env.TWITCH_CLIENT_SECRET = 'secret';
    process.env.AUTH_URL = 'https://dash.example';
    vi.stubGlobal('fetch', fetchMock);
    cookieValue = `${STATE}.${GUILD}.broadcaster`;
  });

  const run = async () =>
    (
      await callback.GET(
        new Request(`https://dash.example/api/twitch/callback?state=${STATE}&code=x`),
      )
    ).headers.get('location');

  it('binds the broadcaster account to the server that connected it', async () => {
    state.configs.set(GUILD, { config: { channel: 'froggo' }, enabled: true });
    expect(await run()).toBe(
      `https://dash.example/servers/${GUILD}/twitch?twitch=broadcaster-connected`,
    );
    expect(state.accounts).toEqual([{ id: 'broadcaster:42', login: 'Froggo', guildId: GUILD }]);
    expect(state.locks).toEqual(['twitch-channel:froggo']);
  });

  it('binds an older unbound account on reconnect from the server that uses it', async () => {
    state.configs.set(GUILD, { config: { channel: 'froggo' }, enabled: true });
    state.accounts.push({ id: 'broadcaster:42', login: 'froggo', guildId: null });
    expect(await run()).toContain('twitch=broadcaster-connected');
    expect(state.accounts[0]?.guildId).toBe(GUILD);
  });

  it('refuses while the channel belongs to another server', async () => {
    state.configs.set(OTHER, { config: { channel: 'froggo' }, enabled: true });
    state.configs.set(GUILD, { config: { channel: 'froggo' }, enabled: true });
    state.accounts.push({ id: 'broadcaster:42', login: 'froggo', guildId: OTHER });
    expect(await run()).toBe(
      `https://dash.example/servers/${GUILD}/twitch?twitch=broadcaster-taken`,
    );
    expect(state.accounts[0]?.guildId).toBe(OTHER);
  });
});
