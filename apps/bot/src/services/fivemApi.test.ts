import { createServer, request, type Server } from 'node:http';
import { connect, type AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';

// Hoisted above the imports by vitest: keep the job routes and Redis out of it.
vi.mock('../modules/jobRoles', () => ({
  storeJobCatalog: vi.fn(async () => undefined),
  storeJobSync: vi.fn(async () => []),
  syncUsersEverywhere: vi.fn(async () => undefined),
}));
vi.mock('../modules/fivem', () => ({ readSnapshot: vi.fn(async () => null) }));

import {
  AuthThrottle,
  checkWhitelist,
  createFivemApiListener,
  isUnknownMemberError,
  requestPath,
  resolveGuild,
} from './fivemApi';

const KEY = 'k'.repeat(64);
const GUILD_ID = '1005197251225858180';
const USER_ID = '290391933057236992';
const ROLE_ID = '123456789012345678';

interface FakeOptions {
  /** Members already in the cache, with their role ids. */
  cached?: Record<string, string[]>;
  /** What members.fetch does for an uncached id. */
  fetch?: (id: string) => Promise<unknown>;
  whitelistEnabled?: boolean;
  roles?: string[];
  guildPresent?: boolean;
}

function member(id: string, roles: string[]) {
  return { id, displayName: `user-${id}`, roles: { cache: new Set(roles) } };
}

function fakeCtx(opts: FakeOptions = {}) {
  const cached = new Map(
    Object.entries(opts.cached ?? {}).map(([id, roles]) => [id, member(id, roles)]),
  );
  const guild = {
    id: GUILD_ID,
    members: {
      cache: cached,
      fetch: vi.fn(opts.fetch ?? (async (id: string) => Promise.reject({ code: 10007, id }))),
    },
  };
  const guilds = new Map(opts.guildPresent === false ? [] : [[GUILD_ID, guild]]);
  const logger = { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() };
  const ctx = {
    client: { guilds: { cache: guilds } },
    logger,
    config: {
      isEnabled: vi.fn(async () => true),
      getConfig: vi.fn(async () => ({
        whitelistEnabled: opts.whitelistEnabled ?? true,
        whitelistRoleIds: opts.roles ?? [ROLE_ID],
        whitelistDeniedMessage: 'Not whitelisted.',
      })),
    },
  };
  // The API only touches the pieces faked above.
  return { ctx: ctx as never, guild: guild as never, logger };
}

let server: Server | null = null;
afterEach(async () => {
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  server = null;
});

async function start(
  ctx: never,
  opts: { guildId?: string; throttle?: AuthThrottle } = { guildId: GUILD_ID },
): Promise<number> {
  server = createServer(createFivemApiListener(ctx, KEY, { guildId: opts.guildId, ...opts }));
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', () => resolve()));
  return (server.address() as AddressInfo).port;
}

function call(
  port: number,
  path: string,
  init: {
    method?: string;
    key?: string | null;
    headers?: Record<string, string>;
    body?: string;
  } = {},
): Promise<{ status: number; body: Record<string, unknown> }> {
  return new Promise((resolve, reject) => {
    const headers: Record<string, string> = { ...init.headers };
    if (init.key !== null) headers.Authorization = `Bearer ${init.key ?? KEY}`;
    const req = request(
      { host: '127.0.0.1', port, path, method: init.method ?? 'GET', headers },
      (res) => {
        let text = '';
        res.on('data', (chunk) => (text += chunk));
        res.on('end', () =>
          resolve({ status: res.statusCode ?? 0, body: text ? JSON.parse(text) : {} }),
        );
      },
    );
    req.on('error', reject);
    req.end(init.body);
  });
}

/** Send a raw request line the http client would refuse to build. */
function raw(port: number, requestLine: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = connect(port, '127.0.0.1', () => {
      socket.write(`${requestLine}\r\nHost: bot-api.example\r\nConnection: close\r\n\r\n`);
    });
    let text = '';
    socket.on('data', (chunk) => (text += chunk.toString()));
    socket.on('end', () => resolve(text));
    socket.on('error', reject);
  });
}

describe('requestPath', () => {
  it('keeps plain paths and drops the query', () => {
    expect(requestPath('/whitelist/1?x=1')).toBe('/whitelist/1');
    expect(requestPath('/health#frag')).toBe('/health');
  });
  it('never treats a leading // as a host', () => {
    expect(requestPath('//x:99999/')).toBe('//x:99999/');
    expect(requestPath('//x/health')).toBe('//x/health');
  });
  it('refuses anything that is not origin-form', () => {
    expect(requestPath(undefined)).toBeNull();
    expect(requestPath('')).toBeNull();
    expect(requestPath('*')).toBeNull();
    expect(requestPath('http://evil/health')).toBeNull();
    expect(requestPath(`/${'a'.repeat(3000)}`)).toBeNull();
  });
});

