import { prisma, verifyOverlayLinkKey } from '@refx/database';
import { overlayCounterName } from '../../../../lib/counter-overlay';

export const dynamic = 'force-dynamic';

/**
 * The OBS counter overlay's API (the link's secret key is the only auth).
 * GET ?name=deaths → { name, value }.
 */
export async function GET(request: Request, { params }: { params: Promise<{ key: string }> }) {
  const guildId = await verifyOverlayLinkKey((await params).key, 'counters');
  if (!guildId) return Response.json({ error: 'Not found' }, { status: 404 });
  const name = overlayCounterName(new URL(request.url).searchParams.get('name') ?? '');
  if (!name) return Response.json({ error: 'Add ?name=<counter>' }, { status: 400 });
  const row = await prisma.twitchCounter.findUnique({
    where: { guildId_name: { guildId, name } },
    select: { value: true },
  });
  return Response.json(
    { name, value: row?.value ?? 0 },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
