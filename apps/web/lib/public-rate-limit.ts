import { createHash } from 'node:crypto';
import { cache } from 'react';
import { headers } from 'next/headers';
import { getRedis } from './redis';

/**
 * A light per-visitor limit for the public pages anyone can open without
 * signing in (leaderboards, command and emote lists). Each view costs database
 * reads (and, for the Twitch board, Twitch API calls for avatars), so a script
 * hammering one shouldn't be able to make every request do that work.
 *
 * Generous (far above anyone browsing), keyed by the visitor's IP as
 * Cloudflare reports it, and fails OPEN: if Redis can't answer quickly the
 * page is served as normal.
 */

/** Page views per visitor per minute, per kind of page. */
export const PUBLIC_PAGE_VIEWS_PER_MINUTE = 120;
const WINDOW_SECONDS = 60;
const REDIS_TIMEOUT_MS = 500;

interface HeaderLike {
  get(name: string): string | null;
}

/**
 * The visitor's IP. Cloudflare sets CF-Connecting-IP itself (a client can't
 * forge it through the tunnel); the others are for running without it.
 */
export function clientIp(source: HeaderLike): string | null {
  const ip =
    source.get('cf-connecting-ip')?.trim() ||
    source.get('x-real-ip')?.trim() ||
    source.get('x-forwarded-for')?.split(',')[0]?.trim();
  return ip ? ip.slice(0, 64) : null;
}

/** The Redis key a visitor's views count under this minute (the IP is hashed). */
export function publicViewKey(scope: string, ip: string, now = Date.now()): string {
  const visitor = createHash('sha256').update(ip).digest('base64url').slice(0, 16);
  const bucket = Math.floor(now / (WINDOW_SECONDS * 1000));
  return `ratelimit:public:${scope}:${visitor}:${bucket}`;
}

interface CounterStore {
  incr(key: string): Promise<number>;
  expire(key: string, seconds: number): Promise<number>;
}

/** Counts one view; false when this visitor is over the limit. Never throws. */
export async function countPublicView(
  store: CounterStore,
  scope: string,
  ip: string | null,
  limit = PUBLIC_PAGE_VIEWS_PER_MINUTE,
  now = Date.now(),
): Promise<boolean> {
  if (!ip) return true;
  const key = publicViewKey(scope, ip, now);
  const counting = (async () => {
    const count = await store.incr(key);
    if (count === 1) await store.expire(key, WINDOW_SECONDS + 5);
    return count <= limit;
  })();
  return new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => resolve(true), REDIS_TIMEOUT_MS);
    counting.then(
      (allowed) => {
        clearTimeout(timer);
        resolve(allowed);
      },
      () => {
        clearTimeout(timer);
        resolve(true);
      },
    );
  });
}

/**
 * Whether this request may render the public page `scope`. Cached per request,
 * so a page and its generateMetadata count as one view.
 */
export const publicPageAllowed = cache(async (scope: string): Promise<boolean> => {
  const ip = clientIp(await headers());
  return countPublicView(getRedis(), scope, ip);
});
