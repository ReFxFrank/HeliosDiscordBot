import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  escapeMarkdown,
  type BaseMessageOptions,
  type ColorResolvable,
} from 'discord.js';
import { GAME_VOTE_LIMITS, pollBar, pollLeaders, tallyPoll } from '@refx/shared';
import { brandedEmbed } from '../lib/embeds';
import { buildCustomId } from '../framework/customId';

/**
 * Game votes (/vote): a poll of kind "vote", started by mods and up, that names
 * a winner when it closes. Voting, closing and the timer are the polls module's
 * (modules/polls.ts); this file is what a game vote looks like.
 */

export const DEFAULT_VOTE_QUESTION = 'What should we play next?';

/** Field ids of the box /vote start opens. */
export const VOTE_FIELDS = { question: 'question', games: 'games', duration: 'duration' } as const;

const votes = (count: number): string => `${count} vote${count === 1 ? '' : 's'}`;
const gameList = new Intl.ListFormat('en-GB', { type: 'conjunction' });

/** Who won, in one line. Says so when it's a tie or nobody voted. */
export function voteResultLine(options: string[], cast: { optionIndex: number }[]): string {
  const leaders = pollLeaders(tallyPoll(options, cast));
  const top = leaders[0];
  if (!top) return 'Nobody voted, so there’s no winner this time.';
  const names = leaders.map((entry) => `**${escapeMarkdown(entry.label)}**`);
  if (leaders.length === 1)
    return `🏆 ${names[0]} wins with ${top.count} of ${votes(cast.length)}!`;
  return `🤝 It’s a tie between ${gameList.format(names)}, with ${votes(top.count)} each. The streamer picks!`;
}

export function buildGameVoteMessage(params: {
  pollId: string;
  question: string;
  options: string[];
  votes: { optionIndex: number }[];
  ended: boolean;
  endsAt?: Date | null;
  color?: string | null;
}): BaseMessageOptions {
  const { pollId, question, options, votes: cast, ended, endsAt, color } = params;
  const tally = tallyPoll(options, cast);
  const winners = new Set(ended ? pollLeaders(tally).map((entry) => entry.index) : []);

  const lines = tally.map((entry) => {
    const name = `${winners.has(entry.index) ? '🏆 ' : ''}**${escapeMarkdown(entry.label)}**`;
    return `${name}\n\`${pollBar(entry.percent)}\` ${entry.percent}% (${entry.count})`;
  });
  if (ended) lines.unshift(voteResultLine(options, cast));
  else if (endsAt) lines.push(`Closes <t:${Math.floor(endsAt.getTime() / 1000)}:R>`);

  const embed = brandedEmbed({
    title: `🎮 ${question}`,
    description: lines.join('\n\n'),
  }).setFooter({
    text: ended
      ? `Vote closed · ${votes(cast.length)}`
      : `${votes(cast.length)} · Tap a game to vote. You can change your mind until it closes.`,
  });
  if (color) embed.setColor(color as ColorResolvable);

  const rows: ActionRowBuilder<ButtonBuilder>[] = [];
  for (let start = 0; start < options.length; start += 5) {
    rows.push(
      new ActionRowBuilder<ButtonBuilder>().addComponents(
        options.slice(start, start + 5).map((name, offset) =>
          new ButtonBuilder()
            .setCustomId(buildCustomId('poll', 'vote', pollId, String(start + offset)))
            .setLabel(name)
            .setStyle(ButtonStyle.Secondary),
        ),
      ),
    );
  }
  // Game names are typed by people: nothing in one may ping.
  return { embeds: [embed], components: ended ? [] : rows, allowedMentions: { parse: [] } };
}

/** The box /vote start opens, filled in with the last vote's question and games. */
export function buildVoteModal(filledIn: {
  question?: string;
  games?: string[];
  duration: string;
}): ModalBuilder {
  const { minGames, maxGames } = GAME_VOTE_LIMITS;
  const question = new TextInputBuilder()
    .setCustomId(VOTE_FIELDS.question)
    .setLabel('What are we voting on?')
    .setStyle(TextInputStyle.Short)
    .setMaxLength(200)
    .setValue(filledIn.question || DEFAULT_VOTE_QUESTION);
  const games = new TextInputBuilder()
    .setCustomId(VOTE_FIELDS.games)
    .setLabel(`Games, one per line (${minGames} to ${maxGames})`)
    .setStyle(TextInputStyle.Paragraph)
    .setMaxLength(1500)
    .setPlaceholder('Stardew Valley\nPhasmophobia\nMinecraft');
  if (filledIn.games?.length) games.setValue(filledIn.games.join('\n'));
  const duration = new TextInputBuilder()
    .setCustomId(VOTE_FIELDS.duration)
    .setLabel('How long? Like 30m, 2h or 1d')
    .setStyle(TextInputStyle.Short)
    .setRequired(false)
    .setMaxLength(20)
    .setPlaceholder('Empty: stays open until /vote end')
    .setValue(filledIn.duration);
  return new ModalBuilder()
    .setCustomId(buildCustomId('vote', 'create'))
    .setTitle('Start a game vote')
    .addComponents(
      [question, games, duration].map((input) =>
        new ActionRowBuilder<TextInputBuilder>().addComponents(input),
      ),
    );
}
