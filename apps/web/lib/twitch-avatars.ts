/**
 * Twitch profile pictures for the public leaderboard, looked up server-side
 * with an app access token and cached in memory. Avatars change rarely, so a
 * hit is kept for hours; a user Twitch didn't return (banned, renamed away,
 * deleted) is remembered for a shorter while so it isn't re-asked every load.
 *
 * Server only: this reads TWITCH_CLIENT_SECRET. Never import it from a client
 * component.
 *
 * Every failure (no credentials, Twitch down, rate limited, timeout) degrades
 * to "no avatar" (the page shows initials) and never throws, and stale cache
 * entries keep being served while Twitch can't be reached. After a failure
 * Twitch is left alone for a while, and a caller never waits longer than its
 * budget: a lookup still running then finishes in the background and fills
 * the cache for the next page view.
 */

/** How long a found avatar is reused before asking Twitch again. */
export const AVATAR_TTL_MS = 6 * 60 * 60 * 1000;
/** How long a user Twitch didn't return is left alone. */
export const MISSING_TTL_MS = 30 * 60 * 1000;
/** Upper bound on cached users; the oldest entries are dropped past it. */
const MAX_ENTRIES = 5_000;
/** Get Users accepts at most 100 ids per request. */
const BATCH_SIZE = 100;
/** Per-request budget, so a slow Twitch can't hold up the page for long. */
const REQUEST_TIMEOUT_MS = 3_000;
/** Pause after a 429 when Twitch sends no Ratelimit-Reset header. */
const DEFAULT_COOLDOWN_MS = 60_000;
/** Pause after a timeout, network error or 5xx. */
export const FAILURE_COOLDOWN_MS = 30_000;
/** Pause after the token endpoint refuses our credentials (400/401/403). */
export const BAD_CREDENTIALS_COOLDOWN_MS = 5 * 60_000;
/** Default time a caller waits for Twitch before rendering with the cache. */
export const DEFAULT_BUDGET_MS = 1_200;

/** Only Twitch's own CDN is allowed into an <img src> (and the page CSP). */
const TWITCH_CDN = /^https:\/\/static-cdn\.jtvnw\.net\/[\w\-./%]+$/;
const TWITCH_ID = /^\d{1,20}$/;

interface Entry {
  url: string | null;
  expiresAt: number;
}

const cache = new Map<string, Entry>();
const inflight = new Map<string, Promise<void>>();
let appToken: { value: string; expiresAt: number } | null = null;
let pendingToken: Promise<string | null> | null = null;
let cooldownUntil = 0;

