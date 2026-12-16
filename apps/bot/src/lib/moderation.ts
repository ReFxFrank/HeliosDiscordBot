import type { EmbedBuilder, GuildMember } from 'discord.js';
import { prisma } from '@refx/database';
import type { EscalationRung, ModerationConfig } from '@refx/shared';
import type { BotContext } from '../framework/context';
import { configuredTextChannel } from './guildChannel';

/** True if the member holds one of the guild's moderation-immune roles. */
export function isImmuneMember(member: GuildMember, immuneRoleIds: string[]): boolean {
  return immuneRoleIds.some((id) => member.roles.cache.has(id));
}

/** Count a member's active WARN cases — the input to the escalation ladder. */
export function activeWarnCount(guildId: string, userId: string): Promise<number> {
  return prisma.moderationCase.count({
    where: { guildId, targetId: userId, type: 'WARN', active: true },
  });
}

/**
 * The escalation rung that fires at EXACTLY `warnCount` active warns, if any.
 * Exact-match (not ≥) so each configured threshold triggers once as warns
 * accrue, instead of re-punishing on every warn past the highest rung.
 */
export function matchEscalation(
  escalation: EscalationRung[],
  warnCount: number,
): EscalationRung | null {
  return escalation.find((rung) => rung.threshold === warnCount) ?? null;
}

/**
 * True when `actor`'s highest role sits strictly above `target`'s. Discord
 * applies this rule when a person bans or kicks by hand; the bot acts with its
 * own (usually higher) role, so without this a junior mod could use the bot to
 * remove senior staff that Discord itself would not let them touch.
 */
export function outranks(actor: GuildMember, target: GuildMember): boolean {
  return actor.roles.highest.comparePositionTo(target.roles.highest) > 0;
}

/** Reply when anti-nuke stops a moderator's ban or kick run through the bot. */
export const ANTI_NUKE_BLOCKED =
  'Anti-nuke stopped this: you’ve banned or kicked too many members in a short time. Staff have been alerted.';

/** What the bot itself is about to do, so it can say up front when it can't. */
export type ModerationAction = 'ban' | 'kick' | 'timeout';

function botCanAct(target: GuildMember, action: ModerationAction): boolean {
  if (action === 'ban') return target.bannable;
  if (action === 'kick') return target.kickable;
  return target.moderatable;
}

/**
 * Validate a moderation target before acting. Returns a user-facing error
 * string, or `null` when the action may proceed. `actionVerb` is interpolated
 * into the self/bot/owner messages (e.g. "warn", "kick", "time out").
 *
 * `actorMember` is the moderator running the command: unless they own the
 * server, their highest role must be above the target's. `botAction`, when
 * given, also checks the bot's own role can reach the target, so the reply is
 * a clear sentence instead of a failed API call.
 */
export function moderationTargetError(params: {
  targetId: string;
  actorId: string;
  actorMember: GuildMember;
  botId: string | undefined;
  guildOwnerId: string;
  targetMember: GuildMember | null;
  immuneRoleIds: string[];
  actionVerb: string;
  botAction?: ModerationAction;
}): string | null {
  const {
    targetId,
    actorId,
    actorMember,
    botId,
    guildOwnerId,
    targetMember,
    immuneRoleIds,
    actionVerb,
    botAction,
  } = params;
  if (targetId === actorId) return `You can’t ${actionVerb} yourself.`;
  if (botId && targetId === botId) return `I can’t ${actionVerb} myself.`;
  if (targetId === guildOwnerId) return `You can’t ${actionVerb} the server owner.`;
  if (!targetMember) return null; // not in the server: no roles to compare
  if (isImmuneMember(targetMember, immuneRoleIds)) {
    return 'That member has a moderation-immune role and can’t be actioned.';
  }
  if (actorId !== guildOwnerId && !outranks(actorMember, targetMember)) {
    return `You can’t ${actionVerb} someone whose highest role is the same as or above yours.`;
  }
  if (botAction && !botCanAct(targetMember, botAction)) {
    return botAction === 'timeout'
      ? `I can’t ${actionVerb} that member. My role needs to be above theirs, and server admins can’t be timed out.`
      : `I can’t ${actionVerb} that member. My role needs to be above theirs in Server Settings → Roles.`;
  }
  return null;
}

/**
 * Post a moderation-case embed to the guild's configured mod-log channel.
 * Best-effort: swallows any failure so logging can never fail a completed
 * moderation action.
 */
export async function postModLog(
  ctx: BotContext,
  guildId: string,
  config: Pick<ModerationConfig, 'modLogChannelId'>,
  embed: EmbedBuilder,
): Promise<void> {
  const channelId = config.modLogChannelId;
  if (!channelId) return;
  try {
    // Resolved inside this guild only: a mod-log id saved from another server
    // must never carry this server's case text (and reasons) over there.
    const channel = await configuredTextChannel(ctx.client, guildId, channelId);
    if (channel) await channel.send({ embeds: [embed] });
  } catch (err) {
    ctx.logger.warn({ err, guildId, channelId }, 'Failed to post mod-log entry');
  }
}
