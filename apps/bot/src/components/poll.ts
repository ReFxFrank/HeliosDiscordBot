import { MessageFlags, escapeMarkdown } from 'discord.js';
import { prisma } from '@refx/database';
import { defineComponent } from '../framework/component';
import { POLL_LETTERS, castVote, renderPoll } from '../modules/polls';

/** The vote buttons of polls (/poll) and game votes (/vote). */
export default defineComponent({
  module: 'poll',
  requiresModule: 'POLLS',
  async handle(interaction, parsed, _ctx) {
    // Modals route through this registry too; this module only owns components.
    if (interaction.isModalSubmit()) return;
    if (parsed.action !== 'vote' || !interaction.inCachedGuild()) return;
    const pollId = parsed.args[0];
    const optionIndex = Number(parsed.args[1]);
    if (!pollId || !Number.isInteger(optionIndex)) return;

    const poll = await castVote({
      pollId,
      // The button came from a message in this guild, but never trust the id alone.
      guildId: interaction.guildId,
      userId: interaction.user.id,
      optionIndex,
    });
    if (!poll) {
      await interaction.reply({ content: 'Voting has closed.', flags: MessageFlags.Ephemeral });
      return;
    }
    const choice = `**${escapeMarkdown((poll.options as string[])[optionIndex] ?? '')}**`;
    await interaction.reply({
      content:
        poll.kind === 'vote'
          ? `You voted for ${choice}. Tap another game to change it.`
          : `Voted for ${POLL_LETTERS[optionIndex]} ${choice}.`,
      flags: MessageFlags.Ephemeral,
      allowedMentions: { parse: [] },
    });

    const now = await prisma.poll.findUnique({
      where: { id: pollId },
      include: { votes: { select: { optionIndex: true } } },
    });
    // Closed in the meantime: the final result is on its way, don't undo it.
    if (!now || now.ended) return;
    await interaction.message.edit(renderPoll(now, now.votes)).catch(() => undefined);
  },
});
