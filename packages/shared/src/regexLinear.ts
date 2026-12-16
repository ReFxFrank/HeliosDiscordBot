/**
 * Run user regexes on V8's linear-time engine: the `l` flag (behind
 * --enable-experimental-regexp-engine) matches in time proportional to the
 * text, whatever the pattern, so /(a+)+$/ can't freeze the bot.
 *
 * That engine has no `i` or `u` flag, no backreferences, no lookarounds and
 * only small counted repeats. So a user pattern is translated first:
 *
 * - `i`: the text is case folded with foldCase() before it's tested, and every
 *   character and class in the pattern is mapped the same way, so the result
 *   matches exactly what the original did (µ/μ, K/k, ſ/s included);
 * - `u`: astral characters become surrogate pairs, `.` and classes like [^a]
 *   become explicit alternatives, so one emoji still counts as one character.
 *
 * A pattern that can't be translated (backreferences, lookarounds, inline
 * modifiers like (?i:…), big counted repeats, \p{…}, the v flag) never runs:
 * the normal engine backtracks, can't be interrupted, and no static check of
 * a pattern is reliable enough to stand between it and the one thread every
 * server shares. The bot skips it, and the dashboard says which part to remove.
 * planUserRegex() decides, for both.
 */

import { caseRepresentatives, type CaseFoldMode } from './regexCase';

export interface UserRegexOptions {
  /** Longest pattern accepted. Default 2000 characters. */
  maxLength?: number;
}

/** !nuke patterns: chat lines are at most 500 characters, so a pattern needs no more. */
export const NUKE_REGEX_OPTIONS: UserRegexOptions = { maxLength: 500 };

export interface LinearRegex {
  /** Pattern for `new RegExp(source, flags + 'l')`. */
  source: string;
  flags: string;
  /** Case fold the text with foldCase(text, fold) before testing it; null: test it as is. */
  fold: CaseFoldMode | null;
}

export type UserRegexPlan =
  /** Runs on the linear-time engine. */
  | { mode: 'linear'; linear: LinearRegex }
  /**
   * Never runs. `reason`: a sentence for logs and the !nuke reply ("It uses
   * a lookahead like (?=…), which…"). `message`: the dashboard warning.
   */
  | { mode: 'skip'; reason: string; message: string };

/** V8 (Node 20) refuses counted repeats past 16, nested ones multiplied together. */
const REPLICATION_MAX = 16;
/** Big classes make the linear engine slow (Node 20 checks every range per character). */
const CLASS_RANGES_MAX = 64;
const TOTAL_RANGES_MAX = 256;
/**
 * Case-folding work allowed for one pattern's classes (characters visited),
 * so translating a pattern full of wide classes stays a few milliseconds.
 */
const FOLD_WORK_MAX = 60_000;

/** Why a pattern can't run on the linear engine: `what` it uses, and the `fix`. */
class NotLinear extends Error {
  constructor(
    readonly what: string,
    readonly fix: string,
  ) {
    super(what);
  }
}

const unsupported = (what: string, part: string) => new NotLinear(what, `Remove the ${part} part.`);
const unusualEscape = () => new NotLinear('an unusual escape like \\c1', 'Remove that escape.');
const tooManyClasses = () =>
  new NotLinear('too many or too wide character classes', 'Remove some of them.');

type Range = [number, number];

const LINE_TERMINATORS: Range[] = [
  [0x0a, 0x0a],
  [0x0d, 0x0d],
  [0x2028, 0x2029],
];
const DIGITS: Range[] = [[0x30, 0x39]];
const BASIC_WORD: Range[] = [
  [0x30, 0x39],
  [0x41, 0x5a],
  [0x5f, 0x5f],
  [0x61, 0x7a],
];
const SPACES: Range[] = [
  [0x09, 0x0d],
  [0x20, 0x20],
  [0xa0, 0xa0],
  [0x1680, 0x1680],
  [0x2000, 0x200a],
  [0x2028, 0x2029],
  [0x202f, 0x202f],
  [0x205f, 0x205f],
  [0x3000, 0x3000],
  [0xfeff, 0xfeff],
];

/** Sorted, merged copy. */
function normalize(ranges: Range[]): Range[] {
  const sorted = ranges.filter(([lo, hi]) => lo <= hi).sort((a, b) => a[0] - b[0]);
  const out: Range[] = [];
  for (const [lo, hi] of sorted) {
    const last = out[out.length - 1];
    if (last && lo <= last[1] + 1) last[1] = Math.max(last[1], hi);
    else out.push([lo, hi]);
  }
  return out;
}

