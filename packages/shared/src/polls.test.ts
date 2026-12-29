import { describe, expect, it } from 'vitest';
import { GAME_VOTE_LIMITS, parseVoteGames, pollBar, pollLeaders, tallyPoll } from './polls';

describe('tallyPoll', () => {
  it('counts votes and computes percentages', () => {
    const result = tallyPoll(
      ['Red', 'Blue', 'Green'],
      [{ optionIndex: 0 }, { optionIndex: 0 }, { optionIndex: 1 }, { optionIndex: 2 }],
    );
    expect(result.map((r) => r.count)).toEqual([2, 1, 1]);
    expect(result[0]?.percent).toBe(50);
    expect(result[1]?.percent).toBe(25);
  });

  it('handles no votes (all zero, no divide-by-zero)', () => {
    const result = tallyPoll(['A', 'B'], []);
    expect(result.map((r) => r.percent)).toEqual([0, 0]);
  });

  it('ignores out-of-range option indices', () => {
    const result = tallyPoll(
      ['A', 'B'],
      [{ optionIndex: 5 }, { optionIndex: -1 }, { optionIndex: 0 }],
    );
    expect(result[0]?.count).toBe(1);
    expect(result[1]?.count).toBe(0);
  });
});

describe('pollBar', () => {
  it('renders a proportional bar of fixed width', () => {
    expect(pollBar(0, 10)).toBe('░'.repeat(10));
    expect(pollBar(100, 10)).toBe('█'.repeat(10));
    expect(pollBar(50, 10)).toBe('█'.repeat(5) + '░'.repeat(5));
  });
});

describe('pollLeaders', () => {
  const leaders = (votes: number[]) =>
    pollLeaders(
      tallyPoll(
        ['A', 'B', 'C'],
        votes.map((optionIndex) => ({ optionIndex })),
      ),
    ).map((entry) => entry.label);

  it('names the one with the most votes', () => {
    expect(leaders([1, 1, 0])).toEqual(['B']);
  });

  it('names everyone on a tie', () => {
    expect(leaders([0, 2, 0, 2, 1])).toEqual(['A', 'C']);
  });

  it('names nobody without votes', () => {
    expect(leaders([])).toEqual([]);
  });
});

describe('parseVoteGames', () => {
  const list = (count: number) =>
    Array.from({ length: count }, (_, i) => `Game ${i + 1}`).join('\n');

  it('reads one game per line, dropping empty lines and extra spaces', () => {
    expect(parseVoteGames('  Stardew   Valley \r\n\n7 Days to Die\n')).toEqual({
      ok: true,
      games: ['Stardew Valley', '7 Days to Die'],
    });
  });

  it('counts a repeated game once, whatever its capitals', () => {
    expect(parseVoteGames('Minecraft\nminecraft\nPhasmophobia')).toEqual({
      ok: true,
      games: ['Minecraft', 'Phasmophobia'],
    });
    expect(parseVoteGames('Minecraft\nMINECRAFT').ok).toBe(false);
  });

  it('takes up to the limit, and refuses more instead of cutting some off', () => {
    expect(parseVoteGames(list(GAME_VOTE_LIMITS.maxGames)).ok).toBe(true);
    expect(parseVoteGames(list(GAME_VOTE_LIMITS.maxGames + 1)).ok).toBe(false);
  });

  it('refuses a name that doesn’t fit on a button', () => {
    expect(parseVoteGames(`Minecraft\n${'x'.repeat(80)}`).ok).toBe(true);
    expect(parseVoteGames(`Minecraft\n${'x'.repeat(81)}`).ok).toBe(false);
  });
});