function credentials(): { clientId: string; clientSecret: string } | null {
  const clientId = process.env.TWITCH_CLIENT_ID;
  const clientSecret = process.env.TWITCH_CLIENT_SECRET;
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

/** Leave Twitch alone until `until` (never shortens a longer pause). */
function pause(until: number): void {
  cooldownUntil = Math.max(cooldownUntil, until);
}

/**
 * App access token via the client credentials flow, reused until a minute
 * before it expires. Concurrent callers share one request. The secret goes in
 * the POST body, never in a URL that could end up in a log. A refusal pauses
 * all lookups (long for bad credentials), so a broken secret doesn't mean a
 * token request on every page view.
 *
 * https://dev.twitch.tv/docs/authentication/getting-tokens-oauth/#client-credentials-grant-flow
 */
async function getAppToken(now: number): Promise<string | null> {
  if (appToken && appToken.expiresAt > now + 60_000) return appToken.value;
  const creds = credentials();
  if (!creds) return null;
  pendingToken ??= (async () => {
    try {
      const res = await fetch('https://id.twitch.tv/oauth2/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: creds.clientId,
          client_secret: creds.clientSecret,
          grant_type: 'client_credentials',
        }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (!res.ok) {
        const refused = res.status === 400 || res.status === 401 || res.status === 403;
        pause(now + (refused ? BAD_CREDENTIALS_COOLDOWN_MS : FAILURE_COOLDOWN_MS));
        return null;
      }
      const json = (await res.json()) as { access_token?: string; expires_in?: number };
      if (!json.access_token) {
        pause(now + FAILURE_COOLDOWN_MS);
        return null;
      }
      appToken = {
        value: json.access_token,
        expiresAt: now + (json.expires_in ?? 3600) * 1000,
      };
      return appToken.value;
    } catch {
      pause(now + FAILURE_COOLDOWN_MS);
      return null;
    } finally {
      pendingToken = null;
    }
  })();
  return pendingToken;
}

/**
 * One app-token GET to the Helix API (e.g. `/chat/emotes?broadcaster_id=…`),
 * sharing this module's token, retry and pause handling. Null on any failure,
 * never throws.
 */
export async function twitchAppGet<T>(
  path: string,
  params: Record<string, string>,
  now: number = Date.now(),
): Promise<T | null> {
  const clientId = credentials()?.clientId;
  if (!clientId || now < cooldownUntil) return null;
  const url = new URL(`https://api.twitch.tv/helix${path}`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await getAppToken(now);
    if (!token) return null;
    let res: Response;
    try {
      res = await fetch(url, {
        headers: { 'Client-Id': clientId, Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      pause(now + FAILURE_COOLDOWN_MS);
      return null;
    }
    if (res.status === 401 && attempt === 0) {
      appToken = null;
      continue;
    }
    if (res.status === 429) {
      const reset = Number(res.headers.get('Ratelimit-Reset'));
      pause(Number.isFinite(reset) && reset > 0 ? reset * 1000 : now + DEFAULT_COOLDOWN_MS);
      return null;
    }
    if (!res.ok) {
      if (res.status >= 500) pause(now + FAILURE_COOLDOWN_MS);
      return null;
    }
    return (await res.json().catch(() => null)) as T | null;
  }
  return null;
}

/** Twitch's 300x300 avatar URL resized to one of the sizes its CDN serves. */
export function twitchAvatarAtSize(url: string, size: 70 | 150 | 300): string {
  return url.replace(/-(?:\d{2,4})x(?:\d{2,4})(\.\w+)$/, `-${size}x${size}$1`);
}

function remember(id: string, url: string | null, now: number): void {
  // Re-inserting moves the key to the end, so the Map stays oldest-first.
  cache.delete(id);
  cache.set(id, { url, expiresAt: now + (url ? AVATAR_TTL_MS : MISSING_TTL_MS) });
  while (cache.size > MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest === undefined) break;
    cache.delete(oldest);
  }
}

/**
 * One Get Users call for up to 100 ids. Retries once with a fresh token on
 * 401; on 429 pauses all lookups until Twitch's Ratelimit-Reset, and on any
 * other failure for FAILURE_COOLDOWN_MS.
 *
 * https://dev.twitch.tv/docs/api/reference/#get-users
 */
async function fetchBatch(ids: string[], now: number): Promise<void> {
  const clientId = credentials()?.clientId;
  if (!clientId) return;
  const url = new URL('https://api.twitch.tv/helix/users');
  for (const id of ids) url.searchParams.append('id', id);

  for (let attempt = 0; attempt < 2; attempt++) {
    const token = await getAppToken(now);
    if (!token) return;
    let res: Response;
    try {
      res = await fetch(url, {
        headers: { 'Client-Id': clientId, Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch {
      pause(now + FAILURE_COOLDOWN_MS);
      return;
    }
    if (res.status === 401 && attempt === 0) {
      appToken = null;
      continue;
    }
    if (res.status === 429) {
      const reset = Number(res.headers.get('Ratelimit-Reset'));
      pause(Number.isFinite(reset) && reset > 0 ? reset * 1000 : now + DEFAULT_COOLDOWN_MS);
      return;
    }
    if (!res.ok) {
      pause(now + FAILURE_COOLDOWN_MS);
      return;
    }
    const json = (await res.json().catch(() => null)) as {
      data?: { id?: string; profile_image_url?: string }[];
    } | null;
    if (!json?.data) {
      pause(now + FAILURE_COOLDOWN_MS);
      return;
    }
    const found = new Set<string>();
    for (const user of json.data) {
      if (!user.id) continue;
      found.add(user.id);
      const avatar = user.profile_image_url ?? '';
      remember(user.id, TWITCH_CDN.test(avatar) ? avatar : null, now);
    }
    for (const id of ids) if (!found.has(id)) remember(id, null, now);
    return;
  }
}

/**
 * Avatar URLs for the given Twitch user ids (only ids with a picture appear in
 * the map). Fresh entries come from memory; the rest are fetched in batches of
 * 100, in parallel, shared with any lookup already in flight for the same id.
 * Waits at most `budgetMs` for Twitch, then answers from the cache.
 */
export async function getTwitchAvatars(
  userIds: readonly string[],
  now: number = Date.now(),
  budgetMs: number = DEFAULT_BUDGET_MS,
): Promise<Map<string, string>> {
  const ids = [...new Set(userIds)].filter((id) => TWITCH_ID.test(id));
  const stale = ids.filter((id) => {
    const entry = cache.get(id);
    return !entry || entry.expiresAt <= now;
  });

  if (stale.length > 0 && now >= cooldownUntil && credentials()) {
    const waits: Promise<void>[] = [];
    const toFetch: string[] = [];
    for (const id of stale) {
      const pending = inflight.get(id);
      if (pending) waits.push(pending);
      else toFetch.push(id);
    }
    for (let i = 0; i < toFetch.length; i += BATCH_SIZE) {
      const batch = toFetch.slice(i, i + BATCH_SIZE);
      const run = fetchBatch(batch, now).finally(() => {
        for (const id of batch) if (inflight.get(id) === run) inflight.delete(id);
      });
      for (const id of batch) inflight.set(id, run);
      waits.push(run);
    }
    // fetchBatch never rejects; past the budget it keeps filling the cache.
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      Promise.all(waits),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, budgetMs);
      }),
    ]);
    clearTimeout(timer);
  }

  const result = new Map<string, string>();
  for (const id of ids) {
    // Expired entries still count: a stale picture beats initials when Twitch
    // couldn't be asked this time.
    const url = cache.get(id)?.url;
    if (url) result.set(id, url);
  }
  return result;
}

/** Test hook: forget every cached avatar, token and cooldown. */
export function resetTwitchAvatarCache(): void {
  cache.clear();
  inflight.clear();
  appToken = null;
  pendingToken = null;
  cooldownUntil = 0;
}
