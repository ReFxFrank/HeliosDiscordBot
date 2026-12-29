import { MessageFlags, SlashCommandBuilder } from 'discord.js';
import { QUEUE_NAMES } from '@refx/jobs';
import { prisma } from '@refx/database';
import { errorEmbed, successEmbed } from '../../lib/embeds';
import { RequireModRole } from '../../lib/permissions';
import { formatDuration } from '../../lib/parsing';
import { pollJobId } from '../../services/jobs';
import { endPoll } from '../../modules/polls';
import { buildVoteModal, voteResultLine } from '../../modules/gameVotes';
import type { Command } from '../../framework/command';

const DEFAULT_HOURS = 24;

const openVotes = (guildId: string) =>
  prisma.poll.findMany({
    where: { guildId, kind: 'vote', ended: false },
    orderBy: { createdAt: 'desc' },
    select: { id: true, question: true, createdAt: true },
    take: 25,
  });

/**
 * Game votes, run by the streamer, admins and mods. The command stays visible
 * to everyone, because a mod role set on the dashboard needn't carry any
 * Discord permission to hide it by; RequireModRole is what keeps others out.
 */
const command: Command = {
  data: new SlashCommandBuilder()
    .setName('vote')
    .setDescription('Let the server vote on which game to play (mods).')
    .addSubcommand((s) =>
      s.setName('start').setDescription('Start a game vote in this channel (mods).'),
    )
    .addSubcommand((s) =>
      s
        .setName('end')
        .setDescription('Close a game vote now and show the winner (mods).')
        .addStringOption((o) =>
          o
            .setName('vote')
            .setDescription('Which vote, if more than one is open')
            .setAutocomplete(true),
        ),
    ),
  module: 'POLLS',
  preconditions: [RequireModRole],

  async autocomplete(interaction) {
    if (!interaction.inCachedGuild()) return;
    const typed = interaction.options.getFocused().toLowerCase();
    const open = await openVotes(interaction.guildId);
    await interaction.respond(
      open
        .filter((vote) => vote.question.toLowerCase().includes(typed))
        .map((vote) => ({ name: vote.question.slice(0, 100), value: vote.id })),
    );
  },

  async execute(interaction, ctx) {
    if (!interaction.inCachedGuild()) return;

    if (interaction.options.getSubcommand() === 'start') {
      const [last, config] = await Promise.all([
        prisma.poll.findFirst({
          where: { guildId: interaction.guildId, kind: 'vote' },
          orderBy: { createdAt: 'desc' },
          select: { question: true, options: true },
        }),
        ctx.config.getConfig(interaction.guildId, 'POLLS'),
      ]);
      await interaction.showModal(
        buildVoteModal({
          question: last?.question,
          games: last?.options as string[] | undefined,
          duration: formatDuration((config.defaultDurationHours || DEFAULT_HOURS) * 3600),
        }),
      );
      return;
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const open = await openVotes(interaction.guildId);
    const picked = interaction.options.getString('vote');
    const vote = picked ? open.find((entry) => entry.id === picked) : open[0];
    if (!vote || (!picked && open.length > 1)) {
      const problem = !open.length
        ? 'There’s no game vote open right now.'
        : picked
          ? 'That vote isn’t open. Pick one from the list that pops up.'
          : `${open.length} votes are open. Run \`/vote end\` again and pick which one.`;
      await interaction.editReply({ embeds: [errorEmbed(problem, 'Nothing closed')] });
      return;
    }

    const closed = await endPoll(vote.id, { client: ctx.client, logger: ctx.logger });
    await interaction.editReply({
      embeds: [
        successEmbed(
          closed
            ? voteResultLine(closed.options as string[], closed.votes)
            : 'That vote had just closed.',
          'Vote closed',
        ),
      ],
    });
    // Tidying only, after the answer: a leftover timer does nothing to a closed
    // vote, and queue calls hang while Redis is down.
    await ctx.jobs.cancel(QUEUE_NAMES.pollEnd, pollJobId(vote.id)).catch(() => undefined);
  },
};

export default command;
