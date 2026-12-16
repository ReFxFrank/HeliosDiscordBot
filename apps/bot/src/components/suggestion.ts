import { MessageFlags } from 'discord.js';
import { prisma } from '@refx/database';
import { defineComponent } from '../framework/component';
import { voteSuggestion } from '../modules/suggestions';

export default defineComponent({
  module: 'suggestion',
  requiresModule: 'SUGGESTIONS',
  async handle(interaction, parsed, ctx) {
    // Modals route through this registry too; this module only owns components.
    if (interaction.isModalSubmit()) return;
    if (!interaction.inCachedGuild()) return;
    const id = parsed.args[0];
    const value = parsed.action === 'up' ? 1 : parsed.action === 'down' ? -1 : 0;
    if (!id || value === 0) return;

    const suggestion = await prisma.suggestion.findUnique({
      where: { id },
      select: { id: true, guildId: true },
    });
    // The button came from a message in this guild, but never trust the id alone.
    if (!suggestion || suggestion.guildId !== interaction.guildId) {
      await interaction.reply({
        content: 'This suggestion no longer exists.',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    await interaction.reply({
      content: value > 0 ? '👍 Voted up.' : '👎 Voted down.',
      flags: MessageFlags.Ephemeral,
    });
    await voteSuggestion(id, interaction.user.id, value, {
      client: ctx.client,
      logger: ctx.logger,
    });
  },
});
