import { createHash } from 'node:crypto';
import {
  DiscordAuthError,
  canManageGuild,
  type DiscordGuildSummary,
  type ManageableGuild,
} from './discord';

/**
 * Manageable guilds for the session, with a server-side Redis cache (per user,
 * 60s TTL).
 *
 * Why the cache: JWT updates made during an RSC render can't be persisted to
 * the cookie, so the cookie's guild list stays frozen at sign-in time while
 * EVERY request refetched from Discord. Under Discord's rate limit some
 * refetches failed and fell back to that frozen snapshot — servers added after
 * sign-in flickered out of the dashboard and their Configure clicks silently
 * bounced. The Redis copy gives every request the same fresh list with one
 * Discord call per minute, and an in-flight map dedupes the parallel renders of
 * one navigation.
 *
 * Why the careful fallbacks: a user who lost Manage Server and then revoked the
 * app's Discord grant used to keep their sign-in snapshot for up to a week,
 * because every failure (even Discord's 401) fell back to it. Now a 401 (or a
 * 403 that Discord itself sent) is final (no guilds, session flagged), and a
 * genuinely transient failure only falls back to a list that was verified in
 * the last few minutes — so a Discord blip doesn't empty everyone's dashboard,
 * but a stale list can't live forever. A 403 from Cloudflare in front of
 * Discord (an HTML block page, no Discord JSON) is a blip, not a revoke.
 *
 * A revoke is remembered for the cache window against that access token only
 * (a fingerprint of it), so we don't call Discord on every request with a dead
 * token, yet a user who signs in again right away (a new token) isn't shut
 * out by it.
 */

/** Redis key of the 60s per-user cache. */
export const guildsCacheKey = (userId: string): string => `web:guilds:${userId}`;
/** Redis key of the last list Discord actually confirmed, with when. */
export const lastGoodGuildsKey = (userId: string): string => `web:guilds:last:${userId}`;
/** Redis key remembering which access token Discord just refused for this user. */
export const revokedTokenKey = (userId: string): string => `web:guilds:revoked:${userId}`;

const CACHE_SECONDS = 60;
/** How old a verified list may be and still stand in for Discord during a blip. */
export const LAST_GOOD_MAX_AGE_MS = 10 * 60_000;

export interface GuildListResult {
  guilds: ManageableGuild[];
  /** Discord said the access token is no longer valid (grant revoked). */
  revoked: boolean;
  /**
   * The list came from Discord (or the 60s cache of a Discord answer), not from
   * a fallback. Only a verified list may refresh the session's timestamp, or a
   * fallback could keep re-blessing an old list.
   */
  verified: boolean;
}

interface LastGood {
  at: number;
  guilds: ManageableGuild[];
}

type RedisLike = {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, mode: 'EX', seconds: number): Promise<unknown>;
  del(...keys: string[]): Promise<unknown>;
};

async function redis(): Promise<RedisLike | null> {
  try {
    const { getRedis } = await import('./redis');
    return getRedis() as unknown as RedisLike;
  } catch {
    return null;
  }
}

/** Never the token itself in Redis: a short one-way fingerprint of it. */
export function tokenFingerprint(accessToken: string): string {
  return createHash('sha256').update(accessToken).digest('base64url').slice(0, 22);
}

/**
 * True when a 403 body is Discord's own JSON error (`{ code, message }`). A
 * Cloudflare block or challenge page in front of Discord is HTML.
 */
async function isDiscordError(response: Response): Promise<boolean> {
  try {
    const text = (await response.text()).slice(0, 4_096);
    const body = JSON.parse(text) as unknown;
    return typeof body === 'object' && body !== null && ('code' in body || 'message' in body);
  } catch {
    return false;
  }
}

/**
 * The user's guilds, reduced to the manageable ones. Throws DiscordAuthError
 * only when Discord itself refused the token (401, or a 403 with Discord's
 * JSON error); anything else (Cloudflare 403, 429, 5xx, network) is a plain
 * error the caller treats as a blip.
 */
export async function fetchGuildsForSession(accessToken: string): Promise<ManageableGuild[]> {
  const response = await fetch('https://discord.com/api/v10/users/@me/guilds', {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: 'no-store',
    signal: AbortSignal.timeout(10_000),
  });
  if (response.status === 401) throw new DiscordAuthError(401);
  if (response.status === 403) {
    if (await isDiscordError(response)) throw new DiscordAuthError(403);
    throw new Error('Discord guild fetch was blocked (403 without a Discord error)');
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error(`Discord guild fetch failed (${response.status})`);
  }
  const guilds = (await response.json()) as DiscordGuildSummary[];
  return guilds.filter(canManageGuild).map(({ id, name, icon }) => ({ id, name, icon }));
}

