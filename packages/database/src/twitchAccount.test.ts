import type { PrismaClient } from '@prisma/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  TWITCH_CLAIM_IDLE_MS,
  bindUnboundTwitchBroadcaster,
  decryptTwitchToken,
  encryptTwitchToken,
  guildBroadcasterAccount,
  refreshTwitchAccount,
  saveTwitchAccount,
  twitchSettingsHoldClaim,
  twitchBroadcasterBelongsTo,
  twitchChannelClaimants,
  twitchChannelLogin,
  twitchChannelOwner,
  twitchChannelTaken,
  withTwitchChannelLock,
} from './twitchAccount';

interface ConfigRow {
  guildId: string;
  config: unknown;
  enabled?: boolean;
  createdAt?: Date;
  updatedAt?: Date;
}
interface AccountRow {
  id: string;
  login: string;
  guildId: string | null;
}

/**
 * Just enough of Prisma for the claim helpers. The guild filter (bot in the
 * server) is checked by asserting the query, not by modelling guild rows.
 * `namedAt` stands in for the audit log: when each server began naming its
 * current channel (missing: no audit rows, so its settings' createdAt counts).
 */
function fakeDb(configs: ConfigRow[], accounts: AccountRow[], namedAt: Record<string, Date> = {}) {
  const configFindMany = vi.fn(async () =>
    configs.map((row) => ({
      guildId: row.guildId,
      config: row.config,
      enabled: row.enabled ?? true,
      createdAt: row.createdAt ?? new Date(0),
      updatedAt: row.updatedAt ?? new Date(),
    })),
  );
  const accountFindMany = vi.fn(async (args: { where: { login: { equals: string } } }) =>
    accounts
      .filter((row) => row.login.toLowerCase() === args.where.login.equals.toLowerCase())
      .map((row) => ({ ...row, twitchUserId: row.id.split(':')[1] ?? '', scopes: [] })),
  );
  const updateMany = vi.fn(
    async (args: { where: { id: string; guildId: null }; data: { guildId: string } }) => {
      const row = accounts.find((a) => a.id === args.where.id && a.guildId === null);
      if (row) row.guildId = args.data.guildId;
      return { count: row ? 1 : 0 };
    },
  );
  const upsert = vi.fn(async () => undefined);
  const locks: string[] = [];
  const executeRaw = vi.fn(async (_sql: TemplateStringsArray, key: string) => {
    locks.push(key);
    return 1;
  });
  // The audit query gets the guild id as its first value.
  const queryRaw = vi.fn(async (_sql: TemplateStringsArray, guildId: string) => [
    { since: namedAt[guildId] ?? null },
  ]);
  const db = {
    guildModuleConfig: { findMany: configFindMany },
    twitchAccount: { findMany: accountFindMany, upsert, updateMany },
    $queryRaw: queryRaw,
    $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({ $executeRaw: executeRaw }),
    ),
  } as unknown as PrismaClient;
  return { db, configFindMany, upsert, updateMany, locks, accounts };
}

describe('twitchChannelLogin', () => {
  it('reads a channel the way the settings store it', () => {
    expect(twitchChannelLogin(' TheSleepyFroggo ')).toBe('thesleepyfroggo');
    expect(twitchChannelLogin('https://www.twitch.tv/Froggo/videos')).toBe('froggo');
    expect(twitchChannelLogin('@froggo')).toBe('froggo');
    expect(twitchChannelLogin('')).toBeNull();
    expect(twitchChannelLogin(null)).toBeNull();
    expect(twitchChannelLogin('no spaces allowed')).toBeNull();
  });
});

