import { AuditLogEvent, Events, type GuildAuditLogsEntry } from 'discord.js';
import { defineEvent } from '../framework/event';
import { deactivateTempBans } from '../lib/cases';
import { handleAuditEntryForAntiNuke } from '../modules/antiNuke';

/**
 * Someone (or another bot) banned or unbanned a member without going through
 * us. That is now the newest decision, so our earlier temp-ban must not end it.
 * Our own bans and unbans are recorded as cases, which does the same thing.
 */
export async function closeTempBansReplacedByHand(
  entry: GuildAuditLogsEntry,
  guildId: string,
  botId: string | undefined,
): Promise<void> {
  const isBanChange =
    entry.action === AuditLogEvent.MemberBanAdd || entry.action === AuditLogEvent.MemberBanRemove;
  if (!isBanChange || !entry.targetId || entry.executorId === botId) return;
  await deactivateTempBans(guildId, entry.targetId, entry.createdAt);
}

// Requires the bot to hold View Audit Log in the guild; Discord simply doesn't
// deliver the event otherwise, so anti-nuke and noticing bans made by hand
// silently need that permission.
export default defineEvent({
  name: Events.GuildAuditLogEntryCreate,
  async execute(ctx, entry, guild) {
    try {
      await handleAuditEntryForAntiNuke(entry, guild, ctx);
    } finally {
      await closeTempBansReplacedByHand(entry, guild.id, ctx.client.user?.id);
    }
  },
});