/**
 * What to use when Discord couldn't answer: the last verified list if it's
 * recent, else the cookie's list if THAT is recent (a blip right after sign-in),
 * else nothing — the guard then shows the "couldn't verify, try again" banner
 * rather than trusting an old snapshot.
 */
async function transientFallback(
  userId: string | undefined,
  fallback: ManageableGuild[],
  fallbackFetchedAt: number | undefined,
  now: number,
): Promise<ManageableGuild[]> {
  if (userId) {
    const client = await redis();
    try {
      const raw = client ? await client.get(lastGoodGuildsKey(userId)) : null;
      if (raw) {
        const last = JSON.parse(raw) as LastGood;
        if (Array.isArray(last.guilds) && now - last.at <= LAST_GOOD_MAX_AGE_MS) return last.guilds;
      }
    } catch {
      // Redis down or a bad entry — try the cookie's list next.
    }
  }
  if (fallbackFetchedAt !== undefined && now - fallbackFetchedAt <= LAST_GOOD_MAX_AGE_MS) {
    return fallback;
  }
  return [];
}

async function fetchFresh(
  accessToken: string,
  userId: string | undefined,
  fallback: ManageableGuild[],
  fallbackFetchedAt: number | undefined,
): Promise<GuildListResult> {
  try {
    const fresh = await fetchGuildsForSession(accessToken);
    if (userId) {
      const client = await redis();
      const body = JSON.stringify(fresh);
      await client?.set(guildsCacheKey(userId), body, 'EX', CACHE_SECONDS).catch(() => undefined);
      const last: LastGood = { at: Date.now(), guilds: fresh };
      await client
        ?.set(lastGoodGuildsKey(userId), JSON.stringify(last), 'EX', LAST_GOOD_MAX_AGE_MS / 1000)
        .catch(() => undefined);
    }
    return { guilds: fresh, revoked: false, verified: true };
  } catch (error) {
    if (error instanceof DiscordAuthError) {
      if (userId) {
        // Remember the refusal for the cache window against THIS token only
        // (so a dead token doesn't make us call Discord on every request, but a
        // fresh sign-in isn't blocked), and forget every list we had.
        const client = await redis();
        await client
          ?.set(revokedTokenKey(userId), tokenFingerprint(accessToken), 'EX', CACHE_SECONDS)
          .catch(() => undefined);
        await client?.del(guildsCacheKey(userId), lastGoodGuildsKey(userId)).catch(() => undefined);
      }
      return { guilds: [], revoked: true, verified: true };
    }
    return {
      guilds: await transientFallback(userId, fallback, fallbackFetchedAt, Date.now()),
      revoked: false,
      verified: false,
    };
  }
}

const inFlight = new Map<string, Promise<GuildListResult>>();

/**
 * The user's manageable guilds: Redis cache → Discord → careful fallback.
 * `fallback`/`fallbackFetchedAt` are the cookie's list and when it was taken.
 */
export async function loadManageableGuilds(
  accessToken: string,
  fallback: ManageableGuild[],
  userId?: string,
  fallbackFetchedAt?: number,
): Promise<GuildListResult> {
  if (!userId) return fetchFresh(accessToken, undefined, fallback, fallbackFetchedAt);

  const client = await redis();
  try {
    if (client) {
      // This exact token was just refused: answer without asking Discord again.
      const revoked = await client.get(revokedTokenKey(userId));
      if (revoked && revoked === tokenFingerprint(accessToken)) {
        return { guilds: [], revoked: true, verified: true };
      }
      const cached = await client.get(guildsCacheKey(userId));
      const guilds = cached ? (JSON.parse(cached) as unknown) : null;
      // An empty list is never served from the cache: older builds pinned "[]"
      // there after a revoke, which must not outlive a fresh sign-in.
      if (Array.isArray(guilds) && guilds.length > 0) {
        return { guilds: guilds as ManageableGuild[], revoked: false, verified: true };
      }
    }
  } catch {
    // Redis down — fall through to a live fetch.
  }

  const flightKey = `${userId}:${tokenFingerprint(accessToken)}`;
  const existing = inFlight.get(flightKey);
  if (existing) return existing;
  const fetching = fetchFresh(accessToken, userId, fallback, fallbackFetchedAt).finally(() =>
    inFlight.delete(flightKey),
  );
  inFlight.set(flightKey, fetching);
  return fetching;
}
