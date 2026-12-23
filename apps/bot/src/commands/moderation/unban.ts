import { MessageFlags, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import { brandedEmbed, errorEmbed } from '../../lib/embeds';
import { RequireBotPermissions, RequireGuild, RequireUserPermissions } from '../../lib/permissions';
import { createModerationCase } from '../../lib/cases';
import { postModLog } from '../../lib/moderation';
import { tempBanJobId } from '../../services/jobs';
import type { Command } from '../../framework/command';

const command: Command = {
  data: new SlashCommandBuilder()
    .setName('unban')
    .setDescription('Lift a ban by user ID.')
    .addStringOption((o) =>
      o.setName('user_id').setDescription('The ID of the banned user').setRequired(true),
    )
    .addStringOption((o) => o.setName('reason').setDescription('Reason for the unban')),
  preconditions: [
    RequireGuild,
    RequireUserPermissions(PermissionFlagsBits.BanMembers),
    RequireBotPermissions(PermissionFlagsBits.BanMembers),
  ],
  async execute(interaction, ctx) {
    if (!interaction.inCachedGuild()) return;

    const userId = interaction.options.getString('user_id', true).trim();
    const reason = interaction.options.getString('reason') ?? 'No reason provided';

    if (!/^\d{17,20}$/.test(userId)) {
      await interaction.reply({
        embeds: [errorEmbed('That doesn’t look like a valid user ID.')],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    await interaction.deferReply();

    try {
      await interaction.guild.bans.remove(userId, `${reason} — by ${interaction.user.tag}`);
    } catch {
      await interaction.editReply({
        embeds: [errorEmbed('That user isn’t banned, or the ID is wrong.')],
      });
      return;
    }

    // Recording the unban also closes the temp-ban case(s).
    const moderationCase = await createModerationCase({
      guildId: interaction.guildId,
      type: 'UNBAN',
      targetId: userId,
      moderatorId: interaction.user.id,
      reason,
    });
    // Tidying only: a leftover auto-unban checks that record before acting.
    await ctx.jobs
      .cancelTempAction(tempBanJobId(interaction.guildId, userId))
      .catch(() => undefined);

    const embed = brandedEmbed({
      kind: 'success',
      title: `Case #${moderationCase.caseNumber} · Unban`,
      description: `**User:** \`${userId}\`\n**Moderator:** ${interaction.user.tag}\n**Reason:** ${reason}`,
    });

    await interaction.editReply({ embeds: [embed] });
    const config = await ctx.config.getConfig(interaction.guildId, 'MODERATION');
    await postModLog(ctx, interaction.guildId, config, embed);
  },
};

export default command;
