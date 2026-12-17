import { prisma } from '@refx/database';
import { twitchChatConfigSchema, type TwitchChatConfig } from '@refx/shared';
import { withoutDeckDevices } from './deck-device-config';

/**
 * The guild and Twitch chat config behind a public channel page (/commands,
 * /emotes). Null (→ 404) for a malformed id, an unknown guild, Twitch chat
 * switched off, or no channel set.
 */
export async function loadPublicChannel(guildId: string): Promise<{
  guild: { id: string; name: string | null; icon: string | null };
  config: TwitchChatConfig;
  channel: string;
} | null> {
  if (!/^\d{17,20}$/.test(guildId)) return null;
  const [guild, row] = await Promise.all([
    prisma.guild.findUnique({ where: { id: guildId }, select: { id: true, name: true, icon: true } }),
    prisma.guildModuleConfig.findUnique({
      where: { guildId_module: { guildId, module: 'TWITCH_CHAT' } },
      select: { config: true, enabled: true },
    }),
  ]);
  if (!guild || !row?.enabled) return null;
  const parsed = twitchChatConfigSchema.safeParse(row.config ?? {});
  if (!parsed.success || !parsed.data.channel) return null;
  // Public pages never see the Frog Deck devices (their nonces make the device links).
  return { guild, config: withoutDeckDevices(parsed.data), channel: parsed.data.channel };
}
