import { describe, expect, it } from 'vitest';
import { buildGameVoteMessage, buildVoteModal, voteResultLine } from './gameVotes';

const GAMES = ['Stardew Valley', 'Phasmophobia', 'Minecraft'];
const cast = (...picks: number[]) => picks.map((optionIndex) => ({ optionIndex }));

/** The message as Discord would get it. */
function message(params: Partial<Parameters<typeof buildGameVoteMessage>[0]> = {}) {
  const built = buildGameVoteMessage({
    pollId: 'v1',
    question: 'What next?',
    options: GAMES,
    votes: [],
    ended: false,
    ...params,
  });
  const json = <T>(value: unknown) => JSON.parse(JSON.stringify(value)) as T;
  return {
    embed: json<{ description: string; footer: { text: string } }[]>(built.embeds)[0]!,
    buttons: json<{ components: { label: string; custom_id: string }[] }[]>(built.components).map(
      (row) => row.components,
    ),
    allowedMentions: built.allowedMentions,
  };
}

describe('voteResultLine', () => {
  it('names the winner', () => {
    expect(voteResultLine(GAMES, cast(1, 1, 0))).toBe(
      '🏆 **Phasmophobia** wins with 2 of 3 votes!',
    );
    expect(voteResultLine(GAMES, cast(2))).toBe('🏆 **Minecraft** wins with 1 of 1 vote!');
  });

  it('says it’s a tie instead of picking the first one', () => {
    expect(voteResultLine(GAMES, cast(0, 0, 1, 1))).toContain(
      'a tie between **Stardew Valley** and **Phasmophobia**, with 2 votes each',
    );
    expect(voteResultLine(GAMES, cast(0, 1, 2))).toContain(
      '**Stardew Valley**, **Phasmophobia** and **Minecraft**, with 1 vote each',
    );
  });

  it('says so when nobody voted', () => {
    expect(voteResultLine(GAMES, [])).toContain('Nobody voted');
  });
});

describe('buildGameVoteMessage', () => {
  it('has a button per game with its name, five to a row', () => {
    const options = Array.from({ length: 10 }, (_, i) => `Game ${i}`);
    const { buttons } = message({ options });
    expect(buttons.map((row) => row.length)).toEqual([5, 5]);
    expect(buttons[1]![4]).toMatchObject({ label: 'Game 9', custom_id: 'poll:vote:v1:9' });
  });

  it('shows the totals while it’s open, without naming a winner yet', () => {
    const { embed } = message({ votes: cast(0, 0, 1) });
    expect(embed.description).toContain('67% (2)');
    expect(embed.description).not.toContain('🏆');
    expect(embed.footer.text).toContain('3 votes');
  });

  it('once closed, marks the winner and takes the buttons away', () => {
    const { embed, buttons } = message({ votes: cast(0, 0, 1), ended: true });
    expect(embed.description).toContain('🏆 **Stardew Valley** wins');
    expect(embed.description).toContain('🏆 **Stardew Valley**\n');
    expect(buttons).toEqual([]);
  });

  it('pings nobody, and shows markdown in a name as typed', () => {
    const { embed, allowedMentions } = message({ options: ['@everyone', '**big** game'] });
    expect(allowedMentions).toEqual({ parse: [] });
    expect(embed.description).toContain('\\*\\*big\\*\\* game');
  });

  it('fits Discord’s limit with ten of the longest names', () => {
    const options = Array.from({ length: 10 }, (_, i) => `${i}${'*'.repeat(79)}`);
    const { embed } = message({
      options,
      votes: options.map((_, optionIndex) => ({ optionIndex })),
      ended: true,
    });
    expect(embed.description.length).toBeLessThanOrEqual(4096);
  });
});

describe('buildVoteModal', () => {
  const values = (filledIn: Parameters<typeof buildVoteModal>[0]) =>
    (
      buildVoteModal(filledIn).toJSON() as unknown as {
        components: { components: { value?: string }[] }[];
      }
    ).components.map((row) => row.components[0]!.value);

  it('is filled in with the last vote', () => {
    expect(values({ question: 'Sunday?', games: GAMES, duration: '1d' })).toEqual([
      'Sunday?',
      GAMES.join('\n'),
      '1d',
    ]);
  });

  it('starts with an empty list the first time', () => {
    expect(values({ duration: '1d' })).toEqual(['What should we play next?', undefined, '1d']);
  });
});
