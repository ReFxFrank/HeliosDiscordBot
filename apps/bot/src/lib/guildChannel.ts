import type { Client, Guild, GuildBasedChannel, GuildTextBasedChannel } from 'discord.js';

/**
 * Resolve a channel id that came from a guild's saved settings, strictly
 * inside that guild.
 *
 * Why not `client.channels.fetch(id)`: that looks the id up across EVERY
 * server the bot is in, so a manager of one server could save a channel id
 * from another server and have the bot post there under its own name. Going
 * through `guild.channels` (and re-checking `guildId`, in case a cache ever
 * hands back a stray channel) keeps each server's settings inside that server.
 *
 * Every bot path that posts to a configured channel should use these helpers.
 */

/** A channel of `guild` with this id, or null (missing, deleted, or another server's). */
export async function guildChannel(
  guild: Guild,
  channelId: string | null | undefined,
): Promise<GuildBasedChannel | null> {
  if (!channelId) return null;
  const channel =
    guild.channels.cache.get(channelId) ??
    // guild.channels.fetch refuses ids that belong to another guild; the catch
    // turns that (and "unknown channel") into a plain "not here".
    (await guild.channels.fetch(channelId).catch(() => null));
  if (!channel || channel.guildId !== guild.id) return null;
  return channel;
}

/** Like {@link guildChannel}, but only a channel the bot can send messages to. */
export async function guildTextChannel(
  guild: Guild,
  channelId: string | null | undefined,
): Promise<GuildTextBasedChannel | null> {
  const channel = await guildChannel(guild, channelId);
  return channel?.isTextBased() ? channel : null;
}

/**
 * For code that only has the client and a guild id (jobs, live commands): find
 * the guild first, then the channel inside it. A guild the bot isn't in gives
 * null, never a channel from somewhere else.
 */
export async function configuredTextChannel(
  client: Client,
  guildId: string,
  channelId: string | null | undefined,
): Promise<GuildTextBasedChannel | null> {
  if (!channelId) return null;
  const guild = client.guilds.cache.get(guildId);
  if (!guild) return null;
  return guildTextChannel(guild, channelId);
}
