import { discordAvatarUrl } from './discord-avatar';

/**
 * The signed-in person's Discord picture, kept current.
 *
 * Sign-in stores the picture's address in the session, and that address dies
 * as soon as they pick a new picture: the dashboard then showed a broken image
 * until they signed out and back in. So it is asked for again every few
 * minutes. It is only decoration: this never throws, never waits long, and
 * keeps the last address Discord gave when Discord doesn't answer. (The
 * session's own copy can't be that: a page can't write its cookie, so that one
 * stays as old as the sign-in.)
 */

/** Redis key of the picture's address and when to ask again, per user. */
export const faceKey = (userId: string): string => `web:face:${userId}`;

const FRESH_MS = 10 * 60_000;
/** After a failed try, how long before asking Discord again. */
const RETRY_MS = 60_000;
/** As long as a sign-in lasts. */
const KEEP_SECONDS = 30 * 24 * 60 * 60;
const DISCORD_TIMEOUT_MS = 3_000;

interface Remembered {
  url: string;
  until: number;
}

type RedisLike = {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, mode: 'EX', seconds: number): Promise<unknown>;
};

async function redis(): Promise<RedisLike | null> {
  try {
    const { getRedis } = await import('./redis');
    return getRedis() as unknown as RedisLike;
  } catch {
    return null;
  }
}

function remembered(kept: string | null): Remembered | null {
  try {
    return kept ? (JSON.parse(kept) as Remembered) : null;
  } catch {
    return null;
  }
}

const keep = (client: RedisLike, userId: string, url: string, forMs: number) =>
  client.set(
    faceKey(userId),
    JSON.stringify({ url, until: Date.now() + forMs } satisfies Remembered),
    'EX',
    KEEP_SECONDS,
  );

/** Sign-in brought a brand new picture: older ones must not come back from the cache. */
export async function rememberFace(userId: string, picture: string): Promise<void> {
  try {
    const client = await redis();
    if (client) await keep(client, userId, picture, FRESH_MS);
  } catch {
    // Only a cache.
  }
}

export async function currentFace(
  accessToken: string,
  userId: string,
  had: string | null | undefined,
): Promise<string | null | undefined> {
  const client = await redis();
  // Without somewhere to remember the answer, every page would ask Discord.
  if (!client) return had;
  try {
    const last = remembered(await client.get(faceKey(userId)));
    if (last && Date.now() < last.until) return last.url;
    let face: string | null = null;
    try {
      const response = await fetch('https://discord.com/api/v10/users/@me', {
        headers: { Authorization: `Bearer ${accessToken}` },
        cache: 'no-store',
        signal: AbortSignal.timeout(DISCORD_TIMEOUT_MS),
      });
      if (response.ok) {
        const me = (await response.json()) as { id?: string; avatar?: string | null };
        if (me.id === userId) face = discordAvatarUrl(userId, me.avatar ?? null);
      }
    } catch {
      // Discord is slow or away: what they had stays.
    }
    const next = face ?? last?.url ?? had;
    if (next) await keep(client, userId, next, face ? FRESH_MS : RETRY_MS);
    return next;
  } catch {
    return had;
  }
}
