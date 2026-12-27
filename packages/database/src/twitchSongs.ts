import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
// Circular with ./index, which is fine: `prisma` is only read when a function
// is called, long after both modules have loaded.
import { prisma } from './index';

/**
 * The secret in a server's overlay links (song player, TTS, Bonk, counters)
 * and its public song queue link. A link is "<guildId>-<token>", where the
 * token is an HMAC of the server id, so it never needs storing and only
 * someone with the link can drive the overlay.
 *
 * A streamer can reset a leaked link: that stores a random salt for the
 * server and purpose (the OverlayLink table), which goes into the token, so
 * the old link stops working. A server that never reset a link has no salt
 * and keeps its original link, so OBS sources pasted before resets existed
 * keep working.
 */

/** What a link unlocks: the song player, the public queue, counter, points, TTS, Bonk, reward alert, stream alert or frog box overlays. */
export type TwitchLinkPurpose =
  'player' | 'queue' | 'counters' | 'points' | 'tts' | 'bonk' | 'rewards' | 'alerts' | 'frogs';

/**
 * The links a streamer can reset. The queue link isn't one: it's public on
 * purpose (the bot posts it in chat for !queue) and only shows the queue.
 */
export type OverlayLinkPurpose = Exclude<TwitchLinkPurpose, 'queue'>;
export const OVERLAY_LINK_PURPOSES: readonly OverlayLinkPurpose[] = [
  'player',
  'counters',
  'points',
  'tts',
  'bonk',
  'rewards',
  'alerts',
  'frogs',
];

export function isOverlayLinkPurpose(value: unknown): value is OverlayLinkPurpose {
  return typeof value === 'string' && (OVERLAY_LINK_PURPOSES as readonly string[]).includes(value);
}

type Env = Readonly<Record<string, string | undefined>>;

let warnedLegacyFallback = false;

/**
 * The key original (never reset) links were made with. It fell back to
 * TWITCH_CLIENT_SECRET when AUTH_SECRET was unset, and still does for those
 * links only, so they keep working; a warning asks for a dedicated secret.
 */
export function legacyLinkSecret(env: Env = process.env): string {
  // `??`, exactly as these links were first made, so every one still matches.
  const value = env.AUTH_SECRET ?? env.TWITCH_CLIENT_SECRET;
  if (!value) throw new Error('AUTH_SECRET is not set');
  if (env.AUTH_SECRET === undefined && !warnedLegacyFallback) {
    warnedLegacyFallback = true;
    console.warn(
      '[overlay-links] AUTH_SECRET is not set, so original overlay links are checked with ' +
        'TWITCH_CLIENT_SECRET. Set OVERLAY_LINK_SECRET (or AUTH_SECRET); links reset after that use it.',
    );
  }
  return value;
}

/**
 * The key reset links are made with: OVERLAY_LINK_SECRET, else AUTH_SECRET.
 * Never the Twitch client secret, which is shared with Twitch and has nothing
 * to do with links. Throws (no link) when neither is set.
 */
export function overlayLinkSecret(env: Env = process.env): string {
  const value = env.OVERLAY_LINK_SECRET || env.AUTH_SECRET;
  if (!value) throw new Error('OVERLAY_LINK_SECRET or AUTH_SECRET must be set for overlay links');
  return value;
}

/**
 * A link's token. With no salt it's the original link's token (unchanged, so
 * existing links keep working); with a salt it's a reset link's token.
 */
export function twitchSongToken(
  guildId: string,
  purpose: TwitchLinkPurpose,
  salt: string | null = null,
): string {
  const hmac = salt
    ? createHmac('sha256', overlayLinkSecret()).update(`overlay-link:${purpose}:${guildId}:${salt}`)
    : createHmac('sha256', legacyLinkSecret()).update(`twitch-songs:${purpose}:${guildId}`);
  return hmac.digest('base64url').slice(0, 32);
}

/** Guild id + token as one link segment: "<guildId>-<token>". */
function linkSegment(guildId: string, purpose: TwitchLinkPurpose, salt: string | null): string {
  return `${guildId}-${twitchSongToken(guildId, purpose, salt)}`;
}

