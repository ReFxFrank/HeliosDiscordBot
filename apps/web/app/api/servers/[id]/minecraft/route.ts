import { prisma } from '@refx/database';
import type { Session } from 'next-auth';
import { auth } from '../../../../../auth';
import { getManageableGuilds } from '../../../../../lib/auth-guards';
import { homeGuildId } from '../../../../../lib/dashboard-paths';
import { inTime } from '../../../../../lib/minecraft-control-state';
import { loadMcView } from '../../../../../lib/minecraft-control-view';
import { getRedis } from '../../../../../lib/redis';

export const dynamic = 'force-dynamic';

/** Reading the session asks Redis too, whose client waits forever while Redis is down. */
const SESSION_TIMEOUT_MS = 4_000;

/**
 * The Minecraft server page's live data, asked for every 2 seconds while it's
 * open. Same rule as the page: signed in, with Manage Server on the homepage's
 * server. A read, so it doesn't spend the dashboard's limit on changes.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const headers = { 'cache-control': 'no-store' };
  let session: Session | null;
  try {
    session = await inTime(auth(), SESSION_TIMEOUT_MS, () => new Error('session took too long'));
  } catch {
    return Response.json({ error: 'Try again in a moment.' }, { status: 503, headers });
  }
  if (!session?.user?.id) return Response.json({ error: 'Sign in.' }, { status: 401, headers });
  if (id !== homeGuildId() || !getManageableGuilds(session).some((guild) => guild.id === id)) {
    return Response.json({ error: 'Not found.' }, { status: 404, headers });
  }
  return Response.json(await loadMcView({ db: prisma, store: getRedis(), guildId: id }), {
    headers,
  });
}