describe('twitchChannelClaimants', () => {
  it('lists other servers the bot is in that name the channel', async () => {
    const { db, configFindMany } = fakeDb(
      [
        { guildId: 'a', config: { channel: 'froggo' } },
        { guildId: 'b', config: { channel: 'FROGGO' } },
        { guildId: 'c', config: { channel: 'someoneelse' } },
        { guildId: 'd', config: null },
      ],
      [],
    );
    expect(await twitchChannelClaimants(db, 'froggo', 'a')).toEqual(['b']);
    // Settings saved for a server without the bot never reserve a channel.
    expect(configFindMany.mock.calls[0]).toMatchObject([
      { where: { module: 'TWITCH_CHAT', guild: { leftAt: null, name: { not: null } } } },
    ]);
  });

  it('lets a claim lapse once Twitch has sat switched off for 30 days', async () => {
    const now = Date.now();
    const { db } = fakeDb(
      [
        {
          guildId: 'idle',
          config: { channel: 'froggo' },
          enabled: false,
          updatedAt: new Date(now - TWITCH_CLAIM_IDLE_MS - 1),
        },
        {
          guildId: 'paused',
          config: { channel: 'froggo' },
          enabled: false,
          updatedAt: new Date(now - 60_000),
        },
      ],
      [],
    );
    expect(await twitchChannelClaimants(db, 'froggo', undefined, now)).toEqual(['paused']);
  });
});

describe('twitchChannelOwner', () => {
  it('gives a contested channel to the server that named it first, whatever the order', async () => {
    const { db } = fakeDb(
      [
        { guildId: 'a_later', config: { channel: 'froggo' }, createdAt: new Date(1) },
        { guildId: 'z_first', config: { channel: 'froggo' }, createdAt: new Date(5) },
      ],
      [],
      // Settings created earlier don't win: naming the channel does.
      { a_later: new Date(2_000), z_first: new Date(1_000) },
    );
    expect(await twitchChannelOwner(db, 'froggo')).toEqual({ guildId: 'z_first', via: 'first' });
  });

  it('falls back to when the settings were created, then the server id', async () => {
    const { db } = fakeDb(
      [
        { guildId: 'b', config: { channel: 'froggo' }, createdAt: new Date(1) },
        { guildId: 'a', config: { channel: 'froggo' }, createdAt: new Date(1) },
        { guildId: 'c', config: { channel: 'froggo' }, createdAt: new Date(0) },
      ],
      [],
    );
    expect((await twitchChannelOwner(db, 'froggo'))?.guildId).toBe('c');
  });

  it('prefers the server the broadcaster connected from over an earlier text claim', async () => {
    const { db } = fakeDb(
      [
        { guildId: 'squatter', config: { channel: 'froggo' } },
        { guildId: 'owner', config: { channel: 'froggo' } },
      ],
      [{ id: 'broadcaster:1', login: 'Froggo', guildId: 'owner' }],
      { squatter: new Date(1), owner: new Date(2) },
    );
    expect(await twitchChannelOwner(db, 'froggo')).toEqual({ guildId: 'owner', via: 'binding' });
  });

  it('ignores a binding to a server the bot has left or whose Twitch has lapsed', async () => {
    const { db } = fakeDb(
      [
        {
          guildId: 'lapsed',
          config: { channel: 'froggo' },
          enabled: false,
          updatedAt: new Date(Date.now() - TWITCH_CLAIM_IDLE_MS - 1),
        },
        { guildId: 'newhome', config: { channel: 'froggo' } },
      ],
      [
        { id: 'broadcaster:1', login: 'froggo', guildId: 'lapsed' },
        // 'gone' has no row: the bot left it.
        { id: 'broadcaster:2', login: 'froggo', guildId: 'gone' },
      ],
    );
    expect(await twitchChannelOwner(db, 'froggo')).toEqual({ guildId: 'newhome', via: 'first' });
  });
});

