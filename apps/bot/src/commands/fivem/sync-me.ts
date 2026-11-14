import { FEATURES } from '@refx/shared';
import { MessageFlags, SlashCommandBuilder } from 'discord.js';
import { brandedEmbed, errorEmbed } from '../../lib/embeds';
import { Cooldown, RequireGuild } from '../../lib/permissions';
import { syncMemberJobRoles } from '../../modules/jobRoles';
import type { Command } from '../../framework/command';

/** Re-check your department and rank roles against your in-game jobs now. */
const command: Command = {
  data: new SlashCommandBuilder()
    .setName('sync-me')
    .setDescription('Update your Verified, department and rank roles from your in-game jobs.'),
  module: 'JOB_ROLES',
  available: () => FEATURES.fivem,
  preconditions: [RequireGuild, Cooldown(30)],
  async execute(interaction, ctx) {
    if (!interaction.inCachedGuild()) return;
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const result = await syncMemberJobRoles(interaction.member, ctx).catch(() => null);
    if (!result) {
      await interaction.editReply({
        embeds: [errorEmbed('Something went wrong updating your roles. Try again in a minute.')],
      });
      return;
    }
    if (result.status === 'off') {
      await interaction.editReply({
        embeds: [errorEmbed('Game job roles aren’t switched on in this server.')],
      });
      return;
    }
    if (result.status === 'unlinked') {
      await interaction.editReply({
        embeds: [
          brandedEmbed({
            kind: 'warning',
            title: 'No linked game account yet',
            description:
              'We couldn’t find a ReFx account linked to your Discord.\n\n' +
              '1. Open the Discord desktop app, then join the city once so your Discord is linked.\n' +
              '2. Come back here and run **/sync-me** again.\n\n' +
              'Your roles also update by themselves whenever your job changes in the city.',
          }),
        ],
      });
      return;
    }
    const changes = result.added + result.removed;
    await interaction.editReply({
      embeds: [
        brandedEmbed({
          kind: 'success',
          title: 'Roles up to date',
          description:
            changes > 0
              ? `Updated your roles (${result.added} added, ${result.removed} removed) to match your in-game jobs.`
              : 'Your roles already match your in-game jobs.',
        }),
      ],
    });
  },
};

export default command;
