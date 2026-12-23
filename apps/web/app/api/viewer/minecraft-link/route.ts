import { prisma } from '@refx/database';
import { homeGuildId } from '../../../../lib/dashboard-paths';
import { readLink } from '../../../../lib/minecraft-link-store';
import { clientIp, countPublicView } from '../../../../lib/public-rate-limit';
import { getRedis } from '../../../../lib/redis';
import { readViewer } from '../../../../lib/viewer-session';

export const dynamic = 'force-dynamic';

const HEADERS = { 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } as const;
/** An open card asks 20 times a minute, for the ten minutes its code works. */
const ASKS_PER_MINUTE = 120;

/**
 * Whether the signed-in viewer's Minecraft player is linked by now: their own
 * link and nothing else (no code either). Asked every 3 seconds by the card on
 * /rewards/me while it shows a code.
 */
export async function GET(request: Request): Promise<Response> {
  const ip = clientIp(request.headers);
  if (!(await countPublicView(getRedis(), 'minecraft-link', ip, ASKS_PER_MINUTE))) {
    return new Response(null, { status: 429, headers: { ...HEADERS, 'retry-after': '60' } });
  }
  const guildId = homeGuildId();
  if (!guildId) return new Response(null, { status: 404, headers: HEADERS });
  const viewer = await readViewer(guildId);
  if (!viewer) return new Response(null, { status: 401, headers: HEADERS });
  try {
    const player = await readLink({ db: prisma, guildId }, viewer.sub);
    return Response.json({ player }, { headers: HEADERS });
  } catch (error) {
    console.error('[minecraft link] not read', error instanceof Error ? error.message : error);
    return new Response(null, { status: 503, headers: HEADERS });
  }
}
