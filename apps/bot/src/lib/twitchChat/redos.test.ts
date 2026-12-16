import { afterEach, describe, expect, it, vi } from 'vitest';
import { isValidRegex, twitchChatConfigSchema } from '@refx/shared';
import { logger } from '../../logger';
import { resetUserRegexBudget } from '../userRegex';
import { parseMastodonHandle } from './external';
import { compileBlockedTerms, findBlockedTerm, wildcardMatcher } from './filters';
import { compileKeywords, compilePhrase, keywordMatches } from './keywords';
import { NUKE_BUDGET_MS_PER_SECOND, parseNuke } from './nuke';

/** Fails the test if `run` takes longer than `ms`. */
function quick(ms: number, run: () => void): void {
  const started = performance.now();
  run();
  expect(performance.now() - started).toBeLessThan(ms);
}

const hostile = `${'a'.repeat(480)}!`;

/** Patterns that only the backtracking engine could run, some of which freeze it. */
const unrunnable = [
  '(?=a)(a+)+$',
  '(a|aa)+\\1',
  '(.)\\1{5,}',
  // Round 2: lookbehinds run right to left over what the repeats before them
  // ate, which the old static check missed (66 s for one 500-'a' message).
  'a+a+(?<=\\W[^b]*)',
  'a+(?<=\\W[^b]*[^b]*)',
  'a+(?<=\\W[^b]*)',
  // Round 2: inline modifiers (Node 23+ syntax) the old check ignored.
  '(?i:(?:a|A)+)$',
];

afterEach(() => {
  vi.restoreAllMocks();
  resetUserRegexBudget();
});

describe('nuke regexes', () => {
  it('runs catastrophic-looking patterns on the linear engine, so they can’t freeze the bot', () => {
    for (const pattern of ['/(a+)+$/', '/(a|aa)+$/', '/.*.*x/', '/(?:µ|[Π-֠])+$/']) {
      const spec = parseNuke([pattern, '1s', 'delete', '-r=1h']);
      if ('error' in spec) throw new Error(`${pattern}: ${spec.error}`);
      quick(500, () => {
        expect(spec.pattern.test(hostile)).toBe(false);
        spec.pattern.test(`${'µ'.repeat(480)}!`);
      });
    }
  });

  it('refuses every pattern the linear engine can’t run, and says what to remove', () => {
    for (const source of unrunnable) {
      const spec = parseNuke([`/${source}/`, '1s', 'delete', '-r=1h']);
      expect('error' in spec, source).toBe(true);
      if ('error' in spec) {
        expect(spec.error).toMatch(/^That regex can’t be used for a nuke\. It /);
      }
    }
    const spec = parseNuke(['/(.)\\1{5,}/', '2m']);
    if (!('error' in spec)) throw new Error('backreference accepted');
    expect(spec.error).toBe(
      'That regex can’t be used for a nuke. It uses a backreference like \\1, which the bot can’t run safely. Remove the backreference part.',
    );
  });

  it('still takes everyday patterns and plain phrases', () => {
    const spec = parseNuke(['/some.+bad/', '2m', 'ban']);
    if ('error' in spec) throw new Error(spec.error);
    expect(spec.pattern.test('SOME very BAD thing')).toBe(true);
    quick(500, () => spec.pattern.test(hostile));

    const plain = parseNuke(['(a+)+$', '2m']);
    if ('error' in plain) throw new Error(plain.error);
    expect(plain.pattern.test('typed (a+)+$ literally')).toBe(true);
  });

  it('caps one nuke’s regex time per second, without touching other nukes', () => {
    vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const first = parseNuke(['/a/', '1s']);
    const second = parseNuke(['/a/', '1s']);
    if ('error' in first || 'error' in second) throw new Error('nuke refused');
    let now = 1_000_000;
    vi.spyOn(performance, 'now').mockImplementation(() => (now += 5));
    // Each test reads the clock four times (nuke and message budget): 15 ms each.
    expect(NUKE_BUDGET_MS_PER_SECOND).toBeLessThan(1000);
    let hits = 0;
    for (let n = 0; n < 100; n++) if (first.pattern.test(`a ${n}`)) hits++;
    expect(hits).toBeGreaterThan(0);
    expect(hits).toBeLessThan(100);
    expect(second.pattern.test('a again')).toBe(true);
  });
});

