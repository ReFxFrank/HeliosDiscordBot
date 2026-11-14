import { Events } from 'discord.js';
import { defineEvent } from '../framework/event';
import { scheduleMemberCountSync } from '../lib/guildSync';
import { handleMemberJoin } from '../modules/welcome';
import { handleInviteJoin } from '../modules/inviteTracking';
import { handleRaidJoin } from '../modules/raid';
import { handleVerificationJoin } from '../modules/verification';
import { handleJobRolesJoin } from '../modules/jobRoles';
import { evaluateAchievements } from '../modules/achievements';
import { brandedEmbed } from '../lib/embeds';
import { sendLog } from '../lib/logging';
import { recordMemberFlowInsight } from '../lib/insights';

export default defineEvent({
  name: Events.GuildMemberAdd,
  async execute(ctx, member) {
    scheduleMemberCountSync(member.guild);
    recordMemberFlowInsight(ctx.redis, member.guild.id, 'joins');

    if (await ctx.config.isEnabled(member.guild.id, 'AUTOMOD')) {
      // Raid protection runs before anything else — a member we just kicked or
      // banned should never be greeted, given roles, or logged as a join.
      const sanctioned = await handleRaidJoin(member, ctx).catch((err: unknown) => {
        ctx.logger.error({ err, guildId: member.guild.id }, 'Raid-join handling failed');
        return false;
      });
      if (sanctioned) return;
    }

    // Verification gate role (self-gates on the VERIFICATION module).
    await handleVerificationJoin(member, ctx).catch((err: unknown) =>
      ctx.logger.error({ err, guildId: member.guild.id }, 'Verification-join handling failed'),
    );

    // Department and rank roles from the member's in-game jobs (JOB_ROLES).
    await handleJobRolesJoin(member, ctx).catch((err: unknown) =>
      ctx.logger.error({ err, guildId: member.guild.id }, 'Job-roles join handling failed'),
    );

    // Resolve the inviter first (diff invites promptly to minimize races), but
    // isolate its failures — a transient DB error here must never suppress the
    // welcome message, autoroles, or the join log below.
    const inviterId = await handleInviteJoin(member, ctx.logger).catch((err: unknown) => {
      ctx.logger.error({ err, guildId: member.guild.id }, 'Invite-join handling failed');
      return null;
    });
    // Credit the inviter's "invite members" achievements once attribution lands.
    if (inviterId && (await ctx.config.isEnabled(member.guild.id, 'ACHIEVEMENTS'))) {
      await evaluateAchievements(member.guild.id, inviterId, ctx).catch(() => undefined);
    }
    await handleMemberJoin(member, ctx);

    const embed = brandedEmbed({ kind: 'success', title: 'Member joined' })
      .setDescription(`<@${member.id}> (\`${member.user.tag}\`)`)
      .addFields({
        name: 'Account created',
        value: `<t:${Math.floor(member.user.createdTimestamp / 1000)}:R>`,
      });
    await sendLog(ctx, member.guild.id, 'member', embed, { userId: member.id });
  },
});
