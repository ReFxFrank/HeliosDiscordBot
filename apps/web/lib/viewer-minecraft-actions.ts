'use server';

import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { prisma } from '@refx/database';
import { homeGuildId } from './dashboard-paths';
import { inTime } from './minecraft-control-state';
import type { LinkCodeResult, UnlinkResult } from './minecraft-link';
import { minecraftLinkOpen } from './minecraft-link-card';
import { makeLinkCode, readLink, unlinkViewer } from './minecraft-link-store';
import { clientIp } from './public-rate-limit';
import { getRedis } from './redis';
import { viewerActionAllowed, viewerLinkCodeAllowed } from './viewer-rate-limit';
import { requireViewer, ViewerSignInRequired, type ViewerSession } from './viewer-session';
import { loadViewerSite, viewerSitePath } from './viewer-site';

/**
 * Link and unlink a Minecraft player on /rewards/me. Server actions: a POST
 * with Next's Origin check, and the session cookie is sameSite lax.
 *
 * Neither takes an argument. The server is always the homepage's, and the
 * viewer is always whoever the session says, so nobody can make a code for
 * somebody else or unlink them.
 */

const UNAVAILABLE = 'Linking Minecraft isn’t possible here right now.';
const SIGN_IN = 'You’re signed out. Sign in with Twitch again first.';
const SLOW_DOWN = 'That’s a lot at once. Wait a few minutes and try again.';
const DOWN = 'That didn’t work, it’s us and not you. Try again in a minute.';

const no = (message: string) => ({ ok: false, message }) as const;

/** The limits refuse when Redis is down too: say which of the two it was. */
async function refusedByLimit(): Promise<string> {
  try {
    await inTime(getRedis().ping(), 500, () => new Error('no answer'));
    return SLOW_DOWN;
  } catch {
    return DOWN;
  }
}

async function signedIn(guildId: string): Promise<ViewerSession | null> {
  try {
    return await requireViewer(guildId);
  } catch (error) {
    if (error instanceof ViewerSignInRequired) return null;
    throw error;
  }
}

const logFailure = (what: string, error: unknown) =>
  // Only the message: Redis puts the command, and so the code, in the error itself.
  console.error(`[minecraft link] ${what}`, error instanceof Error ? error.message : 'unknown');

export async function linkMinecraftAction(): Promise<LinkCodeResult> {
  if (!(await viewerActionAllowed(clientIp(await headers())))) return no(await refusedByLimit());
  const guildId = homeGuildId();
  if (!guildId) return no(UNAVAILABLE);
  try {
    const site = await loadViewerSite(guildId);
    if (!site || !minecraftLinkOpen(guildId, site.config)) return no(UNAVAILABLE);
    const viewer = await signedIn(guildId);
    if (!viewer) return no(SIGN_IN);
    if (!(await viewerLinkCodeAllowed(guildId, viewer.sub))) return no(await refusedByLimit());

    const player = await readLink({ db: prisma, guildId }, viewer.sub);
    if (player) return { ok: true, player };
    const code = await makeLinkCode(
      { store: getRedis(), guildId },
      { id: viewer.sub, login: viewer.login },
      Date.now(),
    );
    return { ok: true, code };
  } catch (error) {
    logFailure('no code made', error);
    return no(DOWN);
  }
}

/** Works while linking itself is switched off too: it's the viewer's own to take back. */
export async function unlinkMinecraftAction(): Promise<UnlinkResult> {
  if (!(await viewerActionAllowed(clientIp(await headers())))) return no(await refusedByLimit());
  const guildId = homeGuildId();
  if (!guildId) return no(UNAVAILABLE);
  try {
    const viewer = await signedIn(guildId);
    if (!viewer) return no(SIGN_IN);
    await unlinkViewer({ db: prisma, store: getRedis(), guildId }, viewer.sub);
    const site = await loadViewerSite(guildId);
    if (site) revalidatePath(viewerSitePath(site.channel, 'me'));
    return { ok: true };
  } catch (error) {
    logFailure('not unlinked', error);
    return no(DOWN);
  }
}
