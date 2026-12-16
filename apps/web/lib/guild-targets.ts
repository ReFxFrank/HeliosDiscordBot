/**
 * Fresh reads from Discord (bot token) for checking ids saved from the
 * dashboard; the rules themselves live in guild-target-rules.ts (pure, so the
 * bot's tests can check both sides use the same list). Server-only: never
 * import this from a client file. When Discord can't be reached a reader
 * returns null and the caller skips that check rather than blocking a save.
 */

import type { ActorInfo, GuildChannelInfo, GuildRoleInfo } from './guild-target-rules';

export * from './guild-target-rules';

const DISCORD_API = 'https://discord.com/api/v10';

async function botGet(path: string): Promise<unknown> {
  const token = process.env.DISCORD_TOKEN;
  if (!token) return null;
  try {
    const response = await fetch(`${DISCORD_API}${path}`, {
      headers: { Authorization: `Bot ${token}` },
      cache: 'no-store',
    });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}

/** Every channel of the guild, or null when Discord couldn't be asked. */
export async function fetchGuildChannelIds(guildId: string): Promise<GuildChannelInfo[] | null> {
  const data = await botGet(`/guilds/${guildId}/channels`);
  if (!Array.isArray(data)) return null;
  return (data as { id: string }[]).map((channel) => ({ id: channel.id }));
}

/** Every role of the guild with its permissions, or null when Discord couldn't be asked. */
export async function fetchGuildRoleInfo(guildId: string): Promise<GuildRoleInfo[] | null> {
  const data = await botGet(`/guilds/${guildId}/roles`);
  if (!Array.isArray(data)) return null;
  return (data as GuildRoleInfo[]).map((role) => ({
    id: role.id,
    name: role.name,
    position: role.position,
    managed: role.managed,
    permissions: role.permissions,
  }));
}

/** The saving user's roles and the guild's owner, or null when unavailable. */
export async function fetchActorInfo(guildId: string, userId: string): Promise<ActorInfo | null> {
  const [guild, member] = await Promise.all([
    botGet(`/guilds/${guildId}`),
    botGet(`/guilds/${guildId}/members/${userId}`),
  ]);
  const ownerId = (guild as { owner_id?: unknown } | null)?.owner_id;
  const roleIds = (member as { roles?: unknown } | null)?.roles;
  if (typeof ownerId !== 'string' || !Array.isArray(roleIds)) return null;
  return { userId, ownerId, roleIds: roleIds.filter((id): id is string => typeof id === 'string') };
}