describe('keyword regexes', () => {
  it('runs catastrophic-looking regex phrases safely and skips the ones the linear engine can’t run', () => {
    vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const exponential = compilePhrase('regex:(a|aa)+$');
    expect(exponential).not.toBeNull();
    quick(500, () => expect(exponential?.test(hostile)).toBe(false));
    expect(exponential?.test('xaaa')).toBe(true);
    expect(compilePhrase('regex:^!?hi$')?.test('hi')).toBe(true);
    for (const source of unrunnable) {
      expect(compilePhrase(`regex:${source}`), source).toBeNull();
      expect(compilePhrase(`sensitive:regex:${source}`), source).toBeNull();
    }
    const compiled = compileKeywords(
      twitchChatConfigSchema.parse({
        keywords: [
          { id: 'k', name: 'k', groups: [['regex:(a+)+\\1']], response: 'hi' },
          { id: 'k2', name: 'k2', groups: [['regex:(a+)+$']], response: 'hi' },
        ],
      }).keywords,
    );
    expect(compiled.map((c) => c.keyword.id)).toEqual(['k2']);
    const [only] = compiled;
    if (!only) throw new Error('keyword k2 missing');
    quick(500, () => expect(keywordMatches(only, hostile, 'someone')).toBe(false));
  });
});

