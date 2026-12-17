import {
  TWITCH_BROADCASTER_ID_PREFIX,
  freshTwitchAccount,
  prisma,
  type TwitchAccountTokens,
} from '@refx/database';
import type { TwitchRewardRoles } from '@refx/shared';
import { getRedis } from './redis';

/**
 * A signed-in viewer's roles in a channel, for role pricing on the viewer
 * site (VIPs pay less, mods and the broadcaster may redeem free). Chat reads
 * them from badges; the web asks Twitch with the broadcaster's own token
 * (only Twitch's broadcaster token may list a channel's mods and VIPs), and
 * keeps the answer in Redis, per server, broadcaster and viewer: "no role"
 * for a few minutes, a mod or VIP only for one. A kept mod or VIP answer is
 * only ever shown (the catalogue's prices): a redeem asks with `fresh`, which
 * checks a mod or VIP with Twitch again before it discounts or frees
 * anything, so someone unmodded can't keep their perks from the cache. (A
 * kept "no role" is fine to reuse: the worst it does is charge the base
 * price for a few minutes.)
 *
 * Server only (reads tokens). Never throws: anything that goes wrong (no
 * broadcaster token, a scope missing, Twitch or Redis down) means no roles,
 * so the viewer pays the base price. Nobody ever gets a discount they
 * shouldn't.
 */

export const NO_ROLES: TwitchRewardRoles = { broadcaster: false, moderator: false, vip: false };

/** How long a "no role" answer from Twitch is reused. */
export const VIEWER_ROLES_TTL_SECONDS = 300;
/** How long a mod or VIP answer is reused for display. */
export const VIEWER_ROLES_PRIVILEGED_TTL_SECONDS = 60;
const TWITCH_TIMEOUT_MS = 1_500;
const REDIS_TIMEOUT_MS = 500;

const MOD_SCOPES = ['moderation:read', 'channel:manage:moderators'];
const VIP_SCOPES = ['channel:read:vips', 'channel:manage:vips'];

export const viewerRolesKey = (guildId: string, broadcasterId: string, userId: string) =>
  `viewer:roles:${guildId}:${broadcasterId}:${userId}`;

interface RedisLike {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, mode: 'EX', seconds: number): Promise<unknown>;
}

export interface ViewerRolesDeps {
  redis?: RedisLike;
  /** The broadcaster account bound to this server (default: the database). */
  account?: (guildId: string, channel: string) => Promise<TwitchAccountTokens | null>;
  fetch?: typeof fetch;
  /**
   * A redeem: never take a kept mod or VIP answer, ask Twitch again (a kept
   * "no role" is still used).
   */
  fresh?: boolean;
}

/** Resolves to `fallback` when `promise` takes longer than `ms` or fails. */
function within<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise<T>((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(fallback);
      },
    );
  });
}

/**
 * The channel's broadcaster account, only when it is bound to this server
 * (the server that connected it): another server naming the same channel
 * never uses its token. Its access token refreshed when near expiry.
 */
async function boundBroadcaster(guildId: string, channel: string): Promise<TwitchAccountTokens | null> {
  const row = await prisma.twitchAccount.findFirst({
    where: {
      id: { startsWith: TWITCH_BROADCASTER_ID_PREFIX },
      guildId,
      login: { equals: channel, mode: 'insensitive' },
    },
    select: { id: true },
  });
  return row ? freshTwitchAccount(prisma, row.id) : null;
}

/** True when Twitch lists the user on that page; null when it didn't answer. */
async function listed(
  get: typeof fetch,
  account: TwitchAccountTokens,
  path: '/moderation/moderators' | '/channels/vips',
  userId: string,
): Promise<boolean | null> {
  const clientId = process.env.TWITCH_CLIENT_ID;
  if (!clientId) return null;
  const url = new URL(`https://api.twitch.tv/helix${path}`);
  url.searchParams.set('broadcaster_id', account.twitchUserId);
  url.searchParams.set('user_id', userId);
  try {
    const res = await get(url, {
      headers: { 'Client-Id': clientId, Authorization: `Bearer ${account.accessToken}` },
      signal: AbortSignal.timeout(TWITCH_TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const json = (await res.json().catch(() => null)) as { data?: { user_id?: string }[] } | null;
    if (!json || !Array.isArray(json.data)) return null;
    return json.data.some((row) => row.user_id === userId);
  } catch {
    return null;
  }
}

/** The viewer's roles in this server's channel (see the top of this file). */
export async function viewerRewardRoles(
  guildId: string,
  channel: string,
  userId: string,
  deps: ViewerRolesDeps = {},
): Promise<TwitchRewardRoles> {
  return (await viewerRewardRolesChecked(guildId, channel, userId, deps)) ?? NO_ROLES;
}

/**
 * The same, but null when Twitch (or the token refresh, or the database)
 * didn't answer, for callers that tell "not a mod" apart from "couldn't
 * check" (the mods' TTS queue page keeps retrying then). Null never lets
 * anyone in and is never kept. No broadcaster connected is a real answer:
 * no roles.
 */
export async function viewerRewardRolesChecked(
  guildId: string,
  channel: string,
  userId: string,
  deps: ViewerRolesDeps = {},
): Promise<TwitchRewardRoles | null> {
  try {
    const account = await (deps.account ?? boundBroadcaster)(guildId, channel);
    if (!account) return NO_ROLES;
    if (account.twitchUserId === userId) return { ...NO_ROLES, broadcaster: true };

    const redis = deps.redis ?? getRedis();
    const key = viewerRolesKey(guildId, account.twitchUserId, userId);
    const cached = await within(redis.get(key), REDIS_TIMEOUT_MS, null);
    if (cached === 'none') return NO_ROLES;
    if (!deps.fresh) {
      if (cached === 'mod') return { ...NO_ROLES, moderator: true };
      if (cached === 'vip') return { ...NO_ROLES, vip: true };
    }

    const get = deps.fetch ?? fetch;
    const canMods = account.scopes.some((scope) => MOD_SCOPES.includes(scope));
    const canVips = account.scopes.some((scope) => VIP_SCOPES.includes(scope));
    const moderator = canMods ? await listed(get, account, '/moderation/moderators', userId) : false;
    // A moderator is never also counted as a VIP (chat's highest badge wins too).
    const vip = moderator ? false : canVips ? await listed(get, account, '/channels/vips', userId) : false;
    // Twitch didn't answer: no roles this time, and nothing kept, so the next
    // redeem asks again.
    if (moderator === null || vip === null) return null;
    const value = moderator ? 'mod' : vip ? 'vip' : 'none';
    const ttl = value === 'none' ? VIEWER_ROLES_TTL_SECONDS : VIEWER_ROLES_PRIVILEGED_TTL_SECONDS;
    await within(redis.set(key, value, 'EX', ttl), REDIS_TIMEOUT_MS, null);
    return { ...NO_ROLES, moderator, vip };
  } catch {
    return null;
  }
}
