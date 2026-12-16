import { createHmac, hkdfSync, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import { viewerSessionsSince } from '@refx/database';
import { cleanRewardInput } from '@refx/shared';

/**
 * Viewer sign-in for the rewards site (/c/<channel>): who a viewer is on
 * Twitch, nothing more. It is kept apart from the dashboard's trust domain on
 * purpose:
 *
 * - its own cookie (VIEWER_SESSION_COOKIE), never read by auth() or
 *   auth-guards, so a Twitch id can never pass isOwner or assertCanManage;
 * - its own key, derived from AUTH_SECRET with HKDF under a label of its own,
 *   so it can't be swapped with an Auth.js or overlay value;
 * - no server and no manage claims inside: one cookie works on every server's
 *   viewer site, and each site checks its own gates and session epoch.
 *
 * The cookie is signed (HMAC-SHA256), not encrypted: it only holds the
 * viewer's public Twitch id, login and display name. No Twitch token is kept.
 */

export const VIEWER_SESSION_COOKIE = 'hopps_viewer';
/** The sign-in's CSRF state (state.guildId.to), only sent to /api/viewer. */
export const VIEWER_OAUTH_COOKIE = 'hopps_viewer_oauth';
export const VIEWER_OAUTH_PATH = '/api/viewer';

export const VIEWER_SESSION_DAYS = 14;
export const VIEWER_SESSION_MS = VIEWER_SESSION_DAYS * 86_400_000;
/** A session issued this far in the future is still believed (clock drift between replicas). */
const CLOCK_SKEW_MS = 60_000;
/** Longest cookie value read: the real ones are about 200 characters. */
const TOKEN_MAX = 1024;

export interface ViewerSession {
  v: 1;
  /** Twitch's numeric user id: the key for points, never the login (logins can be renamed). */
  sub: string;
  login: string;
  name: string;
  /** Issued at, epoch ms. */
  iat: number;
  /** Expires at, epoch ms. */
  exp: number;
}

const keys = new Map<string, Buffer>();

/** The signing key for viewer sessions, or null when AUTH_SECRET is missing. */
function sessionKey(secret: string | undefined): Buffer | null {
  if (!secret) return null;
  let key = keys.get(secret);
  if (!key) {
    key = Buffer.from(hkdfSync('sha256', secret, '', 'hopps-viewer-session', 32));
    keys.set(secret, key);
  }
  return key;
}

const sign = (key: Buffer, body: string) => createHmac('sha256', key).update(body).digest();

/** Controls, zero-width and direction marks dropped, so a display name can't reorder the page. */
function tidyName(name: string, fallback: string): string {
  // The reward text cleaner drops exactly those characters.
  const clean = Array.from(cleanRewardInput(name)).slice(0, 50).join('').trim();
  return clean || fallback;
}

/** A Twitch user id and login as Twitch sends them. */
export const isTwitchUserId = (value: unknown): value is string =>
  typeof value === 'string' && /^\d{1,20}$/.test(value);
export const isTwitchLogin = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-z0-9_]{1,25}$/.test(value);

/** A fresh session's cookie value; null when AUTH_SECRET isn't set (sign-in is then off). */
export function signViewerSession(
  viewer: { id: string; login: string; name: string },
  now = Date.now(),
  secret = process.env.AUTH_SECRET,
): string | null {
  const key = sessionKey(secret);
  const login = viewer.login.toLowerCase();
  if (!key || !isTwitchUserId(viewer.id) || !isTwitchLogin(login)) return null;
  const payload: ViewerSession = {
    v: 1,
    sub: viewer.id,
    login,
    name: tidyName(viewer.name, login),
    iat: now,
    exp: now + VIEWER_SESSION_MS,
  };
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${body}.${sign(key, body).toString('base64url')}`;
}

/** The session in a cookie value, or null when it's missing, forged, edited, expired or not ours. */
export function verifyViewerSession(
  token: string | undefined | null,
  now = Date.now(),
  secret = process.env.AUTH_SECRET,
): ViewerSession | null {
  const key = sessionKey(secret);
  if (!key || !token || token.length > TOKEN_MAX) return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body = '', mac = ''] = parts;
  const expected = sign(key, body);
  const given = Buffer.from(mac, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  let data: Partial<ViewerSession>;
  try {
    data = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Partial<ViewerSession>;
  } catch {
    return null;
  }
  if (
    !data ||
    data.v !== 1 ||
    !isTwitchUserId(data.sub) ||
    !isTwitchLogin(data.login) ||
    typeof data.name !== 'string' ||
    typeof data.iat !== 'number' ||
    typeof data.exp !== 'number' ||
    !Number.isFinite(data.iat) ||
    !Number.isFinite(data.exp)
  ) {
    return null;
  }
  if (data.exp <= now || data.iat > now + CLOCK_SKEW_MS) return null;
  // Never longer than we issue, whatever a (validly signed) older format said.
  if (data.exp - data.iat > VIEWER_SESSION_MS) return null;
  return { v: 1, sub: data.sub, login: data.login, name: data.name, iat: data.iat, exp: data.exp };
}

/**
 * Whether a session still works on this server's site: it was issued after
 * the dashboard last signed every viewer out (`since`, epoch ms, null = never).
 */
export function sessionAfterEpoch(session: Pick<ViewerSession, 'iat'>, since: number | null): boolean {
  return since === null || session.iat >= since;
}

/** Whether cookies should be Secure: the canonical address is https. */
export function viewerCookiesSecure(base = process.env.AUTH_URL ?? process.env.DASHBOARD_URL ?? ''): boolean {
  return base.startsWith('https://');
}

/** Cookie options for the session cookie (value set to '' with maxAge 0 to sign out). */
export function viewerSessionCookieOptions(secure = viewerCookiesSecure()) {
  return {
    httpOnly: true,
    secure,
    sameSite: 'lax' as const,
    path: '/',
    maxAge: VIEWER_SESSION_MS / 1000,
  };
}

/**
 * The viewer signed in on this server's site, or null. Reads only the viewer
 * cookie (never the dashboard session) and checks the server's epoch, so the
 * dashboard's "sign every viewer out" applies on the next request.
 */
export async function readViewer(guildId: string): Promise<ViewerSession | null> {
  const session = verifyViewerSession((await cookies()).get(VIEWER_SESSION_COOKIE)?.value);
  if (!session) return null;
  // A database error must not sign everyone in: treat it as signed out.
  const since = await viewerSessionsSince(guildId).catch(() => Number.POSITIVE_INFINITY);
  return sessionAfterEpoch(session, since) ? session : null;
}

export class ViewerSignInRequired extends Error {
  constructor() {
    super('Sign in with Twitch first.');
    this.name = 'ViewerSignInRequired';
  }
}

/** Like readViewer, but throws ViewerSignInRequired when nobody is signed in. */
export async function requireViewer(guildId: string): Promise<ViewerSession> {
  const viewer = await readViewer(guildId);
  if (!viewer) throw new ViewerSignInRequired();
  return viewer;
}
