import { auth } from '../../../../../auth';
import { getManageableGuilds } from '../../../../../lib/auth-guards';
import { loadDashStatus } from '../../../../../lib/dash-status';

export const dynamic = 'force-dynamic';

/**
 * The dashboard frame's live lights and waiting counts, polled by an open
 * dashboard. Same rule as its pages: signed in, with Manage Server here. A
 * read, so it doesn't spend the mutation rate limit.
 */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const headers = { 'cache-control': 'no-store' };
  const session = await auth();
  if (!session?.user?.id) return Response.json({ error: 'Sign in.' }, { status: 401, headers });
  if (!getManageableGuilds(session).some((guild) => guild.id === id)) {
    return Response.json({ error: 'Not found.' }, { status: 404, headers });
  }
  return Response.json(await loadDashStatus(id), { headers });
}
