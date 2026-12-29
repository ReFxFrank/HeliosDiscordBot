import { MessageFlags } from 'discord.js';
import { QUEUE_NAMES } from '@refx/jobs';
import { prisma, type Prisma } from '@refx/database';
import { parseVoteGames } from '@refx/shared';
import { defineComponent } from '../framework/component';
import { CANT_POST_HERE, memberCanPostIn } from '../framework/channelAccess';
import { errorEmbed, successEmbed } from '../lib/embeds';
import { parseDuration } from '../lib/parsing';
import { atLeast, resolveMemberLevel } from '../lib/permissions';
import { DEFAULT_VOTE_QUESTION, VOTE_FIELDS, buildGameVoteMessage } from '../modules/gameVotes';
import { MAX_POLL_SECONDS } from '../modules/polls';
import { pollJobId } from '../services/jobs';

/** The box from /vote start, sent in. Votes themselves go through components/poll.ts. */
export default defineComponent({
  module: 'vote',
  requiresModule: 'POLLS',
  async handle(interaction, parsed, ctx) {
    if (!interaction.isModalSubmit() || parsed.action !== 'create') return;
    if (!interaction.inCachedGuild()) return;

    const typedGames = interaction.fields.getTextInputValue(VOTE_FIELDS.games);
    const refuse = async (reason: string): Promise<void> => {
      // The box is gone once it's sent in, so hand the list back to copy.
      const list = typedGames.replaceAll('`', "'").trim();
      await interaction.reply({
        embeds: [
          errorEmbed(
            `${reason}\n\nYour list, to copy into \`/vote start\`:\n\`\`\`\n${list || ' '}\n\`\`\``,
            'The vote didn’t start',
          ),
        ],
        flags: MessageFlags.Ephemeral,
      });
    };

    // Checked again here: /vote start checked before opening the box, and the
    // role may be gone by the time it's sent in.
    if (!atLeast(await resolveMemberLevel(interaction, ctx), 'mod')) {
      return refuse('Only the streamer, admins and mods can start a game vote.');
    }
    const channel = interaction.channel;
    if (!channel || !memberCanPostIn(channel, interaction.member)) return refuse(CANT_POST_HERE);

    const parsedGames = parseVoteGames(typedGames);
    if (!parsedGames.ok) return refuse(parsedGames.error);
    const { games } = parsedGames;

    const typedDuration = interaction.fields.getTextInputValue(VOTE_FIELDS.duration).trim();
    let endsAt: Date | null = null;
    if (typedDuration) {
      const seconds = parseDuration(typedDuration);
      if (!seconds || seconds > MAX_POLL_SECONDS) {
        return refuse('I didn’t get how long. Try `30m`, `2h` or `1d` (14 days at most).');
      }
      endsAt = new Date(Date.now() + seconds * 1000);
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const question =
      interaction.fields.getTextInputValue(VOTE_FIELDS.question).trim() || DEFAULT_VOTE_QUESTION;
    const { color } = await ctx.config.getConfig(interaction.guildId, 'POLLS');
    const poll = await prisma.poll.create({
      data: {
        guildId: interaction.guildId,
        channelId: channel.id,
        kind: 'vote',
        question,
        options: games as unknown as Prisma.InputJsonValue,
        endsAt,
        color,
        createdBy: interaction.user.id,
      },
    });
    const sent = await channel
      .send(
        buildGameVoteMessage({
          pollId: poll.id,
          question,
          options: games,
          votes: [],
          ended: false,
          endsAt,
          color,
        }),
      )
      .catch(() => null);
    if (!sent) {
      await prisma.poll.delete({ where: { id: poll.id } }).catch(() => undefined);
      await interaction.editReply({ embeds: [errorEmbed('I couldn’t post the vote here.')] });
      return;
    }
    await prisma.poll.update({ where: { id: poll.id }, data: { messageId: sent.id } });

    await interaction.editReply({
      embeds: [
        successEmbed(
          endsAt
            ? `It closes <t:${Math.floor(endsAt.getTime() / 1000)}:R>, or when you run \`/vote end\`.`
            : 'It stays open until you run `/vote end`.',
          'Vote started',
        ),
      ],
    });
    if (!endsAt) return;
    // Last, because this hangs while Redis is down. The closing time is saved
    // with the vote, so reconcilePolls() sets a lost timer again on startup.
    await ctx.jobs
      .schedule(
        QUEUE_NAMES.pollEnd,
        'pollEnd',
        { pollId: poll.id },
        { delayMs: endsAt.getTime() - Date.now(), jobId: pollJobId(poll.id) },
      )
      .catch((err: unknown) => {
        ctx.logger.warn({ err, pollId: poll.id }, 'Vote timer not set; it is set again on restart');
      });
  },
});
