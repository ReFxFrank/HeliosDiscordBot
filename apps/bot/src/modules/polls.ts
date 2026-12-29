import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  type BaseMessageOptions,
  type Client,
  type ColorResolvable,
  type GuildTextBasedChannel,
} from 'discord.js';
import { prisma, type Poll } from '@refx/database';
import { pollBar, tallyPoll } from '@refx/shared';
import { brandedEmbed } from '../lib/embeds';
import { buildCustomId } from '../framework/customId';
import { buildGameVoteMessage, voteResultLine } from './gameVotes';
import type { Logger } from '../logger';

export interface PollDeps {
  client: Client;
  logger: Logger;
}

export const POLL_LETTERS = ['🇦', '🇧', '🇨', '🇩', '🇪', '🇫', '🇬', '🇭', '🇮', '🇯'] as const;
export const MAX_POLL_OPTIONS = POLL_LETTERS.length;

/** How long a poll or game vote may run: 14 days. */
export const MAX_POLL_SECONDS = 60 * 60 * 24 * 14;

/** Open polls one regular member may have at a time (staff aren't limited). */
export const MAX_OPEN_POLLS_PER_MEMBER = 3;

/** Whether someone may close a poll early: its creator, or staff. */
export function canManagePoll(createdBy: string, userId: string, isStaff: boolean): boolean {
  return isStaff || createdBy === userId;
}

export function buildPollMessage(params: {
  pollId: string;
  question: string;
  options: string[];
  votes: { optionIndex: number }[];
  ended: boolean;
  endsAt?: Date | null;
  color?: string | null;
}): BaseMessageOptions {
  const { pollId, question, options, votes, ended, endsAt, color } = params;
  const tally = tallyPoll(options, votes);
  const showResults = ended || votes.length > 0;

  const lines = tally.map((entry) => {
    const head = `${POLL_LETTERS[entry.index]} **${entry.label}**`;
    return showResults
      ? `${head}\n\`${pollBar(entry.percent)}\` ${entry.percent}% (${entry.count})`
      : head;
  });

  const embed = brandedEmbed({
    kind: ended ? 'default' : 'info',
    title: `📊 ${question}`,
  }).setDescription(lines.join('\n\n').slice(0, 4000));
  if (color) embed.setColor(color as ColorResolvable);
  if (ended)
    embed.setFooter({ text: `Poll closed · ${votes.length} vote${votes.length === 1 ? '' : 's'}` });
  else if (endsAt)
    embed.addFields({ name: '​', value: `Ends <t:${Math.floor(endsAt.getTime() / 1000)}:R>` });

  const rows: ActionRowBuilder<ButtonBuilder>[] = [];
  for (let start = 0; start < options.length; start += 5) {
    const row = new ActionRowBuilder<ButtonBuilder>();
    for (let i = start; i < Math.min(start + 5, options.length); i++) {
      row.addComponents(
        new ButtonBuilder()
          .setCustomId(buildCustomId('poll', 'vote', pollId, String(i)))
          .setEmoji(POLL_LETTERS[i] as string)
          .setStyle(ButtonStyle.Secondary)
          .setDisabled(ended),
      );
    }
    rows.push(row);
  }

  return { embeds: [embed], components: ended ? [] : rows };
}

/** A stored poll's message: the letters of /poll, or the game buttons of /vote. */
export function renderPoll(poll: Poll, votes: { optionIndex: number }[]): BaseMessageOptions {
  const params = {
    pollId: poll.id,
    question: poll.question,
    options: poll.options as string[],
    votes,
    ended: poll.ended,
    endsAt: poll.endsAt,
    color: poll.color,
  };
  return poll.kind === 'vote' ? buildGameVoteMessage(params) : buildPollMessage(params);
}

/**
 * Save someone's vote, replacing the one they had. Null when the poll is
 * closed, past its closing time, or not this server's.
 *
 * The row lock makes closing wait for a vote being saved, and a vote that
 * comes in while it closes sees `ended`: every vote that got a "Voted" answer
 * is in the final count.
 */
export async function castVote(vote: {
  pollId: string;
  guildId: string;
  userId: string;
  optionIndex: number;
}): Promise<Poll | null> {
  const { pollId, guildId, userId, optionIndex } = vote;
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT "id" FROM "Poll" WHERE "id" = ${pollId} FOR SHARE`;
    const poll = await tx.poll.findUnique({ where: { id: pollId } });
    if (!poll || poll.ended || poll.guildId !== guildId) return null;
    if (poll.endsAt && poll.endsAt.getTime() <= Date.now()) return null;
    if (optionIndex < 0 || optionIndex >= (poll.options as string[]).length) return null;
    await tx.pollVote.upsert({
      where: { pollId_userId: { pollId, userId } },
      update: { optionIndex },
      create: { pollId, userId, optionIndex },
    });
    return poll;
  });
}

async function resolveChannel(
  client: Client,
  guildId: string,
  channelId: string,
): Promise<GuildTextBasedChannel | null> {
  const guild = client.guilds.cache.get(guildId);
  if (!guild) return null;
  const channel =
    guild.channels.cache.get(channelId) ??
    (await guild.channels.fetch(channelId).catch(() => null));
  return channel && channel.isTextBased() && !channel.isDMBased() ? channel : null;
}

/**
 * Close a poll: mark ended, edit the message with final results, and for a game
 * vote also post who won. Idempotent: only the call that closed it gets the
 * poll back, so the winner is posted once.
 */
export async function endPoll(
  pollId: string,
  deps: PollDeps,
): Promise<(Poll & { votes: { optionIndex: number }[] }) | null> {
  const { count } = await prisma.poll.updateMany({
    where: { id: pollId, ended: false },
    data: { ended: true },
  });
  if (count === 0) return null;
  // Counted after closing, so no vote can still come in behind this.
  const poll = await prisma.poll.findUnique({
    where: { id: pollId },
    include: { votes: { select: { optionIndex: true } } },
  });
  if (!poll) return null;

  const channel = await resolveChannel(deps.client, poll.guildId, poll.channelId);
  if (!channel || !poll.messageId) return poll;
  const message = await channel.messages.fetch(poll.messageId).catch(() => null);
  if (!message) return poll;
  await message.edit(renderPoll(poll, poll.votes)).catch(() => undefined);

  if (poll.kind === 'vote') {
    // The vote may have scrolled away by now, so say who won as a new message.
    const result = brandedEmbed({
      title: poll.question,
      description: voteResultLine(poll.options as string[], poll.votes),
    });
    if (poll.color) result.setColor(poll.color as ColorResolvable);
    await message
      .reply({ embeds: [result], allowedMentions: { parse: [], repliedUser: false } })
      .catch((err: unknown) => {
        deps.logger.warn({ err, pollId }, 'Could not post the game vote result');
      });
  }
  return poll;
}
