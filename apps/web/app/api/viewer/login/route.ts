import { randomBytes } from 'node:crypto';
import { NextResponse } from 'next/server';
import { clientIp } from '../../../../lib/public-rate-limit';
import { dashboardBase, twitchConfigured } from '../../../../lib/twitch-oauth';
import { viewerRedirectUri, viewerReturnPage } from '../../../../lib/viewer-oauth';
import { viewerSignInAllowed } from '../../../../lib/viewer-rate-limit';
import {
  VIEWER_OAUTH_COOKIE,
  VIEWER_OAUTH_PATH,
  viewerCookiesSecure,
} from '../../../../lib/viewer-session';
import { loadViewerSite } from '../../../../lib/viewer-site';

export const dynamic = 'force-dynamic';

const notFound = () =>
  new Response('Not found.\n', {
    status: 404,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
  });

/**
 * Start "Sign in with Twitch" for a server's viewer rewards site
 * (`?guild=<id>`, and `to=me` to come back to the viewer's own page). No
 * scopes: only who the viewer is. A plain link, not a form (the CSP's
 * form-action stays 'self'); the state cookie stops login CSRF.
 */
export async function GET(request: Request): Promise<Response> {
  if (!(await viewerSignInAllowed('login', clientIp(request.headers)))) {
    return new Response('Too many sign-ins from here. Wait a minute and try again.\n', {
      status: 429,
      headers: { 'retry-after': '60', 'cache-control': 'no-store' },
    });
  }
  const params = new URL(request.url).searchParams;
  const guildId = params.get('guild') ?? '';
  if (!/^\d{17,20}$/.test(guildId)) return notFound();
  // Off, unknown, or not a server with the site: the same 404 as everything else.
  if (!twitchConfigured() || !process.env.AUTH_SECRET) return notFound();
  if (!(await loadViewerSite(guildId, 'any'))) return notFound();

  const state = randomBytes(24).toString('hex');
  const authorize = new URL('https://id.twitch.tv/oauth2/authorize');
  authorize.search = new URLSearchParams({
    client_id: process.env.TWITCH_CLIENT_ID ?? '',
    redirect_uri: viewerRedirectUri(request),
    response_type: 'code',
    // Nothing but the viewer's identity.
    scope: '',
    state,
  }).toString();

  const response = NextResponse.redirect(authorize.toString());
  response.headers.set('cache-control', 'no-store');
  response.cookies.set(VIEWER_OAUTH_COOKIE, `${state}.${guildId}.${viewerReturnPage(params.get('to'))}`, {
    httpOnly: true,
    secure: viewerCookiesSecure(dashboardBase(request)),
    sameSite: 'lax',
    path: VIEWER_OAUTH_PATH,
    maxAge: 600,
  });
  return response;
}
