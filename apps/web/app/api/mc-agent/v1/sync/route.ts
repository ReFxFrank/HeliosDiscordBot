import { prisma } from '@refx/database';
import { homeGuildId } from '../../../../../lib/dashboard-paths';
import { isLegacyHost } from '../../../../../lib/legacy-hosts';
import { agentNotFound, handleAgentRequest } from '../../../../../lib/minecraft-agent';
import { clientIp } from '../../../../../lib/public-rate-limit';
import { getRedis } from '../../../../../lib/redis';
import { hashIp, takeViewerLimit } from '../../../../../lib/viewer-rate-limit';

export const dynamic = 'force-dynamic';

/**
 * The Minecraft server's agent calls here (lib/minecraft-agent.ts). The
 * middleware leaves this path alone, because Next can lose the start of a body
 * that passes through it, so the old overlay-only addresses are turned away here.
 */
export async function POST(request: Request) {
  if (isLegacyHost(request.headers.get('host'))) return agentNotFound();
  return handleAgentRequest(request, {
    db: prisma,
    store: getRedis,
    keyHashes: process.env.MC_AGENT_KEY_SHA256,
    guildId: homeGuildId(),
    now: Date.now,
    countWrongKey: async () => {
      const ip = clientIp(request.headers);
      if (!ip) return;
      await takeViewerLimit(getRedis(), 'mc-agent-ip', hashIp(ip), [{ limit: 20, seconds: 60 }], {
        failClosed: false,
      });
    },
  });
}

/** Opened in a browser it says nothing either, instead of Next's 405. */
export const GET = () => agentNotFound();
