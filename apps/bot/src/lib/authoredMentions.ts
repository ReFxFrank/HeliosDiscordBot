import {
  PermissionFlagsBits,
  type Guild,
  type GuildTextBasedChannel,
  type MessageMentionOptions,
} from 'discord.js';
import { prisma } from '@refx/database';

/**
 * Pings for text someone wrote on the dashboard (scheduled messages, saved
 * embeds, level-up and leave messages).
 *
 * The client's default is `{ parse: ['users'] }` (see client.ts), so a message
 * never pings @everyone or a role unless its send opts in. The dashboard only
 * needs Manage Server, but the bot usually holds Mention @everyone, so passing
 * that text through unfiltered would let a manager who can't ping @everyone or
 * a locked role do it through the bot. So, for dashboard-written text:
 *
 * - user mentions always ping;
 * - a role pings only when it's written in the text (`<@&id>`) and is either
 *   mentionable by anyone, or the author can mention everything;
 * - @everyone / @here ping only when the author has Mention @everyone in that
 *   channel.
 *
 * Text written by someone who can mention everyone (admins, usually) keeps
 * pinging exactly as it did before the client default existed.
 *
 * Pings are judged on the TEMPLATE as it was written, never on the text after
 * placeholders are filled in: a server name, username or tag is chosen by
 * someone else, and one called "@everyone" or "<@&id>" must not ping through
 * an admin's level-up or leave message. The result is a whitelist (the roles
 * written in the template, and @everyone only when the template itself says
 * @everyone or @here), so whatever a placeholder adds pings nothing beyond
 * what the author wrote. Placeholder values that aren't meant to ping are
 * best defused as well: see {@link neutralizeMentions}.
 */

const ROLE_MENTION_RE = /<@&(\d{17,20})>/g;
const EVERYONE_MENTION_RE = /@(everyone|here)/;
const PRIVILEGED_MENTION_RE = /@everyone|@here|<@&\d{17,20}>/;

export function authoredAllowedMentions(
  template: string,
  opts: { authorCanMentionEveryone: boolean; isRoleMentionable: (roleId: string) => boolean },
): MessageMentionOptions {
  const roles = [...new Set([...template.matchAll(ROLE_MENTION_RE)].map((match) => match[1]!))]
    .filter((roleId) => opts.authorCanMentionEveryone || opts.isRoleMentionable(roleId))
    .slice(0, 100); // Discord's cap on an allowed-mentions list
  // 'everyone' covers @here too. Only when the author wrote one of them: a
  // template that pings a role must not let a filled-in name ping @everyone.
  const everyone = opts.authorCanMentionEveryone && EVERYONE_MENTION_RE.test(template);
  return {
    parse: everyone ? ['users', 'everyone'] : ['users'],
    roles,
  };
}

/** True when the text tries to ping @everyone, @here or a role. */
export function writesPrivilegedMention(content: string): boolean {
  return PRIVILEGED_MENTION_RE.test(content);
}

/**
 * Make a value safe to drop into a message: a zero-width space after every
 * `@` stops it forming @everyone, @here or a <@id> / <@&id> mention, and it
 * still reads the same. For placeholder values someone other than the
 * template's author controls (server name, username, tag); `{user}` itself is
 * a deliberate user mention and stays as it is.
 */
export function neutralizeMentions(value: string): string {
  return value.replaceAll('@', '@\u200b');
}

/**
 * Allowed mentions for a dashboard-written `template` posted in `channel`,
 * judged by the author's own permissions there as of now (an author who has
 * left the server can't mention @everyone any more). Pass the template as it
 * was saved (config.levelUpMessage, config.leaveMessage), not the rendered
 * text, so a placeholder can't add a ping. Text with no role/everyone ping in
 * it needs no lookup at all, so `author` may be a lazy lookup.
 */
export async function allowedMentionsForAuthor(
  guild: Guild,
  channel: GuildTextBasedChannel,
  template: string,
  author: string | null | undefined | (() => Promise<string | null>),
): Promise<MessageMentionOptions> {
  if (!writesPrivilegedMention(template)) return { parse: ['users'] };
  const authorId = typeof author === 'function' ? await author() : author;
  const authorMember = authorId
    ? (guild.members.cache.get(authorId) ?? (await guild.members.fetch(authorId).catch(() => null)))
    : null;
  const authorCanMentionEveryone = Boolean(
    authorMember && channel.permissionsFor(authorMember)?.has(PermissionFlagsBits.MentionEveryone),
  );
  return authoredAllowedMentions(template, {
    authorCanMentionEveryone,
    isRoleMentionable: (roleId) => guild.roles.cache.get(roleId)?.mentionable ?? false,
  });
}

/** Who last saved a module's settings on the dashboard (the author of its templates). */
export async function moduleConfigAuthor(
  guildId: string,
  module: 'WELCOME' | 'LEVELING',
): Promise<string | null> {
  const row = await prisma.guildModuleConfig
    .findUnique({ where: { guildId_module: { guildId, module } }, select: { updatedBy: true } })
    .catch(() => null);
  return row?.updatedBy ?? null;
}