describe('FiveM API listener', () => {
  it('answers malformed request targets instead of crashing (//x:99999/)', async () => {
    const { ctx } = fakeCtx();
    const port = await start(ctx);
    for (const line of [
      'GET //x:99999/ HTTP/1.1',
      'GET //[ HTTP/1.1',
      'GET //%zz HTTP/1.1',
      'GET //:0 HTTP/1.1',
    ]) {
      const reply = await raw(port, line);
      expect(reply, line).toMatch(/^HTTP\/1\.1 (401|400)/);
    }
    const health = await call(port, '/health', { key: null });
    expect(health).toEqual({ status: 200, body: { ok: true } });
  });

  it('no longer serves /health through a //host prefix', async () => {
    const { ctx } = fakeCtx();
    const port = await start(ctx);
    expect((await call(port, '//x/health', { key: null })).status).toBe(401);
  });

  it('rejects a wrong key and throttles a client that keeps guessing', async () => {
    const { ctx } = fakeCtx({ cached: { [USER_ID]: [ROLE_ID] } });
    const port = await start(ctx, { guildId: GUILD_ID, throttle: new AuthThrottle({ limit: 3 }) });
    const attacker = { 'CF-Connecting-IP': '203.0.113.9' };
    for (let i = 0; i < 3; i += 1) {
      const guess = { key: `guess-${i}`, headers: attacker };
      expect((await call(port, '/status', guess)).status).toBe(401);
    }
    // Now even the right key from that client is turned away for the window...
    expect((await call(port, `/whitelist/${USER_ID}`, { headers: attacker })).status).toBe(429);
    // ...but the game server, coming from elsewhere, is unaffected.
    const game = await call(port, `/whitelist/${USER_ID}`, {
      headers: { 'CF-Connecting-IP': '15.235.113.87' },
    });
    expect(game).toMatchObject({ status: 200, body: { allowed: true, reason: 'allowed' } });
  });

  it('refuses an oversized job body from its declared length', async () => {
    const { ctx } = fakeCtx();
    const port = await start(ctx);
    const reply = await call(port, '/v1/jobs/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': String(2 * 1024 * 1024) },
    });
    expect(reply).toEqual({ status: 413, body: { error: 'too_large' } });
  });

  it('answers 503, never "allowed", when no city guild is configured', async () => {
    const { ctx } = fakeCtx();
    const port = await start(ctx, { guildId: undefined });
    expect(await call(port, `/whitelist/${USER_ID}`)).toEqual({
      status: 503,
      body: { error: 'guild_not_configured' },
    });
  });

  it('answers 503 when the configured guild is gone', async () => {
    const { ctx } = fakeCtx({ guildPresent: false });
    const port = await start(ctx);
    expect(await call(port, `/whitelist/${USER_ID}`)).toEqual({
      status: 503,
      body: { error: 'guild_unavailable' },
    });
  });

  it('answers 503 when Discord fails, so online players are not dropped', async () => {
    const { ctx } = fakeCtx({ fetch: async () => Promise.reject({ status: 500, code: 0 }) });
    const port = await start(ctx);
    expect(await call(port, `/whitelist/${USER_ID}`)).toEqual({
      status: 503,
      body: { error: 'discord_unavailable' },
    });
  });

  it('answers not_member only when Discord says Unknown Member', async () => {
    const { ctx } = fakeCtx();
    const port = await start(ctx);
    expect(await call(port, `/whitelist/${USER_ID}`)).toMatchObject({
      status: 200,
      body: { allowed: false, reason: 'not_member' },
    });
  });

  it('answers 500 (not a crash) when the config store throws', async () => {
    const { ctx } = fakeCtx();
    (ctx as unknown as { config: { isEnabled: () => Promise<boolean> } }).config.isEnabled =
      async () => {
        throw new Error('redis down');
      };
    const port = await start(ctx);
    expect((await call(port, `/whitelist/${USER_ID}`)).status).toBe(500);
    expect((await call(port, '/health', { key: null })).status).toBe(200);
  });
});

describe('resolveGuild', () => {
  it('only ever uses the configured guild', () => {
    const { ctx } = fakeCtx();
    expect(resolveGuild(ctx, undefined).kind).toBe('not_configured');
    expect(resolveGuild(ctx, ' ').kind).toBe('not_configured');
    expect(resolveGuild(ctx, '999999999999999999').kind).toBe('unavailable');
    expect(resolveGuild(ctx, GUILD_ID).kind).toBe('ok');
  });
});