function complement(ranges: Range[], max: number): Range[] {
  const out: Range[] = [];
  let from = 0;
  for (const [lo, hi] of normalize(ranges)) {
    if (lo > from) out.push([from, lo - 1]);
    from = Math.max(from, hi + 1);
  }
  if (from <= max) out.push([from, max]);
  return out;
}

function intersect(ranges: Range[], lo: number, hi: number): Range[] {
  const out: Range[] = [];
  for (const [a, b] of ranges) {
    if (b < lo || a > hi) continue;
    out.push([Math.max(a, lo), Math.min(b, hi)]);
  }
  return out;
}

function contains(ranges: Range[], cp: number): boolean {
  let low = 0;
  let high = ranges.length - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    const [a, b] = ranges[mid] as Range;
    if (cp < a) high = mid - 1;
    else if (cp > b) low = mid + 1;
    else return true;
  }
  return false;
}

const sortedCased = new WeakMap<ReadonlyMap<number, number>, number[]>();

/** Every character that has case partners, sorted. */
function casedList(reps: ReadonlyMap<number, number>): number[] {
  let list = sortedCased.get(reps);
  if (!list) {
    list = [...reps.keys()].sort((a, b) => a - b);
    sortedCased.set(reps, list);
  }
  return list;
}

/** Remove single code points (sorted) from a normalized set. */
function subtractPoints(ranges: Range[], points: number[]): Range[] {
  const out: Range[] = [];
  let p = 0;
  for (const [lo, hi] of ranges) {
    let from = lo;
    while (p < points.length && (points[p] as number) < lo) p++;
    while (p < points.length && (points[p] as number) <= hi) {
      const point = points[p] as number;
      if (point > from) out.push([from, point - 1]);
      from = point + 1;
      p++;
    }
    if (from <= hi) out.push([from, hi]);
  }
  return out;
}

/**
 * The class after case folding: what it must match once the text has gone
 * through foldCase(), which leaves only representatives. Either keep the
 * members and add their representatives, or swap them out; whichever needs
 * fewer ranges ([A-Za-z] becomes [a-z], [Ā-ſ] stays one range). `cost`: the
 * cased characters visited; past `limit` it gives up (tooManyClasses).
 */
function foldImage(
  ranges: Range[],
  reps: ReadonlyMap<number, number>,
  limit: number,
): { image: Range[]; cost: number } {
  const set = normalize(ranges);
  if (set.length === 1 && (set[0] as Range)[0] === (set[0] as Range)[1]) {
    const cp = (set[0] as Range)[0];
    const rep = reps.get(cp) ?? cp;
    return { image: [[rep, rep]], cost: 0 };
  }
  let cost = 0;
  const cased = casedList(reps);
  const added: Range[] = [];
  const replaced: number[] = [];
  for (const [lo, hi] of set) {
    // First cased character at or after lo.
    let a = 0;
    let b = cased.length;
    while (a < b) {
      const mid = (a + b) >> 1;
      if ((cased[mid] as number) < lo) a = mid + 1;
      else b = mid;
    }
    for (let k = a; k < cased.length && (cased[k] as number) <= hi; k++) {
      if (++cost > limit) throw tooManyClasses();
      const cp = cased[k] as number;
      const rep = reps.get(cp) ?? cp;
      if (rep === cp) continue;
      replaced.push(cp);
      if (!contains(set, rep)) added.push([rep, rep]);
    }
  }
  if (replaced.length === 0) return { image: set, cost };
  const keep = normalize([...set, ...added]);
  // Representatives already in the set stay: only non-representatives go.
  const swap = normalize([...subtractPoints(set, replaced), ...added]);
  return { image: swap.length < keep.length ? swap : keep, cost };
}

const hex = (cp: number) => `\\u${cp.toString(16).padStart(4, '0')}`;
const high = (cp: number) => 0xd800 + ((cp - 0x10000) >> 10);
const low = (cp: number) => 0xdc00 + ((cp - 0x10000) & 0x3ff);

function classBody(ranges: Range[]): string {
  return ranges
    .map(([lo, hi]) =>
      lo === hi ? hex(lo) : hi === lo + 1 ? hex(lo) + hex(hi) : `${hex(lo)}-${hex(hi)}`,
    )
    .join('');
}

