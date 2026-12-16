import {
  AuditLogEvent,
  PermissionFlagsBits,
  type Guild,
  type GuildAuditLogsEntry,
} from 'discord.js';
import type { AntiNukeConfig } from '@refx/shared';
import { brandedEmbed } from '../lib/embeds';
import { sendLog } from '../lib/logging';
import { createModerationCase } from '../lib/cases';
import type { BotContext } from '../framework/context';

/**
 * Anti-nuke (§8): watches audit-log entries (always delivered on the guild's
 * own shard) and counts destructive actions PER ACTOR in a rolling window. A
 * compromised or rogue mod that mass-bans / mass-deletes trips a threshold and
 * gets sanctioned (roles stripped by default) with an alert to staff.
 *
 * The guild owner and this bot are always exempt: the owner can't be
 * meaningfully sanctioned, and the bot's own raid actions must never trip it.
 * Bans and kicks a moderator makes through the bot's commands are counted
 * against that moderator instead, via recordProxiedAction.
 * State is per-shard and in-memory — a restart forgets counts, which only
 * means a nuker gets a fresh window, never a false positive.
 */

export type AntiNukeBucket = 'banKick' | 'channelDelete' | 'roleDelete';
type Bucket = AntiNukeBucket;

const WATCHED: Partial<Record<number, Bucket>> = {
  [AuditLogEvent.MemberBanAdd]: 'banKick',
  [AuditLogEvent.MemberKick]: 'banKick',
  [AuditLogEvent.ChannelDelete]: 'channelDelete',
  [AuditLogEvent.RoleDelete]: 'roleDelete',
};

const THRESHOLD_KEY: Record<
  Bucket,
  keyof Pick<AntiNukeConfig, 'banKickThreshold' | 'channelDeleteThreshold' | 'roleDeleteThreshold'>
> = {
  banKick: 'banKickThreshold',
  channelDelete: 'channelDeleteThreshold',
  roleDelete: 'roleDeleteThreshold',
};

const BUCKET_LABEL: Record<Bucket, string> = {
  banKick: 'bans/kicks',
  channelDelete: 'channel deletions',
  roleDelete: 'role deletions',
};

/** `${guildId}:${userId}:${bucket}` → action timestamps within the window. */
const windows = new Map<string, number[]>();
/** `${guildId}:${userId}` → ms until which this actor is already sanctioned (dedupe). */
const sanctionedUntil = new Map<string, number>();

export async function handleAuditEntryForAntiNuke(
  entry: GuildAuditLogsEntry,
  guild: Guild,
  ctx: BotContext,
): Promise<void> {
  const bucket = WATCHED[entry.action];
  if (!bucket || !entry.executorId) return;

  if (!(await ctx.config.isEnabled(guild.id, 'AUTOMOD'))) return;
  const { antiNuke } = await ctx.config.getConfig(guild.id, 'AUTOMOD');
  if (!antiNuke.enabled) return;

  const executorId = entry.executorId;
  // The bot's own entries are skipped here: bans and kicks run through the
  // bot's commands are counted against the moderator who ran them instead
  // (recordProxiedAction), and the bot's raid actions must never trip this.
  if (executorId === ctx.client.user?.id) return;
  await countAndSanction(guild, executorId, bucket, antiNuke, ctx, false);
}

/**
 * Count a ban or kick a moderator is about to make THROUGH the bot (/ban,
 * /kick, a warn escalation). Discord's audit log names the bot as the one who
 * did it, so without this a rogue or hijacked mod account could run /ban in a
 * loop and anti-nuke would never notice.
 *
 * Treated exactly like the same moderator banning natively: bot-run and native
 * bans share one count, the action that reaches the threshold still goes
 * through (a native one already has), and the moderator gets the configured
 * sanction and alert once. Call it before acting. Returns false only while the
 * moderator is already sanctioned in this window: the caller must then refuse,
 * just as a moderator whose roles were stripped could no longer ban in Discord.
 */
export async function recordProxiedAction(
  guild: Guild,
  actorId: string,
  bucket: Bucket,
  ctx: BotContext,
): Promise<boolean> {
  if (!(await ctx.config.isEnabled(guild.id, 'AUTOMOD'))) return true;
  const { antiNuke } = await ctx.config.getConfig(guild.id, 'AUTOMOD');
  if (!antiNuke.enabled) return true;
  return (await countAndSanction(guild, actorId, bucket, antiNuke, ctx, true)) !== 'blocked';
}

/**
 * Pure counting step, shared by native and bot-run actions: push `now` into
 * the actor's window and say whether it has reached the threshold.
 */
export function tallyAction(
  key: string,
  now: number,
  windowSeconds: number,
  threshold: number,
): { count: number; tripped: boolean } {
  const cutoff = now - windowSeconds * 1000;
  const stamps = [...(windows.get(key) ?? []).filter((ts) => ts > cutoff), now];
  windows.set(key, stamps);
  return { count: stamps.length, tripped: stamps.length >= threshold };
}