describe('twitchChannelTaken', () => {
  it('refuses a channel another server already names', async () => {
    const { db } = fakeDb([{ guildId: 'victim', config: { channel: 'froggo' } }], []);
    expect(await twitchChannelTaken(db, 'attacker', 'froggo')).toBe('claimed');
    expect(await twitchChannelTaken(db, 'victim', 'froggo')).toBeNull();
    expect(await twitchChannelTaken(db, 'attacker', 'free_channel')).toBeNull();
  });

  it('refuses a channel whose broadcaster connected from another server', async () => {
    const { db } = fakeDb(
      // The bound server holds it even after switching to another channel.
      [{ guildId: 'victim', config: { channel: 'otherchannel' } }],
      [{ id: 'broadcaster:1', login: 'froggo', guildId: 'victim' }],
    );
    expect(await twitchChannelTaken(db, 'attacker', 'froggo')).toBe('bound-elsewhere');
    expect(await twitchChannelTaken(db, 'victim', 'froggo')).toBeNull();
  });

  it('lets the server the broadcaster connected from keep it over a text claim', async () => {
    const { db } = fakeDb(
      [{ guildId: 'squatter', config: { channel: 'froggo' } }],
      [{ id: 'broadcaster:1', login: 'froggo', guildId: 'owner' }],
    );
    expect(await twitchChannelTaken(db, 'owner', 'froggo')).toBeNull();
  });

  it('lets the first of two servers already naming a channel keep it, and refuses the other', async () => {
    const { db } = fakeDb(
      [
        { guildId: 'first', config: { channel: 'froggo' } },
        { guildId: 'second', config: { channel: 'froggo' } },
      ],
      [],
      { first: new Date(1), second: new Date(2) },
    );
    expect(await twitchChannelTaken(db, 'first', 'froggo')).toBeNull();
    expect(await twitchChannelTaken(db, 'second', 'froggo')).toBe('claimed');
  });

  it('frees a channel once the server holding it lets its claim lapse', async () => {
    const { db } = fakeDb(
      [
        {
          guildId: 'old',
          config: { channel: 'froggo' },
          enabled: false,
          updatedAt: new Date(Date.now() - TWITCH_CLAIM_IDLE_MS - 1),
        },
      ],
      [{ id: 'broadcaster:1', login: 'froggo', guildId: 'old' }],
    );
    expect(await twitchChannelTaken(db, 'new', 'froggo')).toBeNull();
  });
});

describe('withTwitchChannelLock', () => {
  it('runs the check and write while holding the channel’s lock', async () => {
    const { db, locks } = fakeDb([], []);
    expect(await withTwitchChannelLock(db, 'Froggo', async () => 'done')).toBe('done');
    expect(locks).toEqual(['twitch-channel:froggo']);
  });
});

describe('twitchBroadcasterBelongsTo / guildBroadcasterAccount', () => {
  it('only lets the bound server use a bound account', async () => {
    const { db } = fakeDb([], []);
    const account = { guildId: 'victim', login: 'froggo' };
    expect(await twitchBroadcasterBelongsTo(db, account, 'victim', 'froggo')).toBe(true);
    expect(await twitchBroadcasterBelongsTo(db, account, 'attacker', 'froggo')).toBe(false);
  });

  it('lets an older unbound account work for the only server naming the channel', async () => {
    const { db } = fakeDb([{ guildId: 'hopps', config: { channel: 'froggo' } }], []);
    const legacy = { guildId: null, login: 'froggo' };
    expect(await twitchBroadcasterBelongsTo(db, legacy, 'hopps', 'froggo')).toBe(true);
    // Another server naming the same channel never gets it, and nor does
    // the original one while the claim is disputed.
    const { db: both } = fakeDb(
      [
        { guildId: 'hopps', config: { channel: 'froggo' } },
        { guildId: 'attacker', config: { channel: 'froggo' } },
      ],
      [],
    );
    expect(await twitchBroadcasterBelongsTo(both, legacy, 'attacker', 'froggo')).toBe(false);
    expect(await twitchBroadcasterBelongsTo(both, legacy, 'hopps', 'froggo')).toBe(false);
    expect(await twitchBroadcasterBelongsTo(db, legacy, 'hopps', 'other')).toBe(false);
  });

  it('finds the account a server may show or disconnect', async () => {
    const { db } = fakeDb(
      [{ guildId: 'victim', config: { channel: 'froggo' } }],
      [{ id: 'broadcaster:1', login: 'Froggo', guildId: 'victim' }],
    );
    expect((await guildBroadcasterAccount(db, 'victim', 'froggo'))?.id).toBe('broadcaster:1');
    expect(await guildBroadcasterAccount(db, 'attacker', 'froggo')).toBeNull();
    expect(await guildBroadcasterAccount(db, 'victim', null)).toBeNull();
  });
});

