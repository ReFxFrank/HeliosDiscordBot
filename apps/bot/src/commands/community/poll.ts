import {
  MessageFlags,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
} from 'discord.js';
import { QUEUE_NAMES } from '@refx/jobs';
import { prisma, type Prisma } from '@refx/database';
import { brandedEmbed, errorEmbed } from '../../lib/embeds';
import { atLeast, Cooldown, RequireGuild, resolveMemberLevel } from '../../lib/permissions';
import { parseDuration, formatDuration } from '../../lib/parsing';
import { pollJobId } from '../../services/jobs';
import {
  MAX_OPEN_POLLS_PER_MEMBER,
  MAX_POLL_OPTIONS,
  MAX_POLL_SECONDS,
  buildPollMessage,
  canManagePoll,
  endPoll,
} from '../../modules/polls';
import { CANT_POST_HERE, memberCanPostIn } from '../../framework/channelAccess';
import type { BotContext } from '../../framework/context';
import type { Command } from '../../framework/command';

/**
 * Moderators (Manage Messages / Manage Server, or the configured mod and admin
 * roles) can close any poll and aren't held to the open-poll limit.
 */
async function isPollStaff(
  interaction: ChatInputCommandInteraction<'cached'>,
  ctx: BotContext,
): Promise<boolean> {
  const perms = interaction.memberPermissions;
  if (perms.has(PermissionFlagsBits.ManageMessages) || perms.has(PermissionFlagsBits.ManageGuild)) {
    return true;
  }
  return atLeast(await resolveMemberLevel(interaction, ctx), 'mod');
}

const command: Command = {
  data: new SlashCommandBuilder()
    .setName('poll')
    .setDescription('Create and manage polls.')
    .addSubcommand((s) =>
      s
        .setName('create')
        .setDescription('Create a poll in this channel.')
        .addStringOption((o) =>
          o.setName('question').setDescription('The poll question').setRequired(true),
        )
        .addStringOption((o) =>
          o.setName('options').setDescription('Options separated by | (2–10)').setRequired(true),
        )
        .addStringOption((o) =>
          o.setName('duration').setDescription('Auto-close after, e.g. 1h, 2d'),
        ),
    )
    .addSubcommand((s) =>
      s
        .setName('end')
        .setDescription('Close a poll now.')
        .addStringOption((o) =>
          o.setName('id').setDescription('Poll message ID').setRequired(true),
        ),
    ),
  module: 'POLLS',
  preconditions: [RequireGuild, Cooldown(10)],
  async execute(interaction, ctx) {
    if (!interaction.inCachedGuild()) return;
    const sub = interaction.options.getSubcommand();

    if (sub === 'end') {
      const idInput = interaction.options.getString('id', true).trim();
      const poll = await prisma.poll.findFirst({
        where: {
          guildId: interaction.guildId,
          kind: 'poll',
          OR: [{ id: idInput }, { messageId: idInput }],
        },
      });
      if (!poll) {
        await interaction.reply({
          embeds: [errorEmbed('No poll found with that ID.')],
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      // Only the poll's creator or staff can close it early.
      if (
        !canManagePoll(poll.createdBy, interaction.user.id, await isPollStaff(interaction, ctx))
      ) {
        await interaction.reply({
          embeds: [errorEmbed('Only the person who made this poll or a moderator can close it.')],
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      await ctx.jobs.cancel(QUEUE_NAMES.pollEnd, pollJobId(poll.id));
      await endPoll(poll.id, { client: ctx.client, logger: ctx.logger });
      await interaction.reply({
        embeds: [brandedEmbed({ kind: 'success', description: 'Poll closed.' })],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const channel = interaction.channel;
    if (!channel || !channel.isTextBased() || channel.isDMBased()) {
      await interaction.reply({
        embeds: [errorEmbed('Use this in a server text channel.')],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    // The bot posts the poll here, so the member must be able to post here too.
    if (!memberCanPostIn(channel, interaction.member)) {
      await interaction.reply({
        embeds: [errorEmbed(CANT_POST_HERE)],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }
    const staff = await isPollStaff(interaction, ctx);
    if (!staff) {
      const open = await prisma.poll.count({
        where: {
          guildId: interaction.guildId,
          kind: 'poll',
          createdBy: interaction.user.id,
          ended: false,
        },
      });
      if (open >= MAX_OPEN_POLLS_PER_MEMBER) {
        await interaction.reply({
          embeds: [
            errorEmbed(
              `You already have ${MAX_OPEN_POLLS_PER_MEMBER} polls open. Close one with \`/poll end\` first.`,
            ),
          ],
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
    }
    const question = interaction.options.getString('question', true);
    const options = interaction.options
      .getString('options', true)
      .split('|')
      .map((option) => option.trim())
      .filter(Boolean)
      .slice(0, MAX_POLL_OPTIONS);
    if (options.length < 2) {
      await interaction.reply({
        embeds: [errorEmbed('Provide at least 2 options separated by `|`.')],
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const config = await ctx.config.getConfig(interaction.guildId, 'POLLS');

    const durationInput = interaction.options.getString('duration');
    let endsAt: Date | null = null;
    if (durationInput) {
      const seconds = parseDuration(durationInput);
      if (seconds === null || seconds <= 0 || seconds > MAX_POLL_SECONDS) {
        await interaction.reply({
          embeds: [errorEmbed('Invalid duration. Try `1h`, `2d` (max 14 days).')],
          flags: MessageFlags.Ephemeral,
        });
        return;
      }
      endsAt = new Date(Date.now() + seconds * 1000);
    } else if (config.defaultDurationHours > 0) {
      // Fall back to the server's default auto-close when no duration is given.
      endsAt = new Date(Date.now() + config.defaultDurationHours * 3_600_000);
    }

    await interaction.deferReply({ flags: MessageFlags.Ephemeral });
    const poll = await prisma.poll.create({
      data: {
        guildId: interaction.guildId,
        channelId: channel.id,
        question,
        options: options as unknown as Prisma.InputJsonValue,
        endsAt,
        color: config.color,
        createdBy: interaction.user.id,
      },
    });
    const sent = await channel
      .send(
        buildPollMessage({
          pollId: poll.id,
          question,
          options,
          votes: [],
          ended: false,
          endsAt,
          color: config.color,
        }),
      )
      .catch(() => null);
    if (!sent) {
      // Don't leave a poll nobody can see counting towards the member's limit.
      await prisma.poll.delete({ where: { id: poll.id } }).catch(() => undefined);
      await interaction.editReply({ embeds: [errorEmbed('I couldn’t post the poll message.')] });
      return;
    }
    await prisma.poll.update({ where: { id: poll.id }, data: { messageId: sent.id } });
    if (endsAt) {
      await ctx.jobs.schedule(
        QUEUE_NAMES.pollEnd,
        'pollEnd',
        { pollId: poll.id },
        { delayMs: endsAt.getTime() - Date.now(), jobId: pollJobId(poll.id) },
      );
    }
    await interaction.editReply({
      embeds: [
        brandedEmbed({
          kind: 'success',
          description: endsAt
            ? `Poll created — closes in ${formatDuration(Math.floor((endsAt.getTime() - Date.now()) / 1000))}.`
            : 'Poll created.',
        }),
      ],
    });
  },
};

export default command;
