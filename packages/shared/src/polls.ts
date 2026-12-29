/**
 * Pure poll helpers (§8). Kept framework-free so the tallying/rendering logic
 * is unit-testable independently of discord.js.
 */

export interface PollVoteRow {
  optionIndex: number;
}

export interface PollTallyEntry {
  index: number;
  label: string;
  count: number;
  percent: number;
}

/** Count votes per option and compute percentages (0 when there are no votes). */
export function tallyPoll(options: string[], votes: PollVoteRow[]): PollTallyEntry[] {
  const counts = options.map(() => 0);
  for (const vote of votes) {
    const index = vote.optionIndex;
    if (index >= 0 && index < counts.length) counts[index] = (counts[index] ?? 0) + 1;
  }
  const total = votes.length;
  return options.map((label, index) => ({
    index,
    label,
    count: counts[index] ?? 0,
    percent: total === 0 ? 0 : Math.round(((counts[index] ?? 0) / total) * 100),
  }));
}

/** The option(s) with the most votes: several on a tie, none without votes. */
export function pollLeaders(tally: PollTallyEntry[]): PollTallyEntry[] {
  const best = Math.max(0, ...tally.map((entry) => entry.count));
  return best === 0 ? [] : tally.filter((entry) => entry.count === best);
}

export const GAME_VOTE_LIMITS = {
  minGames: 2,
  maxGames: 10,
  /** Each game is a button, and Discord caps a button's text at 80. */
  nameLength: 80,
} as const;

/**
 * The games typed into the /vote box, one per line. Empty lines and repeats
 * are dropped; anything else that can't work is an error, never cut short
 * without saying so.
 */
export function parseVoteGames(
  text: string,
): { ok: true; games: string[] } | { ok: false; error: string } {
  const { minGames, maxGames, nameLength } = GAME_VOTE_LIMITS;
  const games: string[] = [];
  const seen = new Set<string>();
  for (const line of text.split(/\r?\n/)) {
    const name = line.replace(/\s+/g, ' ').trim();
    if (!name || seen.has(name.toLowerCase())) continue;
    if (name.length > nameLength) {
      return {
        ok: false,
        error: `“${name.slice(0, 40)}…” is too long. A game fits ${nameLength} characters at most.`,
      };
    }
    seen.add(name.toLowerCase());
    games.push(name);
  }
  if (games.length < minGames) {
    return { ok: false, error: `Type at least ${minGames} different games, one per line.` };
  }
  if (games.length > maxGames) {
    return { ok: false, error: `That’s ${games.length} games. A vote fits ${maxGames} at most.` };
  }
  return { ok: true, games };
}

/** A small unicode progress bar for poll results. */
export function pollBar(percent: number, width = 12): string {
  const filled = Math.round((percent / 100) * width);
  return '█'.repeat(filled) + '░'.repeat(Math.max(0, width - filled));
}