/** The guild a segment names and whether its token matches, or null when it isn't a link. */
function checkSegment(
  key: string,
  purpose: TwitchLinkPurpose,
  salt: (guildId: string) => string | null,
): string | null {
  const match = key.match(/^(\d{17,20})-([\w-]{32})$/);
  if (!match?.[1] || !match[2]) return null;
  const expected = Buffer.from(twitchSongToken(match[1], purpose, salt(match[1])));
  const given = Buffer.from(match[2]);
  return expected.length === given.length && timingSafeEqual(expected, given) ? match[1] : null;
}

/**
 * The public song queue link's segment (it can't be reset; see
 * OverlayLinkPurpose). Overlay links come from `overlayLinkKey`.
 */
export function twitchSongKey(guildId: string, purpose: 'queue'): string {
  return linkSegment(guildId, purpose, null);
}

/** The guild a queue link segment unlocks, or null when the token is wrong. */
export function verifyTwitchSongKey(key: string, purpose: 'queue'): string | null {
  return checkSegment(key, purpose, () => null);
}

// ── Reset links (salts in the database) ─────────────────────────────────────

/**
 * Salts are cached briefly: overlays poll their API every second or two. A
 * reset clears this process's entry straight away (the dashboard and the
 * overlay APIs are the same web server), and any other process sees it
 * within the TTL.
 */
const SALT_TTL_MS = 30_000;
const SALT_CACHE_MAX = 2000;
const saltCache = new Map<string, { salt: string | null; until: number }>();

const cacheKey = (guildId: string, purpose: OverlayLinkPurpose) => `${guildId}:${purpose}`;

/** The salt for a server's link, or null for the original link. */
export async function overlayLinkSalt(
  guildId: string,
  purpose: OverlayLinkPurpose,
  now = Date.now(),
): Promise<string | null> {
  const key = cacheKey(guildId, purpose);
  const cached = saltCache.get(key);
  if (cached && cached.until > now) return cached.salt;
  const row = await prisma.overlayLink.findUnique({
    where: { guildId_purpose: { guildId, purpose } },
    select: { salt: true },
  });
  const salt = row?.salt ?? null;
  if (saltCache.size >= SALT_CACHE_MAX) saltCache.clear();
  saltCache.set(key, { salt, until: now + SALT_TTL_MS });
  return salt;
}

/** A server's current overlay link segment, for the dashboard to show. */
export async function overlayLinkKey(
  guildId: string,
  purpose: OverlayLinkPurpose,
): Promise<string> {
  return linkSegment(guildId, purpose, await overlayLinkSalt(guildId, purpose));
}

/**
 * The guild an overlay link segment unlocks, or null when it's wrong or was
 * reset. A badly formed key is turned away before the database is asked.
 */
export async function verifyOverlayLinkKey(
  key: string,
  purpose: OverlayLinkPurpose,
): Promise<string | null> {
  const guildId = /^(\d{17,20})-[\w-]{32}$/.exec(key)?.[1];
  if (!guildId) return null;
  const salt = await overlayLinkSalt(guildId, purpose);
  return checkSegment(key, purpose, () => salt);
}

/**
 * Makes a new link for a server's overlay; the old one stops working. The
 * guild row must exist (it does for any server the bot is in).
 */
export async function resetOverlayLink(
  guildId: string,
  purpose: OverlayLinkPurpose,
): Promise<string> {
  const salt = randomBytes(16).toString('base64url');
  await prisma.overlayLink.upsert({
    where: { guildId_purpose: { guildId, purpose } },
    update: { salt },
    create: { guildId, purpose, salt },
  });
  saltCache.set(cacheKey(guildId, purpose), { salt, until: Date.now() + SALT_TTL_MS });
  return linkSegment(guildId, purpose, salt);
}

/** Test hook: forget cached salts. */
export function clearOverlayLinkCache(): void {
  saltCache.clear();
}