/** One class atom (`[…]` or a single escaped character). */
function classAtom(ranges: Range[]): string {
  if (ranges.length === 0) return '[]';
  const only = ranges[0] as Range;
  if (ranges.length === 1 && only[0] === only[1]) return hex(only[0]);
  return `[${classBody(ranges)}]`;
}

interface Encoded {
  text: string;
  /** Ranges the engine checks for it, a proxy for its cost. */
  ranges: number;
}

/** A set of code points as a pattern atom for the engine without `u`. */
function encodeSet(ranges: Range[], unicode: boolean): Encoded {
  if (!unicode) {
    const bmp = intersect(ranges, 0, 0xffff);
    return { text: classAtom(bmp), ranges: bmp.length };
  }
  // Lone surrogates never appear in chat (it arrives as UTF-8), so they're
  // left out: that keeps the halves of an emoji from matching on their own.
  const bmp = [...intersect(ranges, 0, 0xd7ff), ...intersect(ranges, 0xe000, 0xffff)];
  const pieces: { hiLo: number; hiHi: number; lows: Range[] }[] = [];
  const piece = (hiLo: number, hiHi: number, lows: Range) => {
    const last = pieces[pieces.length - 1];
    if (last && hiLo === hiHi && last.hiLo === hiLo && last.hiHi === hiHi) last.lows.push(lows);
    else pieces.push({ hiLo, hiHi, lows: [lows] });
  };
  for (const [lo, hi] of intersect(ranges, 0x10000, 0x10ffff)) {
    const [hLo, hHi] = [high(lo), high(hi)];
    if (hLo === hHi) {
      piece(hLo, hLo, [low(lo), low(hi)]);
      continue;
    }
    // Whole blocks of 1024 (every low surrogate) share one alternative.
    const firstFull = low(lo) === 0xdc00 ? hLo : hLo + 1;
    const lastFull = low(hi) === 0xdfff ? hHi : hHi - 1;
    if (firstFull > hLo) piece(hLo, hLo, [low(lo), 0xdfff]);
    if (lastFull >= firstFull) piece(firstFull, lastFull, [0xdc00, 0xdfff]);
    if (lastFull < hHi) piece(hHi, hHi, [0xdc00, low(hi)]);
  }
  const alternatives: string[] = [];
  let count = bmp.length;
  if (bmp.length > 0) alternatives.push(classAtom(bmp));
  for (const { hiLo, hiHi, lows } of pieces) {
    alternatives.push(classAtom([[hiLo, hiHi]]) + classAtom(normalize(lows)));
    count += 1 + lows.length;
  }
  if (alternatives.length === 0) return { text: '[]', ranges: 0 };
  if (alternatives.length === 1 && pieces.length === 0) {
    return { text: alternatives[0] as string, ranges: count };
  }
  return { text: `(?:${alternatives.join('|')})`, ranges: count };
}

interface Quantifier {
  text: string;
  min: number;
  max: number;
  next: number;
}

function readQuantifier(src: string, at: number): Quantifier | null {
  const c = src[at];
  let min: number;
  let max: number;
  let next: number;
  if (c === '*') [min, max, next] = [0, Infinity, at + 1];
  else if (c === '+') [min, max, next] = [1, Infinity, at + 1];
  else if (c === '?') [min, max, next] = [0, 1, at + 1];
  else if (c === '{') {
    const body = /^\{(\d+)(,(\d*))?\}/.exec(src.slice(at));
    if (!body?.[1]) return null; // a literal "{" (without `u`)
    min = Number(body[1]);
    max = body[2] ? (body[3] ? Number(body[3]) : Infinity) : min;
    next = at + body[0].length;
  } else return null;
  if (src[next] === '?') next++; // lazy
  return { text: src.slice(at, next), min, max, next };
}

/** How many copies of a repeated body V8's linear engine makes. */
function replication(q: Quantifier): number {
  if (q.min > REPLICATION_MAX || (q.max !== Infinity && q.max > REPLICATION_MAX)) {
    throw new NotLinear(
      `a counted repeat over ${REPLICATION_MAX} (like {1,30})`,
      `Remove that part, or keep the count at ${REPLICATION_MAX} or less.`,
    );
  }
  return q.max === Infinity ? q.min + 1 : q.max;
}

const HEX = /^[0-9a-f]+$/i;

