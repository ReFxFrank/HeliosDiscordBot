import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const store = new Map<string, string>();
const redis = {
  get: vi.fn(async (key: string) => store.get(key) ?? null),
  set: vi.fn(async (key: string, value: string) => {
    store.set(key, value);
    return 'OK';
  }),
  del: vi.fn(async (...keys: string[]) => keys.filter((key) => store.delete(key)).length),
};
vi.mock('./redis', () => ({ getRedis: () => redis }));

const {
  LAST_GOOD_MAX_AGE_MS,
  guildsCacheKey,
  lastGoodGuildsKey,
  loadManageableGuilds,
  revokedTokenKey,
  tokenFingerprint,
} = await import('./session-guilds');
const { DiscordAuthError, fetchUserGuilds } = await import('./discord');

const USER = '222222222222222222';
const MANAGED = { id: '1569957462147080303', name: 'Ribbit Retreat', icon: null };
const fetchMock = vi.fn();

const guildsReply = () =>
  new Response(JSON.stringify([{ ...MANAGED, owner: false, permissions: String(1 << 5) }]), {
    status: 200,
  });

beforeEach(() => {
  store.clear();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('fetchUserGuilds', () => {
  it('throws DiscordAuthError for a revoked token (401/403), a plain error otherwise', async () => {
    fetchMock.mockResolvedValueOnce(new Response('', { status: 401 }));
    await expect(fetchUserGuilds('t')).rejects.toBeInstanceOf(DiscordAuthError);
    fetchMock.mockResolvedValueOnce(new Response('', { status: 403 }));
    await expect(fetchUserGuilds('t')).rejects.toBeInstanceOf(DiscordAuthError);
    fetchMock.mockResolvedValueOnce(new Response('', { status: 503 }));
    const error = await fetchUserGuilds('t').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(DiscordAuthError);
  });
});

describe('loadManageableGuilds', () => {
  it('returns Discord’s list, caches it and remembers it as the last good list', async () => {
    fetchMock.mockResolvedValue(guildsReply());
    const result = await loadManageableGuilds('token', [], USER);
    expect(result).toEqual({ guilds: [MANAGED], revoked: false, verified: true });
    expect(JSON.parse(store.get(guildsCacheKey(USER)) ?? '[]')).toEqual([MANAGED]);
    expect(JSON.parse(store.get(lastGoodGuildsKey(USER)) ?? '{}').guilds).toEqual([MANAGED]);
  });

  it('drops every guild when Discord says the grant was revoked, ignoring the cookie list', async () => {
    store.set(lastGoodGuildsKey(USER), JSON.stringify({ at: Date.now(), guilds: [MANAGED] }));
    fetchMock.mockResolvedValue(new Response('', { status: 401 }));
    const result = await loadManageableGuilds('token', [MANAGED], USER, Date.now());
    expect(result).toEqual({ guilds: [], revoked: true, verified: true });
    expect(store.has(lastGoodGuildsKey(USER))).toBe(false);
    expect(store.has(guildsCacheKey(USER))).toBe(false);
    expect(store.get(revokedTokenKey(USER))).toBe(tokenFingerprint('token'));
  });

  it('uses a recent last good list through a Discord blip', async () => {
    store.set(
      lastGoodGuildsKey(USER),
      JSON.stringify({ at: Date.now() - 60_000, guilds: [MANAGED] }),
    );
    fetchMock.mockResolvedValue(new Response('', { status: 503 }));
    const result = await loadManageableGuilds('token', [], USER, 0);
    expect(result).toEqual({ guilds: [MANAGED], revoked: false, verified: false });
  });

  it('won’t trust an old sign-in snapshot through a blip', async () => {
    fetchMock.mockRejectedValue(new Error('network down'));
    const old = Date.now() - LAST_GOOD_MAX_AGE_MS - 1;
    const result = await loadManageableGuilds('token', [MANAGED], USER, old);
    expect(result.guilds).toEqual([]);
    expect(result.revoked).toBe(false);
  });

  it('keeps a fresh sign-in snapshot through a blip right after sign-in', async () => {
    fetchMock.mockResolvedValue(new Response('', { status: 429 }));
    const result = await loadManageableGuilds('token', [MANAGED], USER, Date.now() - 5_000);
    expect(result.guilds).toEqual([MANAGED]);
    expect(result.verified).toBe(false);
  });

  it('serves the 60s cache without calling Discord', async () => {
    store.set(guildsCacheKey(USER), JSON.stringify([MANAGED]));
    const result = await loadManageableGuilds('token', [], USER);
    expect(result.guilds).toEqual([MANAGED]);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('treats a Cloudflare 403 (HTML, no Discord error) as a blip, not a revoke', async () => {
    store.set(lastGoodGuildsKey(USER), JSON.stringify({ at: Date.now(), guilds: [MANAGED] }));
    fetchMock.mockResolvedValue(
      new Response('<html><title>Access denied | discord.com used Cloudflare</title></html>', {
        status: 403,
        headers: { 'content-type': 'text/html' },
      }),
    );
    const result = await loadManageableGuilds('token', [], USER);
    expect(result).toEqual({ guilds: [MANAGED], revoked: false, verified: false });
    expect(store.has(revokedTokenKey(USER))).toBe(false);
  });

  it('treats a 403 carrying Discord’s own JSON error as a revoke', async () => {
    fetchMock.mockResolvedValue(
      new Response(JSON.stringify({ message: 'Missing Access', code: 50001 }), { status: 403 }),
    );
    const result = await loadManageableGuilds('token', [MANAGED], USER, Date.now());
    expect(result).toEqual({ guilds: [], revoked: true, verified: true });
  });

  it('remembers a revoke for that token without asking Discord again', async () => {
    fetchMock.mockResolvedValue(new Response('', { status: 401 }));
    await loadManageableGuilds('dead-token', [], USER);
    fetchMock.mockClear();
    const again = await loadManageableGuilds('dead-token', [], USER);
    expect(again.revoked).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('lets a user who signs in again right after revoking see their servers', async () => {
    fetchMock.mockResolvedValueOnce(new Response('', { status: 401 }));
    await loadManageableGuilds('old-token', [], USER);
    fetchMock.mockResolvedValueOnce(guildsReply());
    const result = await loadManageableGuilds('new-token', [], USER);
    expect(result).toEqual({ guilds: [MANAGED], revoked: false, verified: true });
  });

  it('never serves an empty list from the cache (older builds pinned [] after a revoke)', async () => {
    store.set(guildsCacheKey(USER), '[]');
    fetchMock.mockResolvedValue(guildsReply());
    const result = await loadManageableGuilds('token', [], USER);
    expect(result.guilds).toEqual([MANAGED]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
