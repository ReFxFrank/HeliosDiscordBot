import { randomBytes } from 'node:crypto';
import { NextResponse } from 'next/server';
import {
  TWITCH_BOT_SCOPES,
  TWITCH_BROADCASTER_CLIP_SCOPES,
  TWITCH_BROADCASTER_GOAL_SCOPES,
  TWITCH_BROADCASTER_OPTIONAL_SCOPES,
  TWITCH_BROADCASTER_SCOPES,
  TWITCH_BROADCASTER_VIEWER_SITE_SCOPES,
} from '@refx/shared';
import {
  TwitchBotOwnerOnlyError,
  assertCanManageTwitchAccount,
  requireSession,
} from '../../../../lib/auth-guards';
import {
  TWITCH_OAUTH_COOKIE,
  dashboardBase,
  twitchConfigured,
  twitchRedirectUri,
  twitchReturnPath,
} from '../../../../lib/twitch-oauth';
import { dashboardHref } from '../../../../lib/dashboard-paths';

export const dynamic = 'force-dynamic';

/**
 * Start connecting a Twitch account: the bot's own account (`role=bot`) or
 * the streamer's (`role=broadcaster`, for sub/bits/hype alerts and
 * !settitle). `force_verify` makes Twitch show which account is signing in.
 * `from=editor`: come back to the video editor instead of the Twitch page.
 */
export async function GET(request: Request): Promise<Response> {
  const params = new URL(request.url).searchParams;
  const guildId = params.get('guild') ?? '';
  const role = params.get('role') === 'broadcaster' ? 'broadcaster' : 'bot';
  const from = role === 'broadcaster' && params.get('from') === 'editor' ? 'editor' : '';
  const back = `${dashboardBase(request)}${dashboardHref(guildId, twitchReturnPath(from))}`;
  if (!/^\d{17,20}$/.test(guildId)) return new Response('Missing server', { status: 400 });
  try {
    const session = await requireSession();
    // The bot account is shared by every server on this instance: owner only.
    await assertCanManageTwitchAccount(session, guildId, role);
  } catch (error) {
    if (error instanceof TwitchBotOwnerOnlyError) {
      return NextResponse.redirect(`${back}?twitch=bot-owner-only`);
    }
    return NextResponse.redirect(`${dashboardBase(request)}/`);
  }
  if (!twitchConfigured()) return NextResponse.redirect(`${back}?twitch=${role}-not-configured`);

  const state = randomBytes(24).toString('hex');
  const authorize = new URL('https://id.twitch.tv/oauth2/authorize');
  authorize.search = new URLSearchParams({
    client_id: process.env.TWITCH_CLIENT_ID ?? '',
    redirect_uri: twitchRedirectUri(request),
    response_type: 'code',
    // The optional broadcaster scopes are asked for but not required (the
    // callback only checks the required list), so older connections keep working.
    scope: (role === 'bot'
      ? [...TWITCH_BOT_SCOPES]
      : [
          ...TWITCH_BROADCASTER_SCOPES,
          ...TWITCH_BROADCASTER_OPTIONAL_SCOPES,
          ...TWITCH_BROADCASTER_VIEWER_SITE_SCOPES,
          ...TWITCH_BROADCASTER_GOAL_SCOPES,
          ...TWITCH_BROADCASTER_CLIP_SCOPES,
        ]
    ).join(' '),
    state,
    force_verify: 'true',
  }).toString();

  const response = NextResponse.redirect(authorize.toString());
  response.cookies.set(TWITCH_OAUTH_COOKIE, `${state}.${guildId}.${role}.${from}`, {
    httpOnly: true,
    secure: dashboardBase(request).startsWith('https://'),
    sameSite: 'lax',
    path: '/api/twitch',
    maxAge: 600,
  });
  return response;
}
