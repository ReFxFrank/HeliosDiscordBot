import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Role pricing on the web: who is a mod or VIP, from Twitch with the
 * broadcaster's token, kept for a few minutes. Twitch and Redis are fakes.
 */

vi.mock('@refx/database', () => ({
  TWITCH_BROADCASTER_ID_PREFIX: 'broadcaster:',
  freshTwitchAccount: vi.fn(),
  prisma: {},
}));
vi.mock('./redis', () => ({ getRedis: vi.fn() }));

const {
  NO_ROLES,
  VIEWER_ROLES_PRIVILEGED_TTL_SECONDS,
  VIEWER_ROLES_TTL_SECONDS,
  viewerRewardRoles,
  viewerRewardRolesChecked,
  viewerRolesKey,
} = await import('./viewer-roles');

const GUILD = '1569957462147080303';
const account = (scopes: string[] = ['moderation:read', 'channel:read:vips']) => ({
  id: 'broadcaster:100',
  twitchUserId: '100',
  login: 'thesleepyfroggo',
  displayName: 'thesleepyfroggo',
  accessToken: 'token',
  refreshToken: 'refresh',
  scopes,
  expiresAt: new Date(Date.now() + 3_600_000),
  connectedBy: 'discord-1',
  guildId: GUILD,
  updatedAt: new Date(),
});

function fakes(options: { mods?: string[]; vips?: string[]; status?: number; scopes?: string[] } = {}) {
  const store = new Map<string, string>();
  const redis = {
    get: vi.fn(async (key: string) => store.get(key) ?? null),
    set: vi.fn(async (key: string, value: string) => void store.set(key, value)),
  };
  const fetch = vi.fn(async (url: URL) => {
    if (options.status) return new Response('', { status: options.status });
    const list = url.pathname.endsWith('/moderators') ? (options.mods ?? []) : (options.vips ?? []);
    const user = url.searchParams.get('user_id');
    return Response.json({ data: list.filter((id) => id === user).map((id) => ({ user_id: id })) });
  });
  const deps = {
    redis,
    fetch: fetch as unknown as typeof globalThis.fetch,
    account: vi.fn(async () => account(options.scopes)),
  };
  return { store, redis, fetch, deps };
}

beforeEach(() => vi.stubEnv('TWITCH_CLIENT_ID', 'client'));
afterEach(() => vi.unstubAllEnvs());

