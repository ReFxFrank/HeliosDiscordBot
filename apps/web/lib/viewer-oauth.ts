import { timingSafeEqual } from 'node:crypto';
import { dashboardBase } from './twitch-oauth';

/**
 * Twitch calls for viewer sign-in: no scopes asked for, the identity read once,
 * and the token revoked straight after. No viewer token is ever stored, so
 * rotating TWITCH_CLIENT_SECRET orphans nothing.
 */

/** Where Twitch sends the viewer back (register it on the Twitch app). */
export function viewerRedirectUri(request: Request): string {
  return `${dashboardBase(request)}/api/viewer/callback`;
}

/** The pages a sign-in may come back to (anything else is the catalogue). */
export const VIEWER_RETURN_PAGES = ['rewards', 'me', 'tts', 'ttsqueue', 'deck', 'mods', 'frogs'] as const;
export type ViewerReturnPage = (typeof VIEWER_RETURN_PAGES)[number];
export const viewerReturnPage = (value: unknown): ViewerReturnPage =>
  value === 'me' || value === 'tts' || value === 'ttsqueue' || value === 'deck' || value === 'mods' || value === 'frogs'
    ? value
    : 'rewards';

/**
 * Where a sign-in really lands: the page asked for when that part of the site
 * is open, else the part that is (a site with only TTS on has no catalogue,
 * one with TTS off has no TTS page). `ttsqueue` is the mods' TTS queue,
 * which can be the only part open (TTS on, but not on the website); `deck`
 * the mods' Frog Deck, which comes back to itself while it's open; `mods`
 * the mods' hub, the same, and the last resort when nothing else is open
 * (the site switched on with no reward, TTS or mod tool yet). `frogs` is the
 * frog collection: it comes back to itself while it's open, and is where a
 * viewer lands when it's the only page for viewers.
 */
export function viewerReturnTarget(
  to: ViewerReturnPage,
  open: {
    rewards: boolean;
    tts: boolean;
    ttsqueue?: boolean;
    deck?: boolean;
    mods?: boolean;
    frogs?: boolean;
  },
): ViewerReturnPage {
  if (to === 'mods') return open.mods ? 'mods' : viewerReturnTarget('rewards', open);
  if (to === 'deck') return open.deck ? 'deck' : viewerReturnTarget('rewards', open);
  if (to === 'frogs' && open.frogs) return 'frogs';
  const queue = open.ttsqueue ?? false;
  // The only page for viewers, unless it's a mod coming back to the queue.
  if (!open.rewards && !open.tts && open.frogs && !(to === 'ttsqueue' && queue)) return 'frogs';
  if (to === 'ttsqueue') return queue ? 'ttsqueue' : open.tts || !open.rewards ? 'tts' : 'rewards';
  if (!open.rewards && !open.tts && queue) return 'ttsqueue';
  if (!open.rewards && !open.tts && open.deck) return 'deck';
  if (!open.rewards && !open.tts && open.mods) return 'mods';
  if (to === 'tts') return open.tts || !open.rewards ? 'tts' : 'rewards';
  if (to === 'frogs') return open.rewards || !open.tts ? 'rewards' : 'tts';
  return open.rewards || !open.tts ? to : 'tts';
}

/** Equal state strings, compared in constant time. */
export function sameState(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export interface TwitchIdentity {
  id: string;
  login: string;
  name: string;
}

const TIMEOUT_MS = 10_000;

/**
 * Who the token belongs to: /oauth2/validate for the id and login (and that
 * it was issued to our app), then helix /users for the display name (the
 * login when that fails). Null when Twitch doesn't vouch for it.
 */
export async function twitchIdentity(accessToken: string): Promise<TwitchIdentity | null> {
  const clientId = process.env.TWITCH_CLIENT_ID ?? '';
  try {
    const res = await fetch('https://id.twitch.tv/oauth2/validate', {
      headers: { Authorization: `OAuth ${accessToken}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return null;
    const token = (await res.json()) as { client_id?: unknown; user_id?: unknown; login?: unknown };
    if (
      typeof token.user_id !== 'string' ||
      typeof token.login !== 'string' ||
      !clientId ||
      token.client_id !== clientId
    ) {
      return null;
    }
    let name = token.login;
    try {
      const users = await fetch('https://api.twitch.tv/helix/users', {
        headers: { 'Client-Id': clientId, Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const json = (await users.json()) as { data?: { id?: string; display_name?: unknown }[] };
      const user = json.data?.[0];
      if (user?.id === token.user_id && typeof user.display_name === 'string') name = user.display_name;
    } catch {
      // The login will do.
    }
    return { id: token.user_id, login: token.login.toLowerCase(), name };
  } catch {
    return null;
  }
}

/** Revoke a viewer's token. Never throws: there's nothing else to do if it fails. */
export async function revokeTwitchToken(accessToken: string): Promise<void> {
  try {
    await fetch('https://id.twitch.tv/oauth2/revoke', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: process.env.TWITCH_CLIENT_ID ?? '', token: accessToken }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    // It expires on its own; it was never stored.
  }
}
