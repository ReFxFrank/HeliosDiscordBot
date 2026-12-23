import type { PrismaClient } from '@refx/database';
import type { TwitchChatConfig } from '@refx/shared';
import { homeGuildId } from './dashboard-paths';
import { agentKeyHashes } from './minecraft-agent';
import type { LinkCard } from './minecraft-link';
import { readLink, readLinkCode, type LinkStore } from './minecraft-link-store';

/**
 * Whether viewers of this server can link their Minecraft player: it is the
 * game server's own Discord server, something counts watch time (loyalty
 * points), and there is a game server to answer the codes.
 */
export function minecraftLinkOpen(
  guildId: string,
  config: TwitchChatConfig,
  env: Record<string, string | undefined> = process.env,
): boolean {
  return (
    guildId === homeGuildId(env) &&
    config.points.enabled &&
    agentKeyHashes(env.MC_AGENT_KEY_SHA256).length > 0
  );
}

/** What the card on /rewards/me starts with. Never throws. */
export async function loadLinkCard(
  deps: { db: PrismaClient; store: LinkStore; guildId: string },
  twitchUserId: string,
  now = Date.now(),
): Promise<LinkCard> {
  try {
    const player = await readLink(deps, twitchUserId);
    if (player) return { player, code: null, unreadable: false };
  } catch (error) {
    console.error('[minecraft link] not read', error instanceof Error ? error.message : error);
    return { player: null, code: null, unreadable: true };
  }
  // Without Redis there is just no old code to show; asking for one says what's wrong.
  const code = await readLinkCode(deps, twitchUserId, now).catch(() => null);
  return { player: null, code, unreadable: false };
}