describe('viewerRewardRoles', () => {
  it('knows the broadcaster without asking Twitch', async () => {
    const { deps, fetch } = fakes();
    expect(await viewerRewardRoles(GUILD, 'thesleepyfroggo', '100', deps)).toEqual({
      ...NO_ROLES,
      broadcaster: true,
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('asks Twitch for mods and VIPs with the broadcaster token, then keeps the answer', async () => {
    const { deps, fetch, redis } = fakes({ mods: ['7'], vips: ['8'] });
    expect(await viewerRewardRoles(GUILD, 'thesleepyfroggo', '7', deps)).toEqual({ ...NO_ROLES, moderator: true });
    // A moderator isn't asked about VIP too.
    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0] as unknown as [URL, RequestInit];
    expect(url.toString()).toBe('https://api.twitch.tv/helix/moderation/moderators?broadcaster_id=100&user_id=7');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer token');

    expect(await viewerRewardRoles(GUILD, 'thesleepyfroggo', '8', deps)).toEqual({ ...NO_ROLES, vip: true });
    expect(await viewerRewardRoles(GUILD, 'thesleepyfroggo', '9', deps)).toEqual(NO_ROLES);
    expect(redis.set).toHaveBeenCalledWith(viewerRolesKey(GUILD, '100', '9'), 'none', 'EX', VIEWER_ROLES_TTL_SECONDS);
    // A mod or VIP is kept only briefly.
    expect(redis.set).toHaveBeenCalledWith(
      viewerRolesKey(GUILD, '100', '8'),
      'vip',
      'EX',
      VIEWER_ROLES_PRIVILEGED_TTL_SECONDS,
    );

    fetch.mockClear();
    expect(await viewerRewardRoles(GUILD, 'thesleepyfroggo', '8', deps)).toEqual({ ...NO_ROLES, vip: true });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('checks a kept mod or VIP with Twitch again for a redeem, so a removed role ends at once', async () => {
    const { deps, fetch, store } = fakes({ mods: [] });
    // Kept from when they were still a mod.
    store.set(viewerRolesKey(GUILD, '100', '7'), 'mod');
    expect(await viewerRewardRoles(GUILD, 'thesleepyfroggo', '7', deps)).toEqual({ ...NO_ROLES, moderator: true });
    expect(fetch).not.toHaveBeenCalled();
    expect(await viewerRewardRoles(GUILD, 'thesleepyfroggo', '7', { ...deps, fresh: true })).toEqual(NO_ROLES);
    expect(fetch).toHaveBeenCalled();
    expect(store.get(viewerRolesKey(GUILD, '100', '7'))).toBe('none');
  });

  it('keeps answers per broadcaster, so a new channel never reuses the old one’s roles', async () => {
    const { deps, store } = fakes();
    store.set(viewerRolesKey(GUILD, '555', '7'), 'mod');
    expect(await viewerRewardRoles(GUILD, 'thesleepyfroggo', '7', deps)).toEqual(NO_ROLES);
  });

  it('never sends Twitch a request the token has no scope for', async () => {
    const { deps, fetch } = fakes({ scopes: ['bits:read'], mods: ['7'] });
    expect(await viewerRewardRoles(GUILD, 'thesleepyfroggo', '7', deps)).toEqual(NO_ROLES);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('gives no roles, and keeps nothing, when Twitch fails', async () => {
    const { deps, redis } = fakes({ status: 503 });
    expect(await viewerRewardRoles(GUILD, 'thesleepyfroggo', '7', deps)).toEqual(NO_ROLES);
    expect(redis.set).not.toHaveBeenCalled();
  });

  it('gives no roles without a broadcaster token bound to this server', async () => {
    const { deps, fetch } = fakes({ mods: ['7'] });
    deps.account.mockResolvedValueOnce(null as never);
    expect(await viewerRewardRoles(GUILD, 'thesleepyfroggo', '7', deps)).toEqual(NO_ROLES);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('tells “Twitch didn’t answer” apart from “no role” when asked to', async () => {
    const failing = fakes({ status: 503 });
    expect(await viewerRewardRolesChecked(GUILD, 'thesleepyfroggo', '7', failing.deps)).toBeNull();
    expect(failing.redis.set).not.toHaveBeenCalled();
    const throwing = fakes();
    throwing.deps.account.mockRejectedValueOnce(new Error('refresh failed'));
    expect(await viewerRewardRolesChecked(GUILD, 'thesleepyfroggo', '7', throwing.deps)).toBeNull();
    // Real answers stay answers: not a mod, no broadcaster connected, a mod.
    expect(await viewerRewardRolesChecked(GUILD, 'thesleepyfroggo', '9', fakes().deps)).toEqual(NO_ROLES);
    const unbound = fakes({ mods: ['7'] });
    unbound.deps.account.mockResolvedValueOnce(null as never);
    expect(await viewerRewardRolesChecked(GUILD, 'thesleepyfroggo', '7', unbound.deps)).toEqual(NO_ROLES);
    expect(await viewerRewardRolesChecked(GUILD, 'thesleepyfroggo', '7', fakes({ mods: ['7'] }).deps)).toEqual({
      ...NO_ROLES,
      moderator: true,
    });
  });

  it('still answers when Redis hangs', async () => {
    const { deps } = fakes({ vips: ['8'] });
    deps.redis.get.mockImplementation(() => new Promise(() => undefined));
    deps.redis.set.mockImplementation(() => new Promise(() => undefined));
    expect(await viewerRewardRoles(GUILD, 'thesleepyfroggo', '8', deps)).toEqual({ ...NO_ROLES, vip: true });
  });
});
