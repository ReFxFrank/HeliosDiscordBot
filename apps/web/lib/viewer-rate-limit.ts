import { createHash } from 'node:crypto';
import {
  DECK_DEVICE_IP_LIMITS,
  DECK_DEVICE_LIMITS,
  type DeckDeviceEndpoint,
} from '@refx/shared';
import { DECK_PRESS_LIMIT } from './frog-deck';
import { getRedis } from './redis';

/**
 * Rate limits for the viewer rewards site. Fixed windows in Redis, like the
 * dashboard's, but with a choice of how to fail when Redis can't answer:
 *
 * - spending (redeem) fails CLOSED: no answer from Redis means no redeem, so
 *   an outage can't be used to script redeems past the limit;
 * - signing in fails OPEN: it spends nothing, and the per-request work behind
 *   it (one Twitch round trip) is bounded by Twitch's own limits.
 *
 * IPs are hashed before they go into a key (as for the public pages).
 */

export interface LimitWindow {
  limit: number;
  seconds: number;
}

interface CounterStore {
  incr(key: string): Promise<number>;
  expire(key: string, seconds: number): Promise<number>;
}

const REDIS_TIMEOUT_MS = 500;

/** Per viewer and server: a person clicking Redeem never gets near this. */
export const VIEWER_REDEEM_LIMITS: readonly LimitWindow[] = [
  { limit: 6, seconds: 60 },
  { limit: 30, seconds: 3600 },
];
/** Per IP across viewers (many accounts from one script). */
export const VIEWER_REDEEM_IP_LIMITS: readonly LimitWindow[] = [{ limit: 20, seconds: 60 }];
/**
 * Per IP, every call of the redeem action, signed in or not (counted before
 * anything is read, so a script can't make it hit the database for free).
 * Far above what Redeem itself allows (VIEWER_REDEEM_IP_LIMITS).
 */
export const VIEWER_ACTION_IP_LIMITS: readonly LimitWindow[] = [{ limit: 60, seconds: 60 }];
/** Per IP, for /api/viewer/login and (separately) /api/viewer/callback. */
export const VIEWER_SIGNIN_IP_LIMITS: readonly LimitWindow[] = [{ limit: 10, seconds: 60 }];

/** An IP as it goes into a key: hashed, never stored as is. */
export function hashIp(ip: string): string {
  return createHash('sha256').update(ip).digest('base64url').slice(0, 16);
}

/** The Redis key for one window of one limit right now. */
export function viewerLimitKey(scope: string, id: string, window: LimitWindow, now = Date.now()): string {
  const bucket = Math.floor(now / (window.seconds * 1000));
  return `ratelimit:${scope}:${id}:${window.seconds}:${bucket}`;
}

/**
 * Count one request against every window; false when any is over. On a Redis
 * error or timeout it answers `!failClosed`. Never throws.
 */
export async function takeViewerLimit(
  store: CounterStore,
  scope: string,
  id: string,
  windows: readonly LimitWindow[],
  options: { failClosed: boolean; now?: number },
): Promise<boolean> {
  const now = options.now ?? Date.now();
  const counting = (async () => {
    let allowed = true;
    for (const window of windows) {
      const key = viewerLimitKey(scope, id, window, now);
      const count = await store.incr(key);
      if (count === 1) await store.expire(key, window.seconds + 5);
      if (count > window.limit) allowed = false;
    }
    return allowed;
  })();
  return new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => resolve(!options.failClosed), REDIS_TIMEOUT_MS);
    counting.then(
      (allowed) => {
        clearTimeout(timer);
        resolve(allowed);
      },
      () => {
        clearTimeout(timer);
        resolve(!options.failClosed);
      },
    );
  });
}

/** Sign-in and its callback, per IP (fails open; no IP = nothing to key on, allowed). */
export function viewerSignInAllowed(
  step: 'login' | 'callback',
  ip: string | null,
  store: CounterStore = getRedis(),
): Promise<boolean> {
  if (!ip) return Promise.resolve(true);
  return takeViewerLimit(store, `viewer-${step}`, hashIp(ip), VIEWER_SIGNIN_IP_LIMITS, {
    failClosed: false,
  });
}

/**
 * Any call of the redeem action, per IP, before the site or the session is
 * read. Fails closed, like the redeem limit it sits in front of.
 */
export function viewerActionAllowed(ip: string | null, store: CounterStore = getRedis()): Promise<boolean> {
  if (!ip) return Promise.resolve(true);
  return takeViewerLimit(store, 'viewer-action-ip', hashIp(ip), VIEWER_ACTION_IP_LIMITS, {
    failClosed: true,
  });
}

/**
 * A redeem, per viewer on this server and per IP. Fails closed: refused when
 * Redis can't count it.
 */
export async function viewerRedeemAllowed(
  guildId: string,
  twitchUserId: string,
  ip: string | null,
  store: CounterStore = getRedis(),
): Promise<boolean> {
  const viewer = await takeViewerLimit(
    store,
    'viewer-redeem',
    `${guildId}:${twitchUserId}`,
    VIEWER_REDEEM_LIMITS,
    { failClosed: true },
  );
  if (!viewer) return false;
  if (!ip) return true;
  return takeViewerLimit(store, 'viewer-redeem-ip', hashIp(ip), VIEWER_REDEEM_IP_LIMITS, {
    failClosed: true,
  });
}

/** Per viewer and server, for TTS from the website (one message waits at a time anyway). */
export const VIEWER_TTS_LIMITS: readonly LimitWindow[] = [
  { limit: 4, seconds: 60 },
  { limit: 30, seconds: 3600 },
];
/** Per IP across viewers, for TTS from the website. */
export const VIEWER_TTS_IP_LIMITS: readonly LimitWindow[] = [{ limit: 10, seconds: 60 }];