let iuWordChars: Range[] | null = null;
/** Case-folded classes by mode and ranges. Nothing modifies a returned set. */
const foldedClasses = new Map<string, { image: Range[]; cost: number }>();

/** With `iu`, \w also covers what folds into it (ſ, K). */
function caselessWordChars(reps: ReadonlyMap<number, number>): Range[] {
  if (!iuWordChars) {
    const basicReps = new Set<number>();
    for (const [lo, hi] of BASIC_WORD) {
      for (let cp = lo; cp <= hi; cp++) basicReps.add(reps.get(cp) ?? cp);
    }
    const extra: Range[] = [];
    for (const [cp, rep] of reps) if (basicReps.has(rep)) extra.push([cp, cp]);
    iuWordChars = normalize([...BASIC_WORD, ...extra]);
  }
  return iuWordChars;
}

/**
 * Translate a pattern for the linear engine, or throw NotLinear saying why it
 * can't run there. `source` must already compile with `flags`.
 */
function translate(source: string, flags: string): LinearRegex {
  if (flags.includes('v')) throw new NotLinear('the v flag', 'Remove the v flag.');
  const unicode = flags.includes('u');
  const caseless = flags.includes('i');
  const dotAll = flags.includes('s');
  const max = unicode ? 0x10ffff : 0xffff;
  const mode: CaseFoldMode = unicode ? 'unicode' : 'legacy';
  const reps = caseless ? caseRepresentatives(mode) : null;

  const wordChars = reps && unicode ? caselessWordChars(reps) : BASIC_WORD;
  const named: Record<string, Range[]> = {
    d: DIGITS,
    D: complement(DIGITS, max),
    w: wordChars,
    W: complement(wordChars, max),
    s: SPACES,
    S: complement(SPACES, max),
  };

  let i = 0;
  let total = 0;

  const emit = (ranges: Range[]): string => {
    const encoded = encodeSet(ranges, unicode);
    if (encoded.ranges > CLASS_RANGES_MAX) {
      throw new NotLinear(
        'a very large character class',
        'Remove that part, or make the class smaller.',
      );
    }
    // Plain characters are cheap; it's the many-range classes that add up.
    if (encoded.ranges > 1) total += encoded.ranges;
    if (total > TOTAL_RANGES_MAX) throw tooManyClasses();
    return encoded.text;
  };
  // Folding work for this pattern's distinct classes. It's charged the same
  // whether the result was cached or not, so a pattern is accepted or refused
  // the same way everywhere (bot and dashboard).
  let work = FOLD_WORK_MAX;
  const charged = new Set<string>();
  const fold = (ranges: Range[]): Range[] => {
    if (!reps) return normalize(ranges);
    // The same class (\S, [\s\S], [a-z]…) is folded once, for every pattern.
    const key = `${mode}:${ranges.map(([lo, hi]) => `${lo}-${hi}`).join(',')}`;
    let folded = foldedClasses.get(key);
    if (!folded) {
      folded = foldImage(ranges, reps, charged.has(key) ? Infinity : work);
      if (foldedClasses.size >= 2000) foldedClasses.clear();
      foldedClasses.set(key, folded);
    }
    if (!charged.has(key)) {
      charged.add(key);
      work -= folded.cost;
      if (work < 0) throw tooManyClasses();
    }
    return folded.image;
  };
  const char = (cp: number): string => emit(fold([[cp, cp]]));

  /** A code point (or a UTF-16 unit without `u`) read literally at `i`. */
  const literal = (): number => {
    const cp = unicode ? (source.codePointAt(i) ?? 0) : source.charCodeAt(i);
    i += cp > 0xffff ? 2 : 1;
    return cp;
  };

  /** \u escapes, including \u{…} and an escaped surrogate pair with `u`. Returns null if `\u` is a plain "u". */
  const unicodeEscape = (): number | null => {
    // i is at the "u".
    if (unicode && source[i + 1] === '{') {
      const end = source.indexOf('}', i);
      const cp = parseInt(source.slice(i + 2, end), 16);
      i = end + 1;
      return cp;
    }
    const digits = source.slice(i + 1, i + 5);
    if (digits.length < 4 || !HEX.test(digits)) return null;
    let cp = parseInt(digits, 16);
    i += 5;
    if (unicode && cp >= 0xd800 && cp <= 0xdbff && source.startsWith('\\u', i)) {
      const next = source.slice(i + 2, i + 6);
      const lo = HEX.test(next) ? parseInt(next, 16) : -1;
      if (next.length === 4 && lo >= 0xdc00 && lo <= 0xdfff) {
        cp = 0x10000 + ((cp - 0xd800) << 10) + (lo - 0xdc00);
        i += 6;
      }
    }
    return cp;
  };

  /**
   * One escape (i at the backslash): a set of characters, or 'b'/'B' for the
   * word-boundary assertions outside a class.
   */
  const escape = (inClass: boolean): Range[] | 'b' | 'B' => {
    const c = source[i + 1] ?? '';
    i += 1; // at the escaped character now
    if (c in named) {
      i += 1;
      return named[c] as Range[];
    }
    if (!inClass && (c === 'b' || c === 'B')) {
      i += 1;
      return c;
    }
    if (inClass && c === 'b') {
      i += 1;
      return [[8, 8]]; // backspace
    }
    if ((c === 'p' || c === 'P') && unicode) {
      throw unsupported('a Unicode property class like \\p{L}', '\\p{…}');
    }
    if (/[1-9]/.test(c)) {
      // Without `u`, \1 in a class (or past the last group) is an octal escape.
      throw inClass
        ? unsupported('an octal escape like \\12', 'octal escape')
        : unsupported('a backreference like \\1', 'backreference');
    }
    if (c === '0') {
      if (/[0-9]/.test(source[i + 1] ?? '')) {
        throw unsupported('an octal escape like \\012', 'octal escape');
      }
      i += 1;
      return [[0, 0]];
    }
    if (c === 'k' && !inClass) {
      throw unsupported('a backreference like \\k<name>', 'backreference');
    }
    if (c === 'x') {
      const digits = source.slice(i + 1, i + 3);
      if (digits.length === 2 && HEX.test(digits)) {
        i += 3;
        const cp = parseInt(digits, 16);
        return [[cp, cp]];
      }
    }
    if (c === 'u') {
      const cp = unicodeEscape();
      if (cp !== null) return [[cp, cp]];
    }
    if (c === 'c') {
      const letter = source[i + 1] ?? '';
      if (/[a-z]/i.test(letter)) {
        i += 2;
        const cp = letter.charCodeAt(0) % 32;
        return [[cp, cp]];
      }
      throw unusualEscape();
    }
    const simple: Record<string, number> = { f: 0x0c, n: 0x0a, r: 0x0d, t: 0x09, v: 0x0b };
    if (c in simple) {
      i += 1;
      const cp = simple[c] as number;
      return [[cp, cp]];
    }
    // An identity escape like \. or \/ (or, without `u`, \a meaning "a").
    const cp = literal();
    return [[cp, cp]];
  };

  /** A […] class (i at the "["), as the set it matches before folding. */
  const bracketClass = (): string => {
    i += 1;
    const negated = source[i] === '^';
    if (negated) i += 1;
    const ranges: Range[] = [];
    const atom = (): Range[] => {
      if (source[i] === '\\') {
        const item = escape(true);
        if (item === 'b' || item === 'B') throw unusualEscape();
        return item;
      }
      const cp = literal();
      return [[cp, cp]];
    };
    while (i < source.length && source[i] !== ']') {
      const from = atom();
      if (source[i] === '-' && source[i + 1] !== ']' && i + 1 < source.length) {
        i += 1;
        const to = atom();
        const a = from[0] as Range;
        const b = to[0] as Range;
        if (from.length === 1 && to.length === 1 && a[0] === a[1] && b[0] === b[1]) {
          ranges.push([a[0], b[0]]);
        } else {
          // Without `u`, [\w-a] is \w, "-" and "a".
          ranges.push(...from, [0x2d, 0x2d], ...to);
        }
        continue;
      }
      ranges.push(...from);
    }
    i += 1; // the "]"
    const folded = fold(ranges);
    return emit(negated ? complement(folded, max) : folded);
  };

  // Nesting: how many copies of the deepest repeated body each open group makes.
  const frames: number[] = [1];
  let out = '';
  /** A quantifier after an atom or group that makes `inner` copies of what's inside it. */
  const quantify = (inner: number) => {
    const q = readQuantifier(source, i);
    let copies = inner;
    if (q) {
      copies *= replication(q);
      if (copies > REPLICATION_MAX) {
        throw new NotLinear(
          `nested counted repeats that make over ${REPLICATION_MAX} copies`,
          'Remove that part, or use smaller counts.',
        );
      }
      out += q.text;
      i = q.next;
    }
    const top = frames.length - 1;
    frames[top] = Math.max(frames[top] as number, copies);
  };

  while (i < source.length) {
    const ch = source[i] as string;
    if (ch === '(') {
      if (source.startsWith('(?=', i) || source.startsWith('(?!', i)) {
        throw unsupported('a lookahead like (?=…)', 'lookahead');
      }
      if (source.startsWith('(?<=', i) || source.startsWith('(?<!', i)) {
        throw unsupported('a lookbehind like (?<=…)', 'lookbehind');
      }
      if (source.startsWith('(?:', i)) i += 3;
      else if (source.startsWith('(?<', i)) i = source.indexOf('>', i) + 1;
      else if (source[i + 1] === '?') {
        // (?i:…), (?-i:…) and any other (?…) group the engine may add later.
        throw unsupported('an inline modifier like (?i:…)', 'inline modifier');
      } else i += 1;
      // Only test() is ever used, so nothing needs capturing.
      out += '(?:';
      frames.push(1);
      continue;
    }
    if (ch === ')') {
      const inner = frames.pop() ?? 1;
      out += ')';
      i += 1;
      quantify(inner);
      continue;
    }
    if (ch === '|' || ch === '^' || ch === '$') {
      out += ch;
      i += 1;
      continue;
    }
    if (ch === '.') {
      i += 1;
      if (unicode) out += emit(complement(dotAll ? [] : LINE_TERMINATORS, max));
      else out += '.';
      quantify(1);
      continue;
    }
    if (ch === '[') {
      out += bracketClass();
      quantify(1);
      continue;
    }
    if (ch === '\\') {
      const item = escape(false);
      if (item === 'b' || item === 'B') {
        out += `\\${item}`;
        continue;
      }
      out += emit(fold(item));
      quantify(1);
      continue;
    }
    // Without `u`, a "{" that doesn't start a quantifier is a literal.
    out += char(literal());
    quantify(1);
  }

  return {
    source: out,
    flags: `${flags.includes('m') ? 'm' : ''}${dotAll ? 's' : ''}`,
    fold: reps ? mode : null,
  };
}

