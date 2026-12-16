import { setFlagsFromString } from 'node:v8';
import { describe, expect, it } from 'vitest';
import { isValidRegex, twitchChatConfigSchema } from './config/twitchChat';
import { caseRepresentatives, foldCase } from './regexCase';
import {
  NUKE_REGEX_OPTIONS,
  planUserRegex,
  userRegexWarning,
  type LinearRegex,
} from './regexLinear';

// The bot turns this on in apps/bot/src/lib/userRegex.ts.
setFlagsFromString('--enable-experimental-regexp-engine');

function linearOf(source: string, flags: string): LinearRegex {
  const plan = planUserRegex(source, flags);
  if (plan.mode !== 'linear') throw new Error(`${source} /${flags}: ${plan.mode} (${plan.reason})`);
  return plan.linear;
}

function compileLinear(linear: LinearRegex): (text: string) => boolean {
  const pattern = new RegExp(linear.source, `${linear.flags}l`);
  return (text) => pattern.test(linear.fold ? foldCase(text, linear.fold) : text);
}

let seed = 11;
const random = () => {
  seed = (seed * 1103515245 + 12345) % 2 ** 31;
  return seed / 2 ** 31;
};

describe('linear translation', () => {
  const patterns = [
    'abc',
    'k+',
    's.t',
    '^h[aeiou]+y$',
    '[a-z]+\\d',
    '[^a-z]',
    '\\w+\\W\\w',
    '\\bkit\\b',
    '[^\\W]',
    '\\S\\s\\S',
    'µ',
    'μ+',
    '[Π-֠]+',
    'ß',
    'ẞ',
    'σ',
    'ς',
    '[À-ÿ]+',
    '[^À-ÿ]',
    '😀',
    '😀+',
    '.',
    '^.$',
    '^..$',
    'a.b',
    '[😀-😎]',
    '[^😀]',
    'x{2,5}',
    '(?:ab|cd)+e',
    '(a|b)c',
    'ǅ',
    'K',
    'ſ',
    '\\u212a',
    '\\u{1F600}',
    '\\uD83D\\uDE00',
    '[\\u{1F600}-\\u{1F64F}]x',
    '[\\u{10000}-\\u{10FFFF}]',
    'ΐ',
    'ﬅ',
    'ı',
    'İ',
    'I',
    '[\\s\\S]',
    '[\\d-z]',
    '\\x41',
    '\\cJ',
    '\\0',
    'a|',
    '(?<n>z)',
    'a{2}',
    '[\\b]',
    'Ꭰ',
    'ꭰ',
    '𐐀',
    '[𐐀-𐐏]',
    'é{2,}',
    '[^ab]+$',
    '^$',
    '\\.',
    '[-a]',
    '[a-]',
    '\\B',
    '.*a.*b',
    '[\\w-]',
    'a{,2}',
    ']',
    '\\a',
    'b+u+y\\s*f+o+l+l+o+w+e+r+s',
  ];
  const alphabet = [
    ...'abckKsSſµμΜßẞσςΣéÉ',
    '😀',
    '😎',
    '🙏',
    '𐐀',
    '𐐨',
    'K',
    '\n',
    ' ',
    ...' 1xXǅǆǄΐΐﬅﬆıİiIᎠꭰ-_zhyΠπ{},./]',
    '\u0000',
    '\b',
  ];

  it('matches exactly what the original pattern matched', () => {
    let checked = 0;
    for (const source of patterns) {
      for (const flags of ['', 'i', 'u', 'iu', 'ius', 'im', 'su']) {
        let original: RegExp;
        try {
          original = new RegExp(source, flags);
        } catch {
          continue;
        }
        const linear = compileLinear(linearOf(source, flags));
        for (let n = 0; n < 200; n++) {
          const length = Math.floor(random() * 6);
          const text = Array.from(
            { length },
            () => alphabet[Math.floor(random() * alphabet.length)],
          ).join('');
          expect(linear(text), `/${source}/${flags} on ${JSON.stringify(text)}`).toBe(
            original.test(text),
          );
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(50_000);
  });

  it('runs the classic exponential patterns in linear time on 500-character input', () => {
    const cases: [string, string][] = [
      ['(a+)+$', 'i'],
      ['(a+)+$', 'iu'],
      ['(a|a)*$', 'i'],
      ['(a|aa)+$', 'iu'],
      ['([a-zA-Z]+)*$', 'iu'],
      ['(\\w+\\s?)+$', 'iu'],
      ['(.*a){12}', 'iu'],
      ['.*.*.*.*.*x', 'iu'],
      // Round 1's case-folding bypasses of the static check.
      ['(?:µ|[Π-֠])+$', 'i'],
      ['(?:k|[ -∀])+$', 'iu'],
      ['(?:\\u212a|k)+$', 'iu'],
      ['(?:ſ|s)+$', 'iu'],
    ];
    const inputs = [
      `${'a'.repeat(500)}!`,
      `${'µ'.repeat(500)}!`,
      `${'k'.repeat(500)}!`,
      `${'s'.repeat(500)}!`,
      `${'aB'.repeat(250)}!`,
      `${'a '.repeat(250)}!`,
    ];
    for (const [source, flags] of cases) {
      const test = compileLinear(linearOf(source, flags));
      const started = performance.now();
      for (const input of inputs) test(input);
      expect(performance.now() - started, source).toBeLessThan(100);
    }
  });

  it('agrees with the engine on every case-insensitive pair', () => {
    // Scan every character for the characters the real engine matches with
    // it, and check foldCase gives both the same representative.
    const chars: number[] = [];
    for (let cp = 0; cp <= 0x1ffff; cp++) if (cp < 0xd800 || cp > 0xdfff) chars.push(cp);
    const all = chars.map((cp) => String.fromCodePoint(cp)).join('');
    for (const [mode, flags] of [
      ['unicode', 'giu'],
      ['legacy', 'gi'],
    ] as const) {
      const reps = caseRepresentatives(mode);
      const cased = chars.filter((cp) => {
        const c = String.fromCodePoint(cp);
        return (
          (mode === 'unicode' || cp <= 0xffff) && (c.toLowerCase() !== c || c.toUpperCase() !== c)
        );
      });
      // Without `u` the rules only cover the BMP (the first 0xf800 units of `all`).
      const text = mode === 'unicode' ? all : all.slice(0, 0xf800);
      for (const cp of cased) {
        const pattern =
          mode === 'unicode'
            ? new RegExp(`\\u{${cp.toString(16)}}`, flags)
            : new RegExp(`\\u${cp.toString(16).padStart(4, '0')}`, flags);
        for (const match of text.matchAll(pattern)) {
          const other = match[0].codePointAt(0) ?? 0;
          expect(reps.get(other) ?? other, `${mode} ${cp.toString(16)}~${other.toString(16)}`).toBe(
            reps.get(cp) ?? cp,
          );
        }
      }
    }
  });

  it('never throws, and whatever it calls linear compiles with the l flag', () => {
    const pieces = [
      'a',
      'K',
      '(',
      ')',
      '|',
      '*',
      '+',
      '?',
      '{2}',
      '{1,20}',
      '[',
      ']',
      '^',
      '$',
      '.',
      '\\1',
      '\\w',
      '\\b',
      '(?:',
      '(?=',
      '(?<=',
      '(?<n>',
      '\\k<n>',
      '\\p{L}',
      '-',
      'µ',
      '😀',
      '\\u{1F600}',
      '{',
      '}',
    ];
    for (let n = 0; n < 3000; n++) {
      const source = Array.from(
        { length: 1 + Math.floor(random() * 8) },
        () => pieces[Math.floor(random() * pieces.length)],
      ).join('');
      for (const flags of ['', 'i', 'iu', 'u']) {
        const plan = planUserRegex(source, flags);
        if (plan.mode === 'linear') {
          expect(
            () => new RegExp(plan.linear.source, `${plan.linear.flags}l`),
            source,
          ).not.toThrow();
        }
      }
    }
  });
});

describe('planUserRegex', () => {
  it.each([
    ['buy (cheap )?followers', 'iu'],
    ['b+u+y\\s*f+o+l+l+o+w+e+r+s', 'iu'],
    ['(?:[a-z0-9-]+\\.)+[a-z]{2,}', 'iu'],
    ['(?:lol\\s*)+', 'iu'],
    ['^(?:\\W*\\w){1,3}\\W*$', 'iu'],
    ['(a+)+$', 'i'],
    ['\\d{3}-\\d{4}', 'u'],
    ['[😀-🙏]{3,}', 'u'],
  ])('runs %s on the linear engine', (source, flags) => {
    expect(planUserRegex(source, flags).mode).toBe('linear');
  });

  it.each([
    ['(.)\\1{5,}', 'iu', 'a backreference like \\1', 'backreference'],
    ['(?<n>a)\\k<n>', 'iu', 'a backreference like \\k<name>', 'backreference'],
    ['(?=.*a)(?=.*b)', 'iu', 'a lookahead like (?=…)', 'lookahead'],
    ['(?<=@)\\w+', 'iu', 'a lookbehind like (?<=…)', 'lookbehind'],
    ['\\p{L}+', 'iu', 'a Unicode property class like \\p{L}', '\\p{…}'],
  ])('skips %s and says which part to remove', (source, flags, what, part) => {
    const plan = planUserRegex(source, flags);
    expect(plan.mode).toBe('skip');
    if (plan.mode === 'skip') {
      expect(plan.message).toBe(
        `This pattern uses ${what}, which the bot can’t run safely, so it’s ignored. Remove the ${part} part.`,
      );
      expect(plan.reason).toBe(
        `It uses ${what}, which the bot can’t run safely. Remove the ${part} part.`,
      );
    }
  });

  it.each([
    ['\\w{3,30}', 'iu', /counted repeat over 16.*keep the count at 16 or less/],
    ['(?:ab{2}){9}', 'iu', /nested counted repeats/],
    ['[a-z]+', 'iv', /the v flag/],
  ])('skips %s too, with a fix', (source, flags, message) => {
    const plan = planUserRegex(source, flags);
    expect(plan.mode).toBe('skip');
    if (plan.mode === 'skip') expect(plan.message).toMatch(message);
  });

  it('skips round 2’s backtracking bypasses instead of judging them', () => {
    // Lookbehinds run right to left over what the repeats before them ate: a
    // static check read them forwards and let these through (66 s per message).
    for (const [source, flags] of [
      ['a+a+(?<=\\W[^b]*)', 'i'],
      ['a+a+(?<=\\W[^b]*)', 'iu'],
      ['a+(?<=\\W[^b]*[^b]*)', 'iu'],
      ['a+(?<=\\W[^b]*)', 'i'],
    ] as const) {
      const plan = planUserRegex(source, flags);
      expect(plan.mode, source).toBe('skip');
      if (plan.mode === 'skip') expect(plan.message).toMatch(/lookbehind/);
    }
    // Inline modifiers: Node 20 refuses the syntax, Node 23+ takes it. Either
    // way it never runs.
    for (const source of ['(?i:(?:a|A)+)$', '(?i:(?:K|k)+)$', '(?-i:a)+']) {
      const plan = planUserRegex(source, 'u');
      expect(plan.mode, source).toBe('skip');
      if (plan.mode === 'skip') expect(plan.message).toMatch(/inline modifier|isn’t a valid regex/);
    }
  });

  it('skips invalid and too-long patterns', () => {
    expect(planUserRegex('(', 'iu')).toMatchObject({
      mode: 'skip',
      message: 'That isn’t a valid regex.',
    });
    expect(planUserRegex('a'.repeat(501), 'i', NUKE_REGEX_OPTIONS)).toMatchObject({
      mode: 'skip',
      message: 'That pattern is too long (max 500 characters).',
    });
    expect(planUserRegex('a'.repeat(500), 'i', NUKE_REGEX_OPTIONS).mode).toBe('linear');
  });

  it('plans patterns full of wide case-insensitive classes in a few milliseconds', () => {
    const wide = '[A-\\uffff]';
    for (const flags of ['i', 'iu']) {
      for (const source of [
        wide.repeat(Math.floor(200 / wide.length)),
        `(?=x1)${wide.repeat(18)}`,
        '[\\u0000-\\uffff]'.repeat(120),
      ]) {
        const started = performance.now();
        const plan = planUserRegex(source, flags);
        expect(performance.now() - started, `${source} /${flags}`).toBeLessThan(100);
        expect(['linear', 'skip']).toContain(plan.mode);
      }
    }
  });

  it('warns on the dashboard only when a pattern will be ignored', () => {
    expect(userRegexWarning('buy followers', 'iu')).toBeNull();
    expect(userRegexWarning('(a+)+$', 'iu')).toBeNull();
    expect(userRegexWarning('(.)\\1{5,}', 'iu')).toBe(
      'This pattern uses a backreference like \\1, which the bot can’t run safely, so it’s ignored. Remove the backreference part.',
    );
    expect(userRegexWarning('(?=x)(a+)+$', 'iu')).toMatch(/uses a lookahead.*so it’s ignored/);
    expect(userRegexWarning('a{1,40}', 'i', NUKE_REGEX_OPTIONS)).toMatch(/counted repeat/);
  });

  it('leaves saved configs valid: every pattern isValidRegex took still parses', () => {
    const config = twitchChatConfigSchema.parse({
      blockedTerms: {
        terms: [
          { id: 'a', phrase: '/(a+)+$/', regex: true },
          { id: 'b', phrase: '/(.)\\1{5,}/i', regex: true },
          { id: 'c', phrase: '/(?=x)(a+)+$/', regex: true },
        ],
      },
      keywords: [{ id: 'k', name: 'k', groups: [['regex:(a|aa)+\\1']], response: 'hi' }],
    });
    expect(config.blockedTerms.terms).toHaveLength(3);
    expect(isValidRegex('(?=x)(a+)+$')).toBe(true);
  });
});
