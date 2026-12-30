import { timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import {
  TWITCH_BOT_ACCOUNT_ID,
  prisma,
  saveTwitchAccount,
  twitchChannelTaken,
  twitchTokenRequest,
  withTwitchChannelLock,
} from '@refx/database';
import { TWITCH_BOT_SCOPES, TWITCH_BROADCASTER_SCOPES, twitchChatConfigSchema } from '@refx/shared';
import {
  TwitchBotOwnerOnlyError,
  assertCanManageTwitchAccount,
  requireSession,
} from '../../../../lib/auth-guards';
import { writeAuditLog } from '../../../../lib/audit';
import { publishConfigUpdate } from '../../../../lib/redis';
import {
  TWITCH_OAUTH_COOKIE,
  dashboardBase,
  twitchRedirectUri,
  twitchReturnPath,
} from '../../../../lib/twitch-oauth';
import { dashboardHref } from '../../../../lib/dashboard-paths';
import { setEditorTwitch } from '../../../../lib/editor/server/settings';

export const dynamic = 'force-dynamic';

function sameState(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/** Twitch sends the manager back here after they approve (or cancel). */
export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const jar = await cookies();
  const [expected = '', rawGuildId = '', rawRole = 'bot', from] = (
    jar.get(TWITCH_OAUTH_COOKIE)?.value ?? ''
  ).split('.');
  // The cookie is ours, but its value can be edited in the browser: only a
  // real server id may end up in the redirect path below.
  const guildId = /^\d{17,20}$/.test(rawGuildId) ? rawGuildId : '';
  const role = rawRole === 'broadcaster' ? 'broadcaster' : 'bot';
  const base = dashboardBase(request);
  const back = (result: string) => {
    const response = NextResponse.redirect(
      guildId
        ? `${base}${dashboardHref(guildId, `${twitchReturnPath(from)}?twitch=${role}-${result}`)}`
        : `${base}/`,
    );
    response.cookies.set(TWITCH_OAUTH_COOKIE, '', { path: '/api/twitch', maxAge: 0 });
    return response;
  };

  const state = url.searchParams.get('state') ?? '';
  if (!expected || !guildId || !sameState(state, expected)) return back('expired');
  if (url.searchParams.get('error')) return back('cancelled');

  let userId: string;
  try {
    const session = await requireSession();
    // Checked again here, not just in /connect: the role comes from a cookie,
    // and a cookie can be edited in the browser. The bot account is shared by
    // every server on this instance, so only the owner may replace it.
    await assertCanManageTwitchAccount(session, guildId, role);
    userId = session.user.id;
  } catch (error) {
    return back(error instanceof TwitchBotOwnerOnlyError ? 'owner-only' : 'forbidden');
  }

  const code = url.searchParams.get('code') ?? '';
  const tokens = await twitchTokenRequest({
    grant_type: 'authorization_code',
    code,
    redirect_uri: twitchRedirectUri(request),
  });
  if ('error' in tokens) return back('failed');

  const granted = new Set(tokens.scope ?? []);
  const required = role === 'bot' ? TWITCH_BOT_SCOPES : TWITCH_BROADCASTER_SCOPES;
  if (!required.every((scope) => granted.has(scope))) return back('missing-scopes');

  let user: { id: string; login: string; display_name: string } | undefined;
  try {
    const res = await fetch('https://api.twitch.tv/helix/users', {
      headers: {
        'Client-Id': process.env.TWITCH_CLIENT_ID ?? '',
        Authorization: `Bearer ${tokens.access_token}`,
      },
      signal: AbortSignal.timeout(15_000),
    });
    const json = (await res.json()) as { data?: (typeof user)[] };
    user = json.data?.[0];
  } catch {
    user = undefined;
  }
  if (!user) return back('failed');

  const account = {
    id: role === 'bot' ? TWITCH_BOT_ACCOUNT_ID : `broadcaster:${user.id}`,
    twitchUserId: user.id,
    login: user.login,
    displayName: user.display_name,
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token,
    scopes: [...granted],
    expiresAt: new Date(Date.now() + tokens.expires_in * 1000),
    connectedBy: userId,
  };

  if (role === 'broadcaster') {
    // Only the channel the bot serves may connect as its broadcaster.
    const row = await prisma.guildModuleConfig.findUnique({
      where: { guildId_module: { guildId, module: 'TWITCH_CHAT' } },
      select: { config: true },
    });
    const parsed = twitchChatConfigSchema.safeParse(row?.config ?? {});
    const channel = parsed.success ? parsed.data.channel : null;
    const login = user.login.toLowerCase();
    if (!channel || channel !== login) return back('wrong-account');
    // The account is bound to this server: only this server's channel may use
    // or disconnect it. Refused while the channel belongs to another server
    // (connected from there, or named there first), checked and saved under
    // the channel's lock so two servers can't both get it.
    const saved = await withTwitchChannelLock(prisma, login, async () => {
      if (await twitchChannelTaken(prisma, guildId, login)) return false;
      await saveTwitchAccount(prisma, { ...account, guildId });
      return true;
    });
    if (!saved) return back('taken');
    // Connected from the editor: that is where it is wanted.
    if (from === 'editor') await setEditorTwitch(guildId, true).catch(() => undefined);
  } else {
    // The bot's own account is instance-wide, never bound to one server.
    await saveTwitchAccount(prisma, { ...account, guildId: null });
  }
  await writeAuditLog({
    guildId,
    userId,
    action: `twitch.${role}.connect`,
    module: 'TWITCH_CHAT',
    after: { login: user.login },
  }).catch(() => undefined);
  // The bot re-reads the accounts and (re)joins.
  await publishConfigUpdate(guildId, 'TWITCH_CHAT').catch(() => undefined);
  return back('connected');
}
