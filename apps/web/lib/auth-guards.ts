import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import type { Session } from 'next-auth';
import { auth } from '../auth';
import { isBotInGuild } from './bot-presence';
import { homeGuildId, shortDashboardPath, signInPath } from './dashboard-paths';
import type { ManageableGuild } from './discord';
import { enforceMutationRateLimit } from './rate-limit';

/**
 * Manageable guilds for the signed-in user. This list is derived server-side in
 * the Auth.js JWT callback (verified against Discord, refreshed ~every 60s) and
 * stored in the encrypted JWT, so reading it here is a server-side check — never
 * a client-supplied claim (§9/§10).
 */
export function getManageableGuilds(session: Session): ManageableGuild[] {
  return session.guilds ?? [];
}

/** Require an authenticated session (for server actions). */
export async function requireSession(): Promise<Session & { user: { id: string } }> {
  const session = await auth();
  if (!session?.user?.id) throw new Error('Unauthorized');
  return session as Session & { user: { id: string } };
}

/** The set of bot-owner Discord user ids, parsed from OWNER_IDS (§ admin). */
function ownerIds(): Set<string> {
  return new Set(
    (process.env.OWNER_IDS ?? '')
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean),
  );
}

/** True when the signed-in user is a bot owner. Never a client-supplied claim. */
export function isOwner(session: Session): boolean {
  const id = session.user?.id;
  return Boolean(id) && ownerIds().has(id as string);
}

/**
 * Require an authenticated bot owner (for owner-only server actions). Throws
 * `Forbidden` for a signed-in non-owner, `Unauthorized` for no session.
 */
export async function requireOwner(): Promise<Session & { user: { id: string } }> {
  const session = await requireSession();
  if (!isOwner(session)) throw new Error('Forbidden: owner only.');
  await enforceMutationRateLimit(session.user.id);
  return session;
}

/**
 * Page-level owner guard: redirects to home for anyone who is not signed in or
 * is not a bot owner (so the admin surface is invisible to non-owners).
 */
export async function guardOwnerPage(): Promise<Session> {
  const session = await auth();
  if (!session?.user?.id || !isOwner(session)) redirect('/servers');
  return session;
}

/**
 * Assert the session can manage the guild. Re-checked on every mutation — and
 * because every guild-scoped server action calls this, it doubles as the
 * per-user mutation rate-limit choke point.
 *
 * Manage Server alone isn't enough: the bot must actually be in the guild.
 * Otherwise anyone could make an empty server and use every action that
 * doesn't need the bot there (see lib/bot-presence.ts). The rate limit runs
 * first so a scripted client can't use this check to hammer Discord.
 */
export async function assertCanManage(session: Session, guildId: string): Promise<void> {
  if (!getManageableGuilds(session).some((guild) => guild.id === guildId)) {
    throw new Error('Forbidden: you do not have Manage Server on this guild.');
  }
  await enforceMutationRateLimit(session.user?.id ?? 'anonymous');
  if (!(await isBotInGuild(guildId))) {
    throw new Error('Forbidden: the bot isn’t in this server. Invite it first.');
  }
}

/**
 * Who may connect, replace or disconnect a Twitch account from this guild's
 * dashboard. The streamer's (broadcaster) account belongs to the guild, so
 * Manage Server is enough. The bot's own Twitch account is ONE row shared by
 * every server on this instance, so only the instance owner may change it —
 * a manager of one server must never be able to swap or unplug the account
 * the bot chats as everywhere else.
 */
export async function assertCanManageTwitchAccount(
  session: Session,
  guildId: string,
  role: 'bot' | 'broadcaster',
): Promise<void> {
  if (role === 'bot' && !isOwner(session)) {
    throw new TwitchBotOwnerOnlyError();
  }
  await assertCanManage(session, guildId);
}

/** Thrown when a non-owner tries to change the shared Twitch bot account. */
export class TwitchBotOwnerOnlyError extends Error {
  constructor() {
    super('Forbidden: only the bot’s owner can change the Twitch account it chats as.');
    this.name = 'TwitchBotOwnerOnlyError';
  }
}

/**
 * Where a signed-out visit to a dashboard page goes: the sign-in page, asked
 * to come back to this page afterwards (as the address bar showed it, so the
 * homepage server's /dashboard/… stays short). The page comes from the
 * middleware's x-pathname header, always the real /servers/<id>/… route.
 */
export async function signInRedirectPath(): Promise<string> {
  let pathname = '';
  try {
    pathname = (await headers()).get('x-pathname') ?? '';
  } catch {
    // Outside a request (tests): just the sign-in page.
  }
  return signInPath(pathname ? (shortDashboardPath(pathname, homeGuildId()) ?? pathname) : null);
}

/**
 * Page-level guard: ensures a session and Manage-Server access, redirecting
 * instead of throwing for a clean UX. Returns the session + manageable guilds.
 */
export async function guardGuildAccess(
  guildId: string,
): Promise<{ session: Session; guilds: ManageableGuild[] }> {
  const session = await auth();
  if (!session?.user?.id) redirect(await signInRedirectPath());
  const guilds = getManageableGuilds(session);
  if (!guilds.some((guild) => guild.id === guildId)) {
    // Distinguish "you don't manage this server" from "we couldn't verify your
    // servers right now" (token refresh hiccup / empty list): the latter gets a
    // banner on /servers instead of a silent bounce that looks like a dead click.
    const unverifiable = session.error !== undefined || guilds.length === 0;
    console.warn(
      `[guard] bounced guild=${guildId} user=${session.user?.id} ` +
        `listSize=${guilds.length} error=${session.error ?? 'none'} ` +
        `listed=[${guilds.map((g) => g.id).join(',')}]`,
    );
    redirect(unverifiable ? '/servers?stale=1' : '/servers');
  }
  // Same rule as assertCanManage: no dashboard for a server the bot isn't in.
  // A 404 (like the layout's "not installed" case), not a redirect, so the
  // /servers auto-open can never bounce back and forth with this page; the
  // server still shows under "Add" on /servers with its invite button.
  if (!(await isBotInGuild(guildId))) notFound();
  return { session, guilds };
}