describe('checkWhitelist', () => {
  it('lets members with a whitelisted role in and refuses the rest', async () => {
    const { ctx, guild } = fakeCtx({ cached: { [USER_ID]: [ROLE_ID], '111111111111111111': [] } });
    await expect(checkWhitelist(ctx, guild, USER_ID)).resolves.toMatchObject({ allowed: true });
    await expect(checkWhitelist(ctx, guild, '111111111111111111')).resolves.toMatchObject({
      allowed: false,
      reason: 'missing_role',
    });
  });

  it('fails closed with no roles picked, and is open when the whitelist is off', async () => {
    const noRoles = fakeCtx({ roles: [] });
    await expect(checkWhitelist(noRoles.ctx, noRoles.guild, USER_ID)).resolves.toMatchObject({
      allowed: false,
      reason: 'not_configured',
    });
    const off = fakeCtx({ whitelistEnabled: false });
    await expect(checkWhitelist(off.ctx, off.guild, USER_ID)).resolves.toMatchObject({
      allowed: true,
      reason: 'whitelist_disabled',
    });
  });
});

describe('isUnknownMemberError', () => {
  it('matches only Discord’s Unknown Member / Unknown User codes', () => {
    expect(isUnknownMemberError({ code: 10007 })).toBe(true);
    expect(isUnknownMemberError({ code: 10013 })).toBe(true);
    expect(isUnknownMemberError({ code: 50001 })).toBe(false);
    expect(isUnknownMemberError(new Error('ECONNRESET'))).toBe(false);
    expect(isUnknownMemberError(null)).toBe(false);
  });
});

describe('AuthThrottle', () => {
  it('blocks after the limit, only for the short block', () => {
    let now = 0;
    const throttle = new AuthThrottle({
      limit: 2,
      windowMs: 10_000,
      blockMs: 1000,
      now: () => now,
    });
    throttle.fail('a');
    expect(throttle.blocked('a')).toBe(false);
    throttle.fail('a');
    expect(throttle.blocked('a')).toBe(true);
    expect(throttle.blocked('b')).toBe(false);
    now = 999;
    expect(throttle.blocked('a')).toBe(true);
    now = 1001;
    expect(throttle.blocked('a')).toBe(false);
  });

  it('counts over a sliding window: old failures drop out', () => {
    let now = 0;
    const throttle = new AuthThrottle({ limit: 3, windowMs: 1000, blockMs: 500, now: () => now });
    throttle.fail('a');
    now = 600;
    throttle.fail('a');
    now = 1200; // the first failure has left the window
    throttle.fail('a');
    expect(throttle.blocked('a')).toBe(false);
    now = 1300;
    throttle.fail('a'); // three inside 600..1300
    expect(throttle.blocked('a')).toBe(true);
  });

  it('re-blocks a client that keeps failing once its block ends', () => {
    let now = 0;
    const throttle = new AuthThrottle({
      limit: 2,
      windowMs: 10_000,
      blockMs: 1000,
      now: () => now,
    });
    throttle.fail('a');
    throttle.fail('a');
    now = 1500;
    expect(throttle.blocked('a')).toBe(false);
    throttle.fail('a');
    expect(throttle.blocked('a')).toBe(true);
  });

  it('a right key clears its own failures straight away', () => {
    let now = 0;
    const throttle = new AuthThrottle({ limit: 2, blockMs: 60_000, now: () => now });
    throttle.fail('game', 'typo');
    throttle.succeed('game', 'typo');
    now = 10;
    throttle.fail('game', 'typo');
    expect(throttle.blocked('game', 'typo')).toBe(false);
  });

  it('a right key doesn’t wipe the failures of another key from the same server', () => {
    let now = 0;
    const throttle = new AuthThrottle({ limit: 3, blockMs: 60_000, now: () => now });
    // refx_whitelist has the new key; refx_jobsync still sends the old one.
    for (let i = 0; i < 3; i += 1) {
      now += 10;
      throttle.fail('game', 'old');
      throttle.succeed('game', 'new');
    }
    expect(throttle.blocked('game', 'old')).toBe(true); // the old key is held back
    expect(throttle.blocked('game', 'new')).toBe(false); // the whitelist isn't
  });

  it('holds back one repeated wrong key without blocking the client’s right key', () => {
    let now = 0;
    const throttle = new AuthThrottle({ limit: 2, blockMs: 1000, now: () => now });
    throttle.fail('game', 'old');
    throttle.fail('game', 'old');
    expect(throttle.blocked('game', 'old')).toBe(true);
    expect(throttle.blocked('game', 'new')).toBe(false);
    now = 1500;
    expect(throttle.blocked('game', 'old')).toBe(false);
    throttle.fail('game', 'old'); // still wrong after the block: blocked again
    expect(throttle.blocked('game', 'old')).toBe(true);
    expect(throttle.blocked('game', 'new')).toBe(false);
  });

  it('blocks every key from a client that tries many different ones', () => {
    let now = 0;
    const throttle = new AuthThrottle({ limit: 3, blockMs: 1000, now: () => now });
    for (const guess of ['a', 'b', 'c']) throttle.fail('attacker', guess);
    expect(throttle.blocked('attacker', 'the-right-one')).toBe(true);
    expect(throttle.blocked('someone-else', 'x')).toBe(false);
    // A new guess after the block renews it.
    now = 1500;
    expect(throttle.blocked('attacker', 'd')).toBe(false);
    throttle.fail('attacker', 'd');
    expect(throttle.blocked('attacker', 'e')).toBe(true);
  });

  it('gives a recently-authenticated client a much higher limit, but not an unlimited one', () => {
    let now = 0;
    const throttle = new AuthThrottle({
      limit: 3,
      trustedLimit: 10,
      trustMs: 60_000,
      blockMs: 1000,
      now: () => now,
    });
    throttle.succeed('game', 'right');
    for (let i = 0; i < 9; i += 1) {
      now += 10;
      throttle.fail('game', `wrong-${i}`);
    }
    expect(throttle.blocked('game', 'right')).toBe(false);
    throttle.fail('game', 'wrong-9');
    expect(throttle.blocked('game', 'right')).toBe(true);
    // A stranger with the same history is blocked at the normal limit.
    for (let i = 0; i < 3; i += 1) throttle.fail('stranger', `wrong-${i}`);
    expect(throttle.blocked('stranger', 'right')).toBe(true);
  });

  it('keeps the different-keys list of one client bounded', () => {
    const throttle = new AuthThrottle({ limit: 2, trustedLimit: 4, now: () => 0 });
    for (let i = 0; i < 1000; i += 1) throttle.fail('attacker', `guess-${i}`);
    expect(throttle.blocked('attacker', 'x')).toBe(true);
    const tracked = (
      throttle as unknown as { failures: Map<string, { keys: Map<string, unknown> }> }
    ).failures.get('attacker')!.keys.size;
    expect(tracked).toBeLessThanOrEqual(4);
  });

  it('trust expires', () => {
    let now = 0;
    const throttle = new AuthThrottle({ limit: 2, trustMs: 1000, blockMs: 1000, now: () => now });
    throttle.succeed('game');
    now = 5000;
    throttle.fail('game');
    throttle.fail('game');
    expect(throttle.blocked('game')).toBe(true);
  });

  it('stays bounded', () => {
    const throttle = new AuthThrottle({ limit: 1, maxTracked: 3, now: () => 0 });
    for (const ip of ['a', 'b', 'c', 'd']) throttle.fail(ip);
    expect(throttle.blocked('a')).toBe(false); // the oldest was forgotten
    expect(throttle.blocked('d')).toBe(true);
  });
});

