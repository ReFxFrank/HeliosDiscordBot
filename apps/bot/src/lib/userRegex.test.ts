import { afterEach, describe, expect, it, vi } from 'vitest';
import { NUKE_REGEX_OPTIONS } from '@refx/shared';
import { logger } from '../logger';
import {
  compileUserRegex,
  compileUserRegexOrSkip,
  linearEngineAvailable,
  MESSAGE_BUDGET_MS,
  resetUserRegexBudget,
  type UserRegex,
} from './userRegex';

function compiled(source: string, flags: string, options = {}): UserRegex {
  const result = compileUserRegex(source, flags, options);
  if (!result.ok) throw new Error(`${source}: ${result.reason}`);
  return result.regex;
}

afterEach(() => {
  vi.restoreAllMocks();
  resetUserRegexBudget();
});

const inputs = [
  `${'a'.repeat(499)}!`,
  `${'µ'.repeat(499)}!`,
  `${'k'.repeat(499)}!`,
  `${'s'.repeat(499)}!`,
  `${'aB'.repeat(249)}!`,
  `${'a '.repeat(249)}!`,
];

describe('compileUserRegex', () => {
  it('has the linear-time engine on this Node', () => {
    expect(linearEngineAvailable()).toBe(true);
  });

  it('runs the known exponential patterns on the linear engine, fast, on 500-character messages', () => {
    const cases: [string, string][] = [
      ['(a+)+$', 'i'],
      ['(a+)+$', 'iu'],
      ['(a|a)*$', 'i'],
      ['(a|aa)+$', 'iu'],
      ['([a-zA-Z]+)*$', 'iu'],
      ['(\\w+\\s?)+$', 'iu'],
      ['.*.*.*.*.*x', 'iu'],
      // Round 1's case-folding bypasses of the old static check.
      ['(?:µ|[Π-֠])+$', 'i'],
      ['(?:k|[ -∀])+$', 'iu'],
      ['(?:\\u212a|k)+$', 'iu'],
      ['(?:ſ|s)+$', 'iu'],
    ];
    for (const [source, flags] of cases) {
      const regex = compiled(source, flags);
      const started = performance.now();
      for (const input of inputs) regex.test(input, `${source}${input}`);
      expect(performance.now() - started, source).toBeLessThan(50);
    }
    // And they still match what they should.
    expect(compiled('(a+)+$', 'i').test('xxAAA')).toBe(true);
    expect(compiled('(?:µ|[Π-֠])+$', 'i').test('μ')).toBe(true);
    expect(compiled('(?:\\u212a|k)+$', 'iu').test('K')).toBe(true);
  });

  it('never runs a pattern the linear engine can’t: it is refused, with the part to remove', () => {
    const cases: [string, string, RegExp][] = [
      ['(.)\\1{5,}', 'iu', /backreference/],
      ['(?<=@)\\w+', 'iu', /lookbehind/],
      ['(?=x)(a+)+$', 'iu', /lookahead/],
      ['\\w{3,30}', 'iu', /counted repeat/],
      // Round 2's bypasses: lookbehinds the old check read forwards (66 s on
      // one 500-'a' message), and inline modifiers it ignored.
      ['a+a+(?<=\\W[^b]*)', 'i', /lookbehind/],
      ['a+(?<=\\W[^b]*[^b]*)', 'iu', /lookbehind/],
      ['(?i:(?:a|A)+)$', 'u', /inline modifier|valid regex/],
    ];
    for (const [source, flags, why] of cases) {
      const result = compileUserRegex(source, flags);
      expect(result.ok, source).toBe(false);
      if (!result.ok) expect(result.reason, source).toMatch(why);
    }
    expect(compileUserRegex('(', 'i')).toEqual({ ok: false, reason: 'It isn’t a valid regex.' });
    expect(compileUserRegex('a'.repeat(501), 'i', NUKE_REGEX_OPTIONS).ok).toBe(false);
    expect(compileUserRegex('.*.*x', 'i', NUKE_REGEX_OPTIONS).ok).toBe(true);
  });

  it('compiles each pattern once, however often config syncs', () => {
    const first = compileUserRegex('buy (cheap )?followers', 'iu');
    expect(compileUserRegex('buy (cheap )?followers', 'iu')).toBe(first);
    expect(compileUserRegex('buy (cheap )?followers', 'giu')).toBe(first);
    expect(compileUserRegex('buy (cheap )?followers', 'u')).not.toBe(first);
  });

  it('gives the engine at most 1000 characters', () => {
    const text = `${'a'.repeat(1200)}x`;
    expect(compiled('a*x', 'u').test(text)).toBe(false);
    expect(compiled('a*x', 'u').test(text.slice(-900))).toBe(true);
  });

  it('logs a skipped pattern once', () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    expect(compileUserRegexOrSkip('(?=y)(a+)+$', 'iu', 'test')).toBeNull();
    expect(compileUserRegexOrSkip('(?=y)(a+)+$', 'iu', 'test')).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

describe('time budget', () => {
  /** Every performance.now() call moves the clock 10 ms, so each check costs 10 ms. */
  function slowClock(start = 1_000_000): void {
    let now = start;
    vi.spyOn(performance, 'now').mockImplementation(() => (now += 10));
  }

  it('shares one budget between every pattern checked for the same message, and only that message', () => {
    vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const regex = compiled('a', 'u');
    slowClock();
    const results = Array.from({ length: 10 }, () => regex.test('a', 'message one'));
    const allowed = Math.ceil(MESSAGE_BUDGET_MS / 10);
    expect(results.slice(0, allowed).every(Boolean)).toBe(true);
    expect(results.slice(allowed).some(Boolean)).toBe(false);
    // The next message (any channel) gets its own budget at once.
    expect(regex.test('a', 'message two')).toBe(true);
  });

  it('never fails every channel at once: a stream of messages keeps its checks', () => {
    vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const regex = compiled('a', 'u');
    slowClock();
    let passed = 0;
    for (let n = 0; n < 100; n++) if (regex.test('a', `message ${n}`)) passed++;
    expect(passed).toBe(100);
  });

  it('logs the first time a message runs out, even right after startup', () => {
    const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
    const regex = compiled('a', 'u');
    slowClock(100); // performance.now() starts near 0 when the bot starts
    for (let n = 0; n < 10; n++) regex.test('a', 'flood');
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
