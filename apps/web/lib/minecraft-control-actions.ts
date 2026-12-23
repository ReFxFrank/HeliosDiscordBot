'use server';

import { prisma } from '@refx/database';
import { assertCanManage, isOwner, requireSession } from './auth-guards';
import { homeGuildId } from './dashboard-paths';
import type { McActionResult } from './minecraft-control';
import { isMinecraftAdminId, runMcAction } from './minecraft-control-run';
import { inTime } from './minecraft-control-state';
import { RateLimitError } from './rate-limit';
import { getRedis } from './redis';

/**
 * The Minecraft server page's one server action. It never throws to the page
 * (Next hides those messages in production), and it takes no server id: there
 * is one game server, and it belongs to the homepage's Discord server.
 */

/** The session and the access check read Redis, whose client waits forever while Redis is down. */
const ACCESS_TIMEOUT_MS = 5_000;
/** A database that has stopped answering must not keep the dialog on "Sending…". */
const RUN_TIMEOUT_MS = 15_000;
class TooSlow extends Error {}
const tooSlow = () => new TooSlow('took too long');

const BROKEN = 'Something went wrong, so nothing may have been sent. Look at the history first.';

const UNCHECKED = 'Your access can’t be checked right now, so nothing was sent.';

const no = (reason: Exclude<McActionResult, { ok: true }>['reason'], message: string) =>
  ({ ok: false, reason, message }) satisfies McActionResult;

export async function minecraftAction(input: unknown): Promise<McActionResult> {
  const guildId = homeGuildId();
  if (!guildId) return no('forbidden', 'There’s no Minecraft server here.');

  let session: Awaited<ReturnType<typeof requireSession>>;
  try {
    session = await inTime(requireSession(), ACCESS_TIMEOUT_MS, tooSlow);
  } catch (error) {
    if (error instanceof TooSlow) return no('error', UNCHECKED);
    return no('signin', 'You’re signed out of the dashboard. Sign in again first.');
  }
  try {
    await inTime(assertCanManage(session, guildId), ACCESS_TIMEOUT_MS, tooSlow);
  } catch (error) {
    if (error instanceof RateLimitError) {
      return no('rate_limited', 'That’s a lot at once. Wait a minute and try again.');
    }
    if (error instanceof Error && error.message.startsWith('Forbidden')) {
      return no('forbidden', 'You need Manage Server on this server to do that.');
    }
    console.error(
      '[minecraft] access check failed',
      error instanceof Error ? error.message : error,
    );
    return no('error', UNCHECKED);
  }

  try {
    const who = {
      userId: session.user.id,
      name: session.user.name,
      admin: isOwner(session) || isMinecraftAdminId(session.user.id),
    };
    const deps = { db: prisma, store: getRedis(), guildId, now: Date.now };
    return await inTime(runMcAction(input, who, deps), RUN_TIMEOUT_MS, tooSlow);
  } catch (error) {
    console.error('[minecraft] action failed', error instanceof Error ? error.message : error);
    return no('error', BROKEN);
  }
}