describe('FiveM API listener throttle', () => {
  it('lets the game server straight back in once its key is fixed after a bad-key burst', async () => {
    const { ctx } = fakeCtx({ cached: { [USER_ID]: [ROLE_ID] } });
    let now = 1_000_000;
    const throttle = new AuthThrottle({ limit: 3, blockMs: 60_000, now: () => now });
    const port = await start(ctx, { guildId: GUILD_ID, throttle });
    const game = { 'CF-Connecting-IP': '15.235.113.87' };
    for (let i = 0; i < 3; i += 1) {
      expect((await call(port, '/status', { key: 'old-key', headers: game })).status).toBe(401);
    }
    // The old key itself is now held back...
    expect((await call(port, '/status', { key: 'old-key', headers: game })).status).toBe(429);
    // ...but the right key from the same server goes straight through.
    now += 1_000;
    expect(await call(port, `/whitelist/${USER_ID}`, { headers: game })).toMatchObject({
      status: 200,
      body: { allowed: true },
    });
  });

  it('keeps throttling one resource’s old key while another uses the right one', async () => {
    const { ctx } = fakeCtx({ cached: { [USER_ID]: [ROLE_ID] } });
    let now = 1_000_000;
    const throttle = new AuthThrottle({ limit: 3, blockMs: 60_000, now: () => now });
    const port = await start(ctx, { guildId: GUILD_ID, throttle });
    const game = { 'CF-Connecting-IP': '15.235.113.87' };
    for (let i = 0; i < 4; i += 1) {
      now += 1_000;
      await call(port, '/v1/jobs/sync', { method: 'POST', key: 'old-key', headers: game });
      // refx_whitelist, already on the new key, keeps working between them.
      expect((await call(port, `/whitelist/${USER_ID}`, { headers: game })).status).toBe(200);
    }
    expect(
      (await call(port, '/v1/jobs/sync', { method: 'POST', key: 'old-key', headers: game })).status,
    ).toBe(429);
  });
});
