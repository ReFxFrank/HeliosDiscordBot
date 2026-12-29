import { prisma } from '@refx/database';
import { NO_STORE, minecraftReader } from '../../../../../../lib/minecraft-reader';
import { loadConsole } from '../../../../../../lib/minecraft-console-store';
import { getRedis } from '../../../../../../lib/redis';

export const dynamic = 'force-dynamic';

const no = (status: number, error: string) =>
  Response.json({ error }, { status, headers: NO_STORE });

/**
 * The live console's new lines, asked for every second while an admin has it
 * open. Admins only: for managers it's the same 404 as for a stranger, and
 * nothing is read or marked for them.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const reader = await minecraftReader(id);
  if (!reader.ok) return reader.answer;
  if (!reader.admin) return no(404, 'Not found.');

  const asked = new URL(request.url).searchParams.get('after') ?? '0';
  const after = /^\d{1,16}$/.test(asked) ? Number(asked) : Number.NaN;
  if (!Number.isSafeInteger(after)) return no(400, 'That isn’t a line number.');
  try {
    const { guildId, userId } = reader;
    return Response.json(
      await loadConsole({ db: prisma, store: getRedis(), guildId, userId, after }),
      { headers: NO_STORE },
    );
  } catch {
    // Redis isn't answering. The page asks again.
    return no(503, 'Try again in a moment.');
  }
}