describe('blocked terms', () => {
  it('runs exponential regex terms in linear time, skips unrunnable ones, keeps the rest working', () => {
    vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const matcher = compileBlockedTerms(
      twitchChatConfigSchema.parse({
        blockedTerms: {
          terms: [
            { id: 'evil', phrase: '/(a+)+$/', regex: true },
            // Node 20 can't parse (?i:…), so the dashboard can't save it there.
            ...unrunnable
              .filter(isValidRegex)
              .map((source, n) => ({ id: `skip${n}`, phrase: `/${source}/i`, regex: true })),
            { id: 'ok', phrase: '/buy (cheap )?followers/i', regex: true },
            { id: 'plain', phrase: 'frog' },
          ],
        },
      }).blockedTerms,
    );
    expect(matcher.terms.map((t) => t.term.id)).toEqual(['evil', 'ok', 'plain']);
    quick(500, () => expect(findBlockedTerm(matcher, hostile)).toBeNull());
    quick(500, () => expect(findBlockedTerm(matcher, `${'a'.repeat(500)}`)?.id).toBe('evil'));
    expect(findBlockedTerm(matcher, 'buy followers')?.id).toBe('ok');
    expect(findBlockedTerm(matcher, 'xaa')?.id).toBe('evil');
    expect(findBlockedTerm(matcher, 'a fr0g!')?.id).toBe('plain');
  });

  it('keeps plain terms working when the regex time budget runs out', () => {
    vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const matcher = compileBlockedTerms(
      twitchChatConfigSchema.parse({
        blockedTerms: {
          terms: [
            ...Array.from({ length: 20 }, (_, n) => ({
              id: `r${n}`,
              phrase: `/zz${n}/`,
              regex: true,
            })),
            { id: 'plain', phrase: 'frog' },
          ],
        },
      }).blockedTerms,
    );
    let now = 1_000_000;
    vi.spyOn(performance, 'now').mockImplementation(() => (now += 10));
    expect(findBlockedTerm(matcher, 'a frog')?.id).toBe('plain');
    // The next message starts with a full budget.
    expect(findBlockedTerm(matcher, 'zz0')?.id).toBe('r0');
  });

  it('matches wildcard terms in linear time however many wildcards they have', () => {
    const matcher = compileBlockedTerms(
      twitchChatConfigSchema.parse({
        blockedTerms: { terms: [{ id: 'w', phrase: 'a*a*a*a*a*a*a*a*a*a*b' }] },
      }).blockedTerms,
    );
    quick(500, () => expect(findBlockedTerm(matcher, 'a'.repeat(500))).toBeNull());
    quick(500, () => expect(findBlockedTerm(matcher, `${'a'.repeat(499)}b`)?.id).toBe('w'));
    expect(findBlockedTerm(matcher, 'aaaaaaaaaaxb')?.id).toBe('w');
  });

  it('stays fast with a full list of hostile wildcard terms', () => {
    // 500 terms of 200 characters whose parts are all in the message: no
    // quick rejection, so every term runs its full pass on every variant.
    const terms = Array.from({ length: 500 }, (_, n) => ({
      id: `t${n}`,
      phrase: `${'a'.repeat(198)}*b`,
    }));
    const matcher = compileBlockedTerms(
      twitchChatConfigSchema.parse({ blockedTerms: { terms } }).blockedTerms,
    );
    const message = `${'a'.repeat(300)},b,${'A'.repeat(196)}`;
    findBlockedTerm(matcher, message); // warm up
    // Generous limits: this guards against blow-ups (seconds), and the full
    // suite runs files in parallel, so a busy machine adds tens of ms.
    quick(1000, () => expect(findBlockedTerm(matcher, `${message}.`)).toBeNull());
    // An everyday list against an everyday message is far cheaper.
    const everyday = compileBlockedTerms(
      twitchChatConfigSchema.parse({
        blockedTerms: {
          terms: Array.from({ length: 500 }, (_, n) => ({ id: `e${n}`, phrase: `bad*word${n}` })),
        },
      }).blockedTerms,
    );
    findBlockedTerm(everyday, 'warm up');
    quick(250, () =>
      expect(findBlockedTerm(everyday, 'hello chat, how is everyone doing tonight?')).toBeNull(),
    );
    // "-" isn't a letter, and the lookalike pass reads the 7 as a t.
    expect(findBlockedTerm(everyday, 'what a BAD-word7')).toBeNull();
    expect(findBlockedTerm(everyday, 'what a BADxxword7')?.id).toBe('e7');
  });

  it('means exactly what the old wildcard regex meant', () => {
    const oldRegex = (phrase: string) =>
      new RegExp(
        phrase
          .toLowerCase()
          .split('*')
          .map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
          .join('[\\p{L}\\p{N}]*'),
        'iu',
      );
    const phrases = [
      'bad*word',
      'f*ck',
      '*frog*',
      'a*b*c',
      'x',
      'two words',
      'a b*c',
      'é*Ü',
      '**z',
      'σ*k',
      'ſ',
      'ΐ',
      'ι*x',
      'ͅ',
      'a*bc*de*f',
    ];
    const alphabet = [
      'a',
      'b',
      'c',
      'x',
      'f',
      'r',
      'o',
      'g',
      ' ',
      '1',
      'é',
      'Ü',
      '-',
      'k',
      'z',
      'C',
      'σ',
      'ς',
      'Σ',
      'K',
      's',
      'ſ',
      'ΐ',
      'ΐ',
      '😀',
      'ͅ',
      'ι',
      'Ι',
      'd',
      'e',
    ];
    let seed = 7;
    const random = () => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed / 2 ** 31;
    };
    const fuzz = (phrase: string, letters: string[], maxLength: number, runs: number) => {
      const linear = wildcardMatcher(phrase);
      const regex = oldRegex(phrase);
      for (let n = 0; n < runs; n++) {
        const length = Math.floor(random() * maxLength);
        const text = Array.from(
          { length },
          () => letters[Math.floor(random() * letters.length)],
        ).join('');
        expect(linear(text), `${phrase} on ${JSON.stringify(text)}`).toBe(regex.test(text));
      }
    };
    for (const phrase of phrases) fuzz(phrase, alphabet, 14, 400);
    // Terms longer than 32 characters span several words of the automaton.
    for (const phrase of [
      `${'a*'.repeat(40)}b`,
      `${'ab'.repeat(20)}*c`,
      `${'ab*'.repeat(13)}ba`,
      'a'.repeat(33),
      `x${'a'.repeat(31)}*${'a'.repeat(31)}y`,
    ]) {
      fuzz(phrase, ['a', 'a', 'a', 'b', 'c', 'A', ' ', 'x', 'y', 'B'], 120, 600);
    }
    expect(wildcardMatcher('*')('anything')).toBe(true);
    expect(wildcardMatcher('f*ck')('F0CK')).toBe(true);
    expect(wildcardMatcher('f*ck')('f ck')).toBe(false);
  });
});

describe('parseMastodonHandle', () => {
  it('reads name@instance and refuses IP addresses', () => {
    expect(parseMastodonHandle('@Gargron@Mastodon.social')).toEqual({
      user: 'Gargron',
      instance: 'mastodon.social',
    });
    expect(parseMastodonHandle('x@172.18.0.1')).toBeNull();
    expect(parseMastodonHandle('x@10.0.0.5')).toBeNull();
    expect(parseMastodonHandle('x@evil.test:8080')).toBeNull();
    expect(parseMastodonHandle('nope')).toBeNull();
  });
});
