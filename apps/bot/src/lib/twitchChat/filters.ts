import {
  foldCase,
  TWITCH_DEFAULT_LOOKALIKES,
  type TwitchBlockedTerm,
  type TwitchChatConfig,
  type TwitchFilterKey,
  type TwitchFilters,
} from '@refx/shared';
import { compileUserRegexOrSkip } from '../userRegex';

/**
 * Spam filters and blocked terms for Twitch chat. Pure checks: the chat
 * service decides who is exempt and carries out the action.
 */

const COMMON_TLDS =
  'com|net|org|tv|gg|io|co|me|ly|be|us|uk|de|xyz|app|dev|info|biz|link|live|shop|site|online|store|club|ru|cn|fr|ca|au|in|jp|gl|to|sh|tk|ml|ga|cf|gq|lol|fun|top|page|stream';

const URL_PATTERN = new RegExp(
  String.raw`(?:https?:\/\/[^\s]+)|(?:www\.[^\s]+)|(?:\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:${COMMON_TLDS})\b(?:\/[^\s]*)?)`,
  'gi',
);

/** Hosts of the links in a message ("https://www.Twitch.tv/x" → "twitch.tv"). */
export function findLinkHosts(text: string): string[] {
  const hosts: string[] = [];
  for (const match of text.matchAll(URL_PATTERN)) {
    const raw = match[0].replace(/^https?:\/\//i, '');
    const host = raw
      .split(/[/?#:]/)[0]
      ?.toLowerCase()
      .replace(/^www\./, '')
      .replace(/[.,!?)\]]+$/, '');
    if (host) hosts.push(host);
  }
  return hosts;
}

export function hostAllowed(host: string, allowed: readonly string[]): boolean {
  return allowed.some((entry) => {
    const domain = entry
      .replace(/^https?:\/\//, '')
      .replace(/^\*?\.?/, '')
      .replace(/^www\./, '')
      .replace(/\/.*$/, '');
    return domain !== '' && (host === domain || host.endsWith(`.${domain}`));
  });
}

export function capsPercent(text: string): { letters: number; percent: number } {
  const letters = [...text].filter((c) => /\p{L}/u.test(c));
  const upper = letters.filter((c) => c !== c.toLowerCase() && c === c.toUpperCase());
  return {
    letters: letters.length,
    percent: letters.length === 0 ? 0 : (upper.length / letters.length) * 100,
  };
}

export function symbolStats(text: string): { chars: number; symbols: number; percent: number } {
  const chars = [...text.replace(/\s+/g, '')];
  const symbols = chars.filter((c) => !/[\p{L}\p{N}]/u.test(c)).length;
  return {
    chars: chars.length,
    symbols,
    percent: chars.length === 0 ? 0 : (symbols / chars.length) * 100,
  };
}

/** Estimated lines a message fills in a standard-width chat column. */
export function estimateLines(text: string, emotes: number, nameLength = 12): number {
  const width = [...text].length + emotes * 3 + nameLength + 2;
  return Math.ceil(width / 38);
}

/** How often the most repeated word or emote appears. */
export function maxWordRepeats(text: string): number {
  const counts = new Map<string, number>();
  let max = 0;
  for (const word of text.toLowerCase().split(/\s+/)) {
    if (!word) continue;
    const next = (counts.get(word) ?? 0) + 1;
    counts.set(word, next);
    if (next > max) max = next;
  }
  return max;
}

export function hasZalgo(text: string): boolean {
  return /\p{M}{3,}/u.test(text);
}

export function mentionCount(text: string): number {
  return (text.match(/(^|\s)@\w+/g) ?? []).length;
}

export function longestWord(text: string): number {
  return text
    .split(/\s+/)
    .filter((word) => !/^https?:\/\//i.test(word))
    .reduce((max, word) => Math.max(max, [...word].length), 0);
}

/** Share of "fancy" lookalike letters (math bold/script, fullwidth, circled, small caps…). */
export function fancyPercent(text: string): { letters: number; percent: number } {
  const chars = [...text].filter((c) => /[\p{L}\p{N}]/u.test(c) || isFancy(c));
  const fancy = chars.filter(isFancy).length;
  return { letters: chars.length, percent: chars.length === 0 ? 0 : (fancy / chars.length) * 100 };
}

function isFancy(char: string): boolean {
  const code = char.codePointAt(0) ?? 0;
  return (
    (code >= 0x1d400 && code <= 0x1d7ff) || // mathematical alphanumerics
    (code >= 0xff01 && code <= 0xff5e) || // fullwidth
    (code >= 0x24b6 && code <= 0x24e9) || // circled letters
    (code >= 0x1f130 && code <= 0x1f189) || // squared / negative letters
    (code >= 0x1f1e6 && code <= 0x1f1ff) || // regional indicators used as letters
    (code >= 0x1d00 && code <= 0x1d7f) || // small caps / phonetic
    (code >= 0x0250 && code <= 0x02af) // IPA (upside-down text)
  );
}

/** Per-chatter message history for the repeated-messages filter. */
export class RepeatTracker {
  private readonly history = new Map<string, { text: string; at: number }[]>();

  constructor(private readonly windowMs = 60_000) {}

  /** Record a message and return how many times it was sent in the window. */
  record(key: string, text: string, now = Date.now()): number {
    const normalized = text.toLowerCase().replace(/\s+/g, ' ').trim();
    const recent = (this.history.get(key) ?? []).filter((m) => now - m.at < this.windowMs);
    recent.push({ text: normalized, at: now });
    this.history.set(key, recent.slice(-20));
    if (this.history.size > 5000) this.prune(now);
    return recent.filter((m) => m.text === normalized).length;
  }

  private prune(now: number): void {
    for (const [key, list] of this.history) {
      if (list.every((m) => now - m.at >= this.windowMs)) this.history.delete(key);
    }
  }
}

export interface FilterInput {
  /** Message text without emotes. */
  text: string;
  emotes: number;
  /** Times this chatter sent the same text in the last minute (incl. this). */
  repeats: number;
  /** A mod ran !permit for this chatter recently. */
  permitted: boolean;
  isSubscriber: boolean;
  nameLength?: number;
}

/** Filters in the order they're checked. */
const ORDER: TwitchFilterKey[] = [
  'zalgo',
  'links',
  'repeat',
  'emotes',
  'mentions',
  'longWord',
  'height',
  'length',
  'wordRepeat',
  'unicode',
  'caps',
  'symbols',
];

/** The first filter the message breaks, or null. */
export function checkFilters(filters: TwitchFilters, input: FilterInput): TwitchFilterKey | null {
  const { text } = input;
  for (const key of ORDER) {
    if (!filters[key].enabled) continue;
    if (breaks(filters, key, input, text)) return key;
  }
  return null;
}

function breaks(filters: TwitchFilters, key: TwitchFilterKey, input: FilterInput, text: string) {
  switch (key) {
    case 'links': {
      if (input.permitted || (filters.links.allowSubscribers && input.isSubscriber)) return false;
      return findLinkHosts(text).some((host) => !hostAllowed(host, filters.links.allowed));
    }
    case 'caps': {
      const { letters, percent } = capsPercent(text);
      return letters >= filters.caps.minLength && percent >= filters.caps.maxPercent;
    }
    case 'symbols': {
      const { chars, symbols, percent } = symbolStats(text);
      return (
        symbols > filters.symbols.maxCount ||
        (chars >= filters.symbols.minLength && percent >= filters.symbols.maxPercent)
      );
    }
    case 'length':
      return [...text].length > filters.length.maxLength;
    case 'height':
      return estimateLines(text, input.emotes, input.nameLength) > filters.height.maxLines;
    case 'wordRepeat':
      return maxWordRepeats(text) >= filters.wordRepeat.maxRepeats;
    case 'repeat':
      return input.repeats >= filters.repeat.count;
    case 'emotes':
      return input.emotes > filters.emotes.maxEmotes;
    case 'zalgo':
      return hasZalgo(text);
    case 'mentions':
      return mentionCount(text) > filters.mentions.maxMentions;
    case 'longWord':
      return longestWord(text) > filters.longWord.maxLength;
    case 'unicode': {
      const { letters, percent } = fancyPercent(text);
      return letters >= filters.unicode.minLength && percent >= filters.unicode.maxPercent;
    }
  }
}

// ── Blocked terms ───────────────────────────────────────────────────────────

/** Parse "ß=b" lines into extra lookalike swaps. */
export function parseLookalikes(extra: string): Record<string, string> {
  const map: Record<string, string> = {};
  for (const line of extra.split(/\r?\n/)) {
    const match = line.trim().match(/^(\S+)\s*=\s*(\S)$/u);
    if (match?.[1] && match[2]) map[match[1]] = match[2].toLowerCase();
  }
  return map;
}

export function normalizeLookalikes(text: string, map: Record<string, string>): string {
  let out = '';
  for (const char of text.toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '')) {
    out += map[char] ?? char;
  }
  return out;
}

export interface CompiledTerm {
  term: TwitchBlockedTerm;
  /** `message`: the chat message this check is for, so its regexes share one time budget. */
  test: (text: string, message?: string) => boolean;
}

/** Twitch caps messages at 500 characters; never scan more than this. */
const MAX_TERM_TEXT = 1000;
/**
 * What `*` eats: [\p{L}\p{N}] as the old `iu` regex read it. The `i` matters:
 * U+0345 (a combining mark) counts, because it case-folds to the letter ι.
 */
const LETTER_OR_NUMBER = /^[\p{L}\p{N}]$/iu;

/** A message as wildcard terms read it, prepared once and shared by every term. */
interface PreparedText {
  /** The case-folded text, for the quick substring check. */
  folded: string;
  /** Its code points. */
  points: number[];
  /** 1 where that character is a letter or number. */
  wordy: Uint8Array;
}

/** The last few texts prepared: one message and its lookalike variants. */
const preparedTexts = new Map<string, PreparedText>();

function prepare(text: string): PreparedText {
  let out = preparedTexts.get(text);
  if (out) return out;
  const cut = text.length > MAX_TERM_TEXT ? text.slice(0, MAX_TERM_TEXT) : text;
  // Characters are compared the way the old `iu` regex did: by Unicode case
  // folding, so ς matches σ and the Kelvin sign matches k. foldCase keeps
  // every character in place, so `wordy` lines up with `points`.
  const folded = foldCase(cut, 'unicode');
  const points: number[] = [];
  for (const char of folded) points.push(char.codePointAt(0) ?? 0);
  const wordy = new Uint8Array(points.length);
  let p = 0;
  for (const char of cut) {
    const cp = char.codePointAt(0) ?? 0;
    wordy[p++] =
      cp < 0x80
        ? Number(
            (cp >= 0x30 && cp <= 0x39) || (cp >= 0x41 && cp <= 0x5a) || (cp >= 0x61 && cp <= 0x7a),
          )
        : Number(LETTER_OR_NUMBER.test(char));
  }
  out = { folded, points, wordy };
  if (preparedTexts.size >= 8) preparedTexts.delete(preparedTexts.keys().next().value as string);
  preparedTexts.set(text, out);
  return out;
}

/**
 * Matcher for a plain blocked term, where each `*` stands for any run of
 * letters and numbers ("f*ck" catches "fuck" and "f0ck", not "f ck"). It means
 * the same as the regex seg1[\p{L}\p{N}]*seg2… did, without a regex engine:
 *
 * - everything about the term is worked out here, once: its folded segments
 *   and a bit-parallel (shift-and) automaton with one bit per character;
 * - each message is folded once and shared by every term (prepare());
 * - a term whose segments aren't all in the message is ruled out by a
 *   native substring search, which is what happens for almost every message;
 * - otherwise one pass over the message, with ⌈term length / 32⌉ word
 *   operations per character: linear in the message, whatever the term.
 */
export function wildcardMatcher(phrase: string): (text: string) => boolean {
  const segments = phrase
    .toLowerCase()
    .split('*')
    .filter((segment) => segment !== '')
    .map((segment) => foldCase(segment, 'unicode'));
  // "*" alone (or "") matched every message before; keep that.
  if (segments.length === 0) return () => true;

  // Bit p stands for "the term's first p + 1 characters matched, ending here".
  const points = segments.map((segment) => Array.from(segment, (c) => c.codePointAt(0) ?? 0));
  const length = points.reduce((sum, segment) => sum + segment.length, 0);
  const words = Math.ceil(length / 32);
  /** Per character: the term positions it matches. */
  const masks = new Map<number, Uint32Array>();
  /** Positions that end a segment followed by `*`: they stay set over letters and numbers. */
  const stay = new Uint32Array(words);
  let position = 0;
  points.forEach((segment, index) => {
    for (const cp of segment) {
      let mask = masks.get(cp);
      if (!mask) masks.set(cp, (mask = new Uint32Array(words)));
      mask[position >> 5] = ((mask[position >> 5] ?? 0) | (1 << (position & 31))) >>> 0;
      position++;
    }
    if (index < points.length - 1) {
      const last = position - 1;
      stay[last >> 5] = ((stay[last >> 5] ?? 0) | (1 << (last & 31))) >>> 0;
    }
  });
  const lastWord = (length - 1) >> 5;
  const lastBit = 1 << ((length - 1) & 31);
  // Longest first: the likeliest to be missing from a message.
  const needles = [...new Set(segments)].sort((a, b) => b.length - a.length);
  const state = new Uint32Array(words);

  return (text) => {
    const prepared = prepare(text);
    for (const needle of needles) if (!prepared.folded.includes(needle)) return false;
    state.fill(0);
    const { points: chars, wordy } = prepared;
    for (let p = 0; p < chars.length; p++) {
      const mask = masks.get(chars[p] as number);
      const keep = wordy[p] === 1;
      if (!mask && !keep) {
        state.fill(0);
        continue;
      }
      let carry = 1; // the term may start at any character
      for (let w = 0; w < words; w++) {
        const bits = state[w] as number;
        const shifted = (bits << 1) | carry;
        carry = bits >>> 31;
        let next = mask ? shifted & (mask[w] as number) : 0;
        if (keep) next |= bits & (stay[w] as number);
        state[w] = next;
      }
      if (((state[lastWord] as number) & lastBit) !== 0) return true;
    }
    return false;
  };
}

export interface BlockedTermMatcher {
  terms: CompiledTerm[];
  lookalikes: Record<string, string> | null;
}

export function compileBlockedTerms(config: TwitchChatConfig['blockedTerms']): BlockedTermMatcher {
  const terms: CompiledTerm[] = [];
  for (const term of config.terms) {
    if (!term.enabled) continue;
    if (term.regex) {
      const match = term.phrase.match(/^\/(.*)\/([a-z]*)$/s);
      const source = match?.[1] ?? term.phrase;
      const flags = (match?.[2] ?? 'i').replace(/[gy]/g, '');
      // This runs on every message, on the thread every server shares: only on
      // the linear-time engine (compiled once and cached across syncs).
      // Invalid regexes are skipped (the dashboard refuses to save these), and
      // so are ones that engine can't run (the dashboard warns about those).
      const pattern = compileUserRegexOrSkip(
        source,
        flags.includes('u') ? flags : `${flags}u`,
        'blocked term',
      );
      if (pattern) terms.push({ term, test: (text, message) => pattern.test(text, message) });
    } else {
      terms.push({ term, test: wildcardMatcher(term.phrase) });
    }
  }
  return {
    terms,
    lookalikes: config.lookalikes
      ? { ...TWITCH_DEFAULT_LOOKALIKES, ...parseLookalikes(config.extraLookalikes) }
      : null,
  };
}

/** The first blocked term the message contains. */
export function findBlockedTerm(
  matcher: BlockedTermMatcher,
  text: string,
  /** Names this chat message for the regex time budget (e.g. channel + message id); defaults to the text. */
  messageKey: string = text,
): TwitchBlockedTerm | null {
  if (matcher.terms.length === 0) return null;
  const all = [text, text.toLowerCase()];
  if (matcher.lookalikes) {
    const normalized = normalizeLookalikes(text, matcher.lookalikes);
    all.push(normalized, normalized.replace(/[\s._-]+/g, ''));
  }
  // An already lower-case message is one variant, not two.
  const variants = [...new Set(all)];
  // Regex terms share one time budget for this message (see userRegex.ts):
  // past it, they count as no match for this message only, and the plain
  // and wildcard terms still run.
  for (const { term, test } of matcher.terms) {
    if (variants.some((variant) => test(variant, messageKey))) return term;
  }
  return null;
}