/**
 * A TTS message from the website, per viewer on this server and per IP.
 * Fails closed like a redeem: refused when Redis can't count it.
 */
export async function viewerTtsAllowed(
  guildId: string,
  twitchUserId: string,
  ip: string | null,
  store: CounterStore = getRedis(),
): Promise<boolean> {
  const viewer = await takeViewerLimit(store, 'viewer-tts', `${guildId}:${twitchUserId}`, VIEWER_TTS_LIMITS, {
    failClosed: true,
  });
  if (!viewer) return false;
  if (!ip) return true;
  return takeViewerLimit(store, 'viewer-tts-ip', hashIp(ip), VIEWER_TTS_IP_LIMITS, { failClosed: true });
}

/** Per viewer and server, for making a Minecraft link code (minecraft-link-store.ts). */
export const VIEWER_LINK_CODE_LIMITS: readonly LimitWindow[] = [{ limit: 10, seconds: 600 }];

/** A new link code. Fails closed: a code needs Redis anyway. */
export function viewerLinkCodeAllowed(
  guildId: string,
  twitchUserId: string,
  store: CounterStore = getRedis(),
): Promise<boolean> {
  return takeViewerLimit(
    store,
    'viewer-mc-link',
    `${guildId}:${twitchUserId}`,
    VIEWER_LINK_CODE_LIMITS,
    { failClosed: true },
  );
}

/**
 * Per mod and server, for approving or rejecting TTS on the mods' queue page.
 * Generous: a mod clearing a busy queue clicks fast, and each click only
 * moves one waiting message on.
 */
export const VIEWER_TTS_MOD_LIMITS: readonly LimitWindow[] = [
  { limit: 120, seconds: 60 },
  { limit: 1500, seconds: 3600 },
];

/**
 * An approve or reject from the mods' TTS queue, per mod on this server.
 * Fails closed like the other actions that change something.
 */
export function viewerTtsModAllowed(
  guildId: string,
  twitchUserId: string,
  store: CounterStore = getRedis(),
): Promise<boolean> {
  return takeViewerLimit(store, 'viewer-tts-mod', `${guildId}:${twitchUserId}`, VIEWER_TTS_MOD_LIMITS, {
    failClosed: true,
  });
}

/**
 * Frog Deck presses per channel: enough to flick through scenes, not enough
 * for a stuck key or a script to flood the overlay. The dashboard and the
 * mods' deck count separately (all the mods share one bucket), and each Frog
 * Deck device has its own (`device:<id>`, deckDevicePressBucket), so mods
 * can never use up the streamer's own presses. Fails closed (a press is an
 * action on stream).
 */
export function deckPressAllowed(
  guildId: string,
  bucket: 'dashboard' | 'mod' | `device:${string}`,
  store: CounterStore = getRedis(),
): Promise<boolean> {
  return takeViewerLimit(store, 'deck-press', `${guildId}:${bucket}`, [DECK_PRESS_LIMIT], {
    failClosed: true,
  });
}

/**
 * Every call of a Frog Deck device endpoint, per IP, before the key is
 * looked at (DECK_DEVICE_IP_LIMITS: both devices of a 2-pack behind one
 * router, not guessing keys). Fails open: the key check still runs.
 */
export function deckDeviceIpAllowed(ip: string | null, store: CounterStore = getRedis()): Promise<boolean> {
  if (!ip) return Promise.resolve(true);
  return takeViewerLimit(store, 'deck-device-ip', hashIp(ip), DECK_DEVICE_IP_LIMITS, {
    failClosed: false,
  });
}

/**
 * One device's calls of one endpoint (DECK_DEVICE_LIMITS), once its key is
 * good. Presses fail closed like every other press; reads fail open.
 */
export function deckDeviceEndpointAllowed(
  guildId: string,
  deviceId: string,
  endpoint: DeckDeviceEndpoint,
  store: CounterStore = getRedis(),
): Promise<boolean> {
  return takeViewerLimit(store, `deck-device-${endpoint}`, `${guildId}:${deviceId}`, DECK_DEVICE_LIMITS[endpoint], {
    failClosed: endpoint === 'press',
  });
}

/** Per mod and server, for pressing buttons on the mods' Frog Deck. */
export const VIEWER_DECK_MOD_LIMITS: readonly LimitWindow[] = [
  { limit: 30, seconds: 60 },
  { limit: 600, seconds: 3600 },
];

/** A press on the mods' Frog Deck, per mod on this server. Fails closed. */
export function viewerDeckModAllowed(
  guildId: string,
  twitchUserId: string,
  store: CounterStore = getRedis(),
): Promise<boolean> {
  return takeViewerLimit(store, 'viewer-deck-mod', `${guildId}:${twitchUserId}`, VIEWER_DECK_MOD_LIMITS, {
    failClosed: true,
  });
}

/**
 * The mods' deck asks for the overlay's status every two seconds while it's
 * open: per IP, with room for a few mods in one house. Fails open (it only
 * reads, and the page's own access check still runs).
 */
export const VIEWER_DECK_STATUS_IP_LIMITS: readonly LimitWindow[] = [{ limit: 120, seconds: 60 }];

export function viewerDeckStatusAllowed(ip: string | null, store: CounterStore = getRedis()): Promise<boolean> {
  if (!ip) return Promise.resolve(true);
  return takeViewerLimit(store, 'viewer-deck-status', hashIp(ip), VIEWER_DECK_STATUS_IP_LIMITS, {
    failClosed: false,
  });
}
