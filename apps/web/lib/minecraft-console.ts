import type { McStatus } from './minecraft-control';
import { hasUnsafeText } from './minecraft-feed';

/**
 * The live console: its lines, and the rules for a command typed into it.
 * Pure, so the page can import it too. Admins only, reading included: where
 * the lines are kept and who gets them is in minecraft-console-store.ts and
 * app/api/servers/[id]/minecraft/console.
 */

// ── A line ──────────────────────────────────────────────────────────────────

export const MC_LINE_KINDS = [
  'chat',
  'join',
  'leave',
  /** A player used a command. */
  'used',
  /** Somebody typed it on this page. */
  'typed',
  /** What the game said to that. */
  'answer',
  'info',
  'event',
  /** The word filter. */
  'filter',
  'warn',
  'error',
] as const;
export type McLineKind = (typeof MC_LINE_KINDS)[number];
export const MC_LINE_MAX = 500;

export interface McConsoleLine {
  /** Rises within the log, and stays the same for the same line. */
  n: number;
  /** When it was written, in milliseconds. */
  t: number;
  k: McLineKind;
  /** Players choose what stands here: only ever shown as text. */
  s: string;
  /** Lines right before this one are gone. */
  gap?: true;
}

/** One of the asking admin's own commands. What was typed isn't in it. */
export interface McConsoleCommand {
  id: string;
  status: McStatus;
  message: string | null;
}

export interface McConsoleAnswer {
  lines: McConsoleLine[];
  /** Ask for what comes after this one next. */
  last: number;
  /** Lines between the last answer and this one are gone. */
  gap: boolean;
  /** Newest first, 10 at most. Null when they can't be read right now. */
  commands: McConsoleCommand[] | null;
}

// ── A command ───────────────────────────────────────────────────────────────

export const MC_COMMAND_MAX = 1000;
/** In UTF-8: the game reads a little more than this. */
export const MC_COMMAND_BYTES = 1300;

const LINE_BREAK = /[\r\n\u2028\u2029]/;
const HALF_EMOJI = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

export const ONE_COMMAND = 'One command at a time.';
export const hasLineBreak = (text: string): boolean => LINE_BREAK.test(text);
/** Nothing to send yet: empty, or only slashes. */
export const isBareCommand = (text: string): boolean => /^[/\s]*$/.test(text);

/**
 * Why this can't be sent, in words, or null when it can. "@a" and everything
 * else the game knows is fine here, unlike in an announcement.
 */
export function commandProblem(raw: string): string | null {
  if (hasLineBreak(raw)) return ONE_COMMAND;
  const text = raw.trim();
  if (isBareCommand(text)) return 'Write a command first.';
  if (text.includes('§')) return 'Leave out §, the game’s colour sign.';
  if (hasUnsafeText(text)) return 'There’s a hidden character in it. Type it again by hand.';
  if (HALF_EMOJI.test(text)) return 'There’s half an emoji in it. Take it out and add it again.';
  if (text.length > MC_COMMAND_MAX) {
    return `That’s ${text.length} characters. The most is ${MC_COMMAND_MAX}.`;
  }
  if (new TextEncoder().encode(text).length > MC_COMMAND_BYTES) {
    return 'That’s too long for the game. Emoji and special letters count more than once.';
  }
  return null;
}

/** Asked about first, against slips. It is no security: there are other ways to write them. */
const RISKY = new Set([
  'op',
  'deop',
  'ban',
  'ban-ip',
  'pardon',
  'whitelist',
  'kick',
  'kill',
  'clear',
  'fill',
  'setblock',
  'clone',
  'save-off',
  'reload',
  'gamerule',
  'difficulty',
  'worldborder',
  'ftbranks',
  'ftbchunks',
  'kubejs',
  'data',
  'perf',
]);

/** "/Minecraft:OP" → "op". */
const bareWord = (word: string) => word.replace(/^\/+/, '').replace(/^.*:/, '').toLowerCase();

/** The risky commands in it: its first word, and whatever comes after a "run". */
export function riskyWords(command: string): string[] {
  const words = command
    .trim()
    .replace(/^\/+\s*/, '')
    .split(/\s+/)
    .map(bareWord);
  return words.filter(
    (word, index) => RISKY.has(word) && (index === 0 || words[index - 1] === 'run'),
  );
}

/** What to know about them before saying yes. */
export function riskNotes(words: readonly string[]): string[] {
  return [
    ...(words.includes('reload') ? ['The game stands still for about 35 seconds.'] : []),
    ...(words.includes('op') ? ['This person can then do everything.'] : []),
  ];
}

// ── The page's filters ──────────────────────────────────────────────────────

export const MC_LINE_FILTERS = [
  { id: 'all', text: 'All', kinds: null },
  { id: 'chat', text: 'Chat', kinds: ['chat', 'join', 'leave', 'filter'] },
  { id: 'commands', text: 'Commands', kinds: ['used', 'typed', 'answer'] },
  { id: 'problems', text: 'Problems', kinds: ['warn', 'error'] },
] as const satisfies readonly { id: string; text: string; kinds: readonly McLineKind[] | null }[];
export type McLineFilter = (typeof MC_LINE_FILTERS)[number]['id'];

/** The page keeps this many lines at most. */
export const MC_PAGE_LINES = 1000;

/**
 * The page's lines with an answer's added: only newer ones, with the gap
 * marked on the first of them, and the oldest dropped when there are too many.
 */
export function addLines(
  have: readonly McConsoleLine[],
  answer: Pick<McConsoleAnswer, 'lines' | 'gap'>,
): readonly McConsoleLine[] {
  const last = have.at(-1)?.n ?? 0;
  const [first, ...rest] = answer.lines.filter((line) => line.n > last);
  if (!first) return have;
  return [...have, answer.gap ? { ...first, gap: true as const } : first, ...rest].slice(
    -MC_PAGE_LINES,
  );
}

/** The lines a filter lets through. A gap stays visible when its own line is left out. */
export function filterLines(
  lines: readonly McConsoleLine[],
  filter: McLineFilter,
): readonly McConsoleLine[] {
  const kinds: readonly McLineKind[] | null =
    MC_LINE_FILTERS.find((entry) => entry.id === filter)?.kinds ?? null;
  if (!kinds) return lines;
  let gap = false;
  return lines.flatMap((line) => {
    gap ||= line.gap === true;
    if (!kinds.includes(line.k)) return [];
    const shown = gap && !line.gap ? { ...line, gap: true as const } : line;
    gap = false;
    return [shown];
  });
}