describe('bindUnboundTwitchBroadcaster', () => {
  it('binds an older account to the only server using its channel', async () => {
    const { db, accounts, locks } = fakeDb(
      [
        { guildId: 'hopps', config: { channel: 'thesleepyfroggo' } },
        { guildId: 'other', config: { channel: 'someone' } },
      ],
      [{ id: 'broadcaster:1', login: 'TheSleepyFroggo', guildId: null }],
    );
    const account = { id: 'broadcaster:1', login: 'TheSleepyFroggo' };
    expect(await bindUnboundTwitchBroadcaster(db, account, 'hopps')).toBe(true);
    expect(accounts[0]?.guildId).toBe('hopps');
    expect(locks).toEqual(['twitch-channel:thesleepyfroggo']);
    // Already bound: nothing more to do.
    expect(await bindUnboundTwitchBroadcaster(db, account, 'hopps')).toBe(false);
  });

  it('never binds while another server also names the channel', async () => {
    const { db, accounts } = fakeDb(
      [
        { guildId: 'hopps', config: { channel: 'froggo' } },
        { guildId: 'attacker', config: { channel: 'froggo' } },
      ],
      [{ id: 'broadcaster:1', login: 'froggo', guildId: null }],
    );
    const account = { id: 'broadcaster:1', login: 'froggo' };
    expect(await bindUnboundTwitchBroadcaster(db, account, 'hopps')).toBe(false);
    expect(await bindUnboundTwitchBroadcaster(db, account, 'attacker')).toBe(false);
    expect(accounts[0]?.guildId).toBeNull();
    expect(await bindUnboundTwitchBroadcaster(db, { id: 'bot', login: 'froggo' }, 'hopps')).toBe(
      false,
    );
  });
});

describe('saveTwitchAccount', () => {
  const account = {
    id: 'broadcaster:1',
    twitchUserId: '1',
    login: 'froggo',
    displayName: 'Froggo',
    accessToken: 'a',
    refreshToken: 'r',
    scopes: [],
    expiresAt: new Date(0),
    connectedBy: 'u1',
  };

  it('binds the account when told which server connected it, and keeps it otherwise', async () => {
    process.env.TWITCH_CLIENT_SECRET ??= 'test-secret';
    const { db, upsert } = fakeDb([], []);
    await saveTwitchAccount(db, { ...account, guildId: 'g1' });
    await saveTwitchAccount(db, account);
    const calls = upsert.mock.calls as unknown as { update: Record<string, unknown> }[][];
    expect(calls[0]?.[0]?.update.guildId).toBe('g1');
    expect(calls[1]?.[0]?.update).not.toHaveProperty('guildId');
  });
});

describe('twitchSettingsHoldClaim', () => {
  it('holds while Twitch is on, or for 30 days after it was switched off', () => {
    const now = Date.now();
    const old = new Date(now - TWITCH_CLAIM_IDLE_MS - 1);
    expect(twitchSettingsHoldClaim({ enabled: true, updatedAt: old }, now)).toBe(true);
    expect(twitchSettingsHoldClaim({ enabled: false, updatedAt: new Date(now) }, now)).toBe(true);
    expect(twitchSettingsHoldClaim({ enabled: false, updatedAt: old }, now)).toBe(false);
  });
});