/**
 * How the bot will run a user regex: on the linear-time engine, or not at
 * all. Patterns longer than `options.maxLength` are skipped too.
 */
export function planUserRegex(
  source: string,
  flags = '',
  options: UserRegexOptions = {},
): UserRegexPlan {
  const { maxLength = 2000 } = options;
  if (source.length > maxLength) {
    return {
      mode: 'skip',
      reason: `It’s too long (max ${maxLength} characters).`,
      message: `That pattern is too long (max ${maxLength} characters).`,
    };
  }
  try {
    new RegExp(source, flags);
  } catch {
    return {
      mode: 'skip',
      reason: 'It isn’t a valid regex.',
      message: 'That isn’t a valid regex.',
    };
  }
  let why: NotLinear;
  try {
    const linear = translate(source, flags);
    // A translation that doesn't compile would be a bug here: skip it safely.
    new RegExp(linear.source, linear.flags);
    return { mode: 'linear', linear };
  } catch (err) {
    why =
      err instanceof NotLinear
        ? err
        : new NotLinear('syntax the bot’s safe regex engine can’t run', 'Simplify the pattern.');
  }
  return {
    mode: 'skip',
    reason: `It uses ${why.what}, which the bot can’t run safely. ${why.fix}`,
    message: `This pattern uses ${why.what}, which the bot can’t run safely, so it’s ignored. ${why.fix}`,
  };
}

/**
 * The dashboard warning for a user regex, or null when the bot will run it.
 * Cached, since editors recompute it on every keystroke.
 */
const warningCache = new Map<string, string | null>();
export function userRegexWarning(
  source: string,
  flags = '',
  options: UserRegexOptions = {},
): string | null {
  const key = `${flags}\u0000${options.maxLength ?? ''}\u0000${source}`;
  const cached = warningCache.get(key);
  if (cached !== undefined) return cached;
  const plan = planUserRegex(source, flags, options);
  const warning = plan.mode === 'linear' ? null : plan.message;
  if (warningCache.size > 500) warningCache.clear();
  warningCache.set(key, warning);
  return warning;
}
