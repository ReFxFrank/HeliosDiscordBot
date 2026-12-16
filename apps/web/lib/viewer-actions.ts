'use server';

import { cookies } from 'next/headers';
import { VIEWER_SESSION_COOKIE, viewerSessionCookieOptions } from './viewer-session';

/**
 * Sign the viewer out of the rewards site (every server's: the cookie isn't
 * tied to one). A server action, so it's a POST with Next's Origin check, and
 * the cookie is sameSite lax.
 */
export async function signOutViewer(): Promise<{ ok: true }> {
  (await cookies()).set(VIEWER_SESSION_COOKIE, '', { ...viewerSessionCookieOptions(), maxAge: 0 });
  return { ok: true };
}