describe('refreshTwitchAccount', () => {
  process.env.TWITCH_CLIENT_SECRET ??= 'test-secret';
  process.env.TWITCH_CLIENT_ID ??= 'test-client';

  interface StoredRow {
    id: string;
    twitchUserId: string;
    login: string;
    displayName: string;
    accessToken: string;
    refreshToken: string;
    scopes: string[];
    expiresAt: Date;
    connectedBy: string;
    guildId: string | null;
    updatedAt: Date;
  }

  /** One stored account; `during` runs while Twitch is answering the refresh. */
  function setup(during: (rows: Map<string, StoredRow>) => void = () => undefined) {
    const rows = new Map<string, StoredRow>();
    rows.set('broadcaster:1', {
      id: 'broadcaster:1',
      twitchUserId: '1',
      login: 'froggo',
      displayName: 'Froggo',
      accessToken: encryptTwitchToken('old-access'),
      refreshToken: encryptTwitchToken('old-refresh'),
      scopes: ['a'],
      expiresAt: new Date(0),
      connectedBy: 'u1',
      guildId: null,
      updatedAt: new Date(0),
    });
    const upsert = vi.fn();
    const updateMany = vi.fn(
      async (args: { where: { id: string; refreshToken: string }; data: Partial<StoredRow> }) => {
        const row = rows.get(args.where.id);
        if (!row || row.refreshToken !== args.where.refreshToken) return { count: 0 };
        rows.set(row.id, { ...row, ...args.data });
        return { count: 1 };
      },
    );
    const db = {
      twitchAccount: {
        findUnique: vi.fn(async (args: { where: { id: string } }) => {
          const row = rows.get(args.where.id);
          return row ? { ...row } : null;
        }),
        updateMany,
        upsert,
      },
    } as unknown as PrismaClient;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        during(rows);
        return new Response(
          JSON.stringify({
            access_token: 'new-access',
            refresh_token: 'new-refresh',
            expires_in: 60,
          }),
        );
      }),
    );
    return { db, rows, upsert, updateMany };
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('stores only the new tokens, keeping a binding made while Twitch answered', async () => {
    const { db, rows, upsert } = setup((stored) => {
      const row = stored.get('broadcaster:1');
      if (row) row.guildId = 'hopps'; // the bot bound it meanwhile
    });
    const refreshed = await refreshTwitchAccount(db, 'broadcaster:1');
    expect(refreshed?.accessToken).toBe('new-access');
    expect(refreshed?.guildId).toBe('hopps');
    const row = rows.get('broadcaster:1');
    expect(row?.guildId).toBe('hopps');
    expect(decryptTwitchToken(row?.refreshToken ?? '')).toBe('new-refresh');
    expect(row?.scopes).toEqual(['a']);
    expect(upsert).not.toHaveBeenCalled();
  });

  it('never brings back an account disconnected while Twitch answered', async () => {
    const { db, rows, upsert } = setup((stored) => stored.delete('broadcaster:1'));
    expect(await refreshTwitchAccount(db, 'broadcaster:1')).toBeNull();
    expect(rows.has('broadcaster:1')).toBe(false);
    expect(upsert).not.toHaveBeenCalled();
  });

  it('keeps a reconnect’s newer grant and returns it', async () => {
    const { db, rows } = setup((stored) => {
      const row = stored.get('broadcaster:1');
      if (row) {
        row.accessToken = encryptTwitchToken('reconnect-access');
        row.refreshToken = encryptTwitchToken('reconnect-refresh');
        row.guildId = 'newhome';
      }
    });
    const refreshed = await refreshTwitchAccount(db, 'broadcaster:1');
    expect(refreshed?.accessToken).toBe('reconnect-access');
    expect(refreshed?.guildId).toBe('newhome');
    expect(decryptTwitchToken(rows.get('broadcaster:1')?.refreshToken ?? '')).toBe(
      'reconnect-refresh',
    );
  });
});
