import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { twitchTokenRequest } from '@refx/database';
import { clientIp } from '../../../../lib/public-rate-limit';
import { dashboardBase } from '../../../../lib/twitch-oauth';
import {
  revokeTwitchToken,
  sameState,
  twitchIdentity,
  viewerRedirectUri,
  viewerReturnPage,
  viewerReturnTarget,
} from '../../../../lib/viewer-oauth';
import { viewerSignInAllowed } from '../../../../lib/viewer-rate-limit';
import {
  VIEWER_OAUTH_COOKIE,
  VIEWER_OAUTH_PATH,
  VIEWER_SESSION_COOKIE,
  signViewerSession,
  viewerCookiesSecure,
  viewerSessionCookieOptions,
} from '../../../../lib/viewer-session';
import { loadViewerSite, viewerSitePartOpen, viewerSitePath } from '../../../../lib/viewer-site';

export const dynamic = 'force-dynamic';

const notFound = () =>
  new NextResponse('Not found.\n', {
    status: 404,
    headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
  });

/**
 * Twitch sends the viewer back here. Checks the state, swaps the code for a
 * token, reads who it is, revokes the token straight away and sets the viewer
 * session cookie. It only ever redirects to the site of the server named in
 * the (re-validated) state cookie, at the path built from that server's own
 * saved channel, so nothing in the request can choose where it goes.
 */
export async function GET(request: Request): Promise<Response> {
  if (!(await viewerSignInAllowed('callback', clientIp(request.headers)))) {
    return new Response('Too many sign-ins from here. Wait a minute and try again.\n', {
      status: 429,
      headers: { 'retry-after': '60', 'cache-control': 'no-store' },
    });
  }
  const url = new URL(request.url);
  const jar = await cookies();
  const [expected = '', rawGuildId = '', rawTo = ''] = (
    jar.get(VIEWER_OAUTH_COOKIE)?.value ?? ''
  ).split('.');
  // The cookie is ours, but its value can be edited in the browser.
  const guildId = /^\d{17,20}$/.test(rawGuildId) ? rawGuildId : '';
  const to = viewerReturnPage(rawTo);
  const site = guildId ? await loadViewerSite(guildId, 'any') : null;
  const base = dashboardBase(request);
  const secure = viewerCookiesSecure(base);

  const clearState = (response: NextResponse) => {
    response.headers.set('cache-control', 'no-store');
    response.cookies.set(VIEWER_OAUTH_COOKIE, '', {
      httpOnly: true,
      secure,
      sameSite: 'lax',
      path: VIEWER_OAUTH_PATH,
      maxAge: 0,
    });
    return response;
  };
  /** Back to the site, with a note for the page ("signin=expired"…). */
  const back = (result: string | null) => {
    if (!site) return clearState(notFound());
    const page = viewerReturnTarget(to, {
      rewards: viewerSitePartOpen(site.config, 'rewards'),
      tts: viewerSitePartOpen(site.config, 'tts'),
      ttsqueue: viewerSitePartOpen(site.config, 'ttsqueue'),
      deck: viewerSitePartOpen(site.config, 'deck'),
      mods: viewerSitePartOpen(site.config, 'mods'),
      frogs: viewerSitePartOpen(site.config, 'frogs'),
    });
    const target = `${base}${viewerSitePath(site.channel, page)}${result ? `?signin=${result}` : ''}`;
    return clearState(NextResponse.redirect(target));
  };

  const state = url.searchParams.get('state') ?? '';
  // Unknown, tampered with, or the site was switched off meanwhile.
  if (!site) return back(null);
  if (!expected || !sameState(state, expected)) return back('expired');
  if (url.searchParams.get('error')) return back('cancelled');
  const code = url.searchParams.get('code') ?? '';
  if (!code || code.length > 512) return back('failed');

  const tokens = await twitchTokenRequest({
    grant_type: 'authorization_code',
    code,
    redirect_uri: viewerRedirectUri(request),
  });
  if ('error' in tokens) return back('failed');

  let identity: Awaited<ReturnType<typeof twitchIdentity>>;
  try {
    identity = await twitchIdentity(tokens.access_token);
  } finally {
    // Read once, then given back: no viewer token is ever kept.
    await revokeTwitchToken(tokens.access_token);
  }
  if (!identity) return back('failed');

  const value = signViewerSession(identity);
  if (!value) return back('failed');
  const response = back(null);
  response.cookies.set(VIEWER_SESSION_COOKIE, value, viewerSessionCookieOptions(secure));
  return response;
}
