import { prisma } from '@refx/database';
import { NO_STORE, minecraftReader } from '../../../../../lib/minecraft-reader';
import { loadMcView } from '../../../../../lib/minecraft-control-view';
import { getRedis } from '../../../../../lib/redis';

export const dynamic = 'force-dynamic';

/**
 * The Minecraft server page's live data, asked for every 2 seconds while it's
 * open. For managers too, so nothing of the console is in it.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const reader = await minecraftReader(id);
  if (!reader.ok) return reader.answer;
  const { guildId, admin } = reader;
  return Response.json(await loadMcView({ db: prisma, store: getRedis(), guildId, admin }), {
    headers: NO_STORE,
  });
}
