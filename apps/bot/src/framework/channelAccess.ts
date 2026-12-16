import { PermissionFlagsBits, type GuildMember, type GuildTextBasedChannel } from 'discord.js';

/**
 * Whether `member` could post a message in `channel` themselves.
 *
 * Slash commands only need Use Application Commands, which @everyone keeps
 * even in channels where Send Messages is denied (#rules, #announcements). Any
 * command that makes the bot post a member's text in the channel it was run
 * from (/poll, /remind) checks this first, so the bot never becomes a way to
 * post somewhere the member can't.
 *
 * A thread needs Send Messages in Threads rather than Send Messages, and a
 * timed-out member can't post anywhere (discord.js's permissionsFor doesn't
 * account for timeouts, so that's checked separately).
 */
export function memberCanPostIn(
  channel: Pick<GuildTextBasedChannel, 'permissionsFor' | 'isThread'> | null | undefined,
  member: Pick<GuildMember, 'isCommunicationDisabled'> | null | undefined,
): boolean {
  if (!channel || !member) return false;
  if (member.isCommunicationDisabled()) return false;
  const perms = channel.permissionsFor(member as GuildMember);
  if (!perms) return false;
  const send = channel.isThread()
    ? PermissionFlagsBits.SendMessagesInThreads
    : PermissionFlagsBits.SendMessages;
  return perms.has([PermissionFlagsBits.ViewChannel, send]);
}

/** What a member sees when they try to make the bot post where they can't. */
export const CANT_POST_HERE =
  'You can’t send messages in this channel, so I can’t post that here for you. Try it in a channel you can talk in.';
