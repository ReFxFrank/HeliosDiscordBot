import { loadPublicEvents } from '../../../../lib/minecraft-events-live';
import { isMinecraftEnabled } from '../../../../lib/minecraft-stats';
import { getRedis } from '../../../../lib/redis';

export const dynamic = 'force-dynamic';

const NO_STORE = { 'cache-control': 'no-store' };

/**
 * Which server event runs right now, for the public /minecraft page while it
 * is open. For everybody, so it only ever holds what `toPublicEvents` lets out.
 */
export async function GET(): Promise<Response> {
  if (!isMinecraftEnabled()) {
    return Response.json({ error: 'Not found.' }, { status: 404, headers: NO_STORE });
  }
  return Response.json({ events: await loadPublicEvents(getRedis) }, { headers: NO_STORE });
}
