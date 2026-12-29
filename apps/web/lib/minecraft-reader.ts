import type { Session } from 'next-auth';
import { auth } from '../auth';
import { getManageableGuilds } from './auth-guards';
import { homeGuildId } from './dashboard-paths';
import { isMinecraftAdmin } from './minecraft-admin';
import { inTime } from './minecraft-control-state';

/** Reading the session asks Redis too, whose client waits forever while Redis is down. */
const SESSION_TIMEOUT_MS = 4_000;
export const NO_STORE = { 'cache-control': 'no-store' } as const;

export type MinecraftReader =
  { ok: true; guildId: string; userId: string; admin: boolean } | { ok: false; answer: Response };

/**
 * The page's rule for its two reads (the live view and the console): signed
 * in, with Manage Server on the homepage's server. A read, so it doesn't spend
 * the dashboard's limit on changes.
 */
export async function minecraftReader(id: string): Promise<MinecraftReader> {
  const no = (status: number, error: string): MinecraftReader => ({
    ok: false,
    answer: Response.json({ error }, { status, headers: NO_STORE }),
  });
  let session: Session | null;
  try {
    session = await inTime(auth(), SESSION_TIMEOUT_MS, () => new Error('session took too long'));
  } catch {
    return no(503, 'Try again in a moment.');
  }
  const userId = session?.user?.id;
  if (!session || !userId) return no(401, 'Sign in.');
  if (id !== homeGuildId() || !getManageableGuilds(session).some((guild) => guild.id === id)) {
    return no(404, 'Not found.');
  }
  return { ok: true, guildId: id, userId, admin: isMinecraftAdmin(session) };
}
