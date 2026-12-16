/**
 * Which of the requested channel ids the dashboard may delete for a guild.
 *
 * Why this exists: the delete used to send whatever ids it was given straight
 * to Discord with the bot token. Anyone who could manage ANY server could pass
 * channel ids from another server the bot is in, or a crafted "id" like
 * `../guilds/<id>/members/<user>` that the URL parser turns into a different
 * Discord DELETE (kick, role delete, unban…). Now every id must be a plain
 * Discord id AND one of the guild's own channels, or nothing is deleted.
 */

const SNOWFLAKE = /^\d{17,20}$/;

/** Hard cap per call so a runaway selection can't try to nuke thousands. */
export const MAX_CHANNELS_PER_CALL = 50;

export type ChannelPick = { ok: true; ids: string[] } | { ok: false; error: string };

export function pickDeletableChannels(
  requested: unknown,
  guildChannelIds: ReadonlySet<string>,
): ChannelPick {
  if (!Array.isArray(requested)) return { ok: false, error: 'No channels selected.' };
  const ids = [...new Set(requested.filter((id) => id !== '' && id != null))];
  if (ids.length === 0) return { ok: false, error: 'No channels selected.' };
  if (ids.length > MAX_CHANNELS_PER_CALL) {
    return { ok: false, error: `Pick ${MAX_CHANNELS_PER_CALL} channels or fewer at a time.` };
  }
  if (!ids.every((id): id is string => typeof id === 'string' && SNOWFLAKE.test(id))) {
    return { ok: false, error: 'That doesn’t look like a channel. Refresh the page and try again.' };
  }
  if (!ids.every((id) => guildChannelIds.has(id))) {
    return {
      ok: false,
      error: 'Some of those channels aren’t in this server (any more). Refresh the page and try again.',
    };
  }
  return { ok: true, ids };
}