/** Test hook: forget every window and sanction (state is in-memory per shard). */
export function resetAntiNukeState(): void {
  windows.clear();
  sanctionedUntil.clear();
}

/**
 * Count one action by `executorId` and sanction them if it crosses the
 * threshold. Returns 'blocked' when they were already sanctioned in this
 * window before this action, 'tripped' when this action crossed the threshold
 * (they have just been sanctioned), otherwise 'ok'.
 */
async function countAndSanction(
  guild: Guild,
  executorId: string,
  bucket: Bucket,
  antiNuke: AntiNukeConfig,
  ctx: BotContext,
  proxied: boolean,
): Promise<'ok' | 'tripped' | 'blocked'> {
  if (executorId === guild.ownerId || antiNuke.exemptUserIds.includes(executorId)) return 'ok';

  const now = Date.now();
  const key = `${guild.id}:${executorId}:${bucket}`;
  const { count, tripped } = tallyAction(
    key,
    now,
    antiNuke.windowSeconds,
    antiNuke[THRESHOLD_KEY[bucket]],
  );
  // Already sanctioned in this window: still over the limit, but don't
  // sanction (or alert) again for every extra action.
  const dedupeKey = `${guild.id}:${executorId}`;
  if (now < (sanctionedUntil.get(dedupeKey) ?? 0)) return 'blocked';
  if (!tripped) return 'ok';

  // Threshold crossed — sanction once per window, not once per extra action.
  sanctionedUntil.set(dedupeKey, now + antiNuke.windowSeconds * 1000);
  windows.delete(key);

  const reason = `Anti-nuke: ${count} ${BUCKET_LABEL[bucket]} in ${antiNuke.windowSeconds}s`;
  const member = await guild.members.fetch(executorId).catch(() => null);

  let outcome = 'alert only (member not found)';
  try {
    if (antiNuke.action === 'ban') {
      if (
        member ? member.bannable : guild.members.me?.permissions.has(PermissionFlagsBits.BanMembers)
      ) {
        await guild.members.ban(executorId, { reason, deleteMessageSeconds: 0 });
        outcome = 'banned';
        await createModerationCase({
          guildId: guild.id,
          type: 'BAN',
          targetId: executorId,
          moderatorId: ctx.client.user?.id ?? 'system',
          reason,
        });
      } else {
        outcome = 'alert only (cannot ban — check role position)';
      }
    } else if (antiNuke.action === 'kick' && member) {
      if (member.kickable) {
        await member.kick(reason);
        outcome = 'kicked';
        await createModerationCase({
          guildId: guild.id,
          type: 'KICK',
          targetId: executorId,
          moderatorId: ctx.client.user?.id ?? 'system',
          reason,
        });
      } else {
        outcome = 'alert only (cannot kick — check role position)';
      }
    } else if (member) {
      // strip-roles (default): remove every role the bot can manage so the
      // account loses its permissions but stays for investigation.
      const removable = member.roles.cache.filter(
        (role) => role.editable && role.id !== guild.roles.everyone.id,
      );
      if (removable.size > 0) {
        await member.roles.remove(removable, reason);
        outcome = `stripped ${removable.size} role${removable.size === 1 ? '' : 's'}`;
      } else {
        outcome = 'alert only (no removable roles — check role position)';
      }
      await createModerationCase({
        guildId: guild.id,
        type: 'NOTE',
        targetId: executorId,
        moderatorId: ctx.client.user?.id ?? 'system',
        reason: `${reason} — ${outcome}`,
      });
    }
  } catch (err) {
    ctx.logger.warn({ err, guildId: guild.id, executorId }, 'Anti-nuke sanction failed');
    outcome = 'alert only (sanction failed)';
  }

  const embed = brandedEmbed({
    kind: 'danger',
    title: '🚨 Anti-nuke triggered',
  }).setDescription(
    [
      `**Account:** <@${executorId}> (\`${executorId}\`)`,
      `**Tripped:** ${count} ${BUCKET_LABEL[bucket]} in ${antiNuke.windowSeconds}s${proxied ? ' (including bans/kicks run through my moderation commands; I’ll refuse their bans and kicks for the rest of the window)' : ''}`,
      `**Action taken:** ${outcome}`,
      '',
      'If this account is compromised, secure it before restoring any roles.',
    ].join('\n'),
  );
  if (antiNuke.alertChannelId) {
    const channel =
      guild.channels.cache.get(antiNuke.alertChannelId) ??
      (await guild.channels.fetch(antiNuke.alertChannelId).catch(() => null));
    if (channel?.isTextBased() && !channel.isDMBased()) {
      await channel.send({ embeds: [embed] }).catch(() => undefined);
      return 'tripped';
    }
  }
  await sendLog(ctx, guild.id, 'member', embed, { userId: executorId });
  return 'tripped';
}
