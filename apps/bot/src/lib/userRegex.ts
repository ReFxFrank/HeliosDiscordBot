import { setFlagsFromString } from 'node:v8';
import { foldCase, planUserRegex, type CaseFoldMode, type UserRegexOptions } from '@refx/shared';
import { logger } from '../logger';

/**
 * Every regex a person typed (!nuke /…/, keyword `regex:` phrases, regex
 * blocked terms) runs through here. One process serves every server's Twitch
 * chat, the Discord gateway and the FiveM API, and a backtracking regex can't
 * be interrupted, so:
 *
 * - patterns run only on V8's linear-time engine (the `l` flag), translated by
 *   planUserRegex(). There, a test costs time proportional to pattern × text
 *   whatever the input, so nothing can blow up;
 * - a pattern that engine can't run (backreferences, lookarounds, inline
 *   modifiers like (?i:…), big counted repeats, \p{…}) is never run at all: it
 *   is skipped, with one warning logged per pattern, and the dashboard tells
 *   the manager which part to remove;
 * - compiled patterns are cached by source and flags, so the config sync every
 *   two minutes doesn't translate them again;
 * - all user patterns checked against one chat message share a time budget
 *   (MESSAGE_BUDGET_MS). When that runs out, the remaining user regex checks
 *   for that one message count as no match: the message isn't punished by
 *   them, but plain and wildcard blocked terms still run, and the next message
 *   (in any channel) starts with a full budget. Nothing is skipped beyond the
 *   message that used the time up.
 */

/** Text longer than this is cut before the engine sees it (chat lines are ≤ 500). */
const INPUT_MAX = 1000;
/** All user patterns tested for one chat message, combined. */
export const MESSAGE_BUDGET_MS = 50;
/** Checks of one message share a budget until another message comes or this much time passes. */
const MESSAGE_WINDOW_MS = 250;

let linearEngine: boolean | null = null;

/**
 * Turn on V8's linear-time engine (the `l` flag). It's a V8 flag, so it's set
 * once, before the first user regex is compiled; this module calls it on load.
 */
export function linearEngineAvailable(): boolean {
  if (linearEngine === null) {
    try {
      setFlagsFromString('--enable-experimental-regexp-engine');
      // eslint-disable-next-line no-invalid-regexp -- `l` exists once the flag above is set
      linearEngine = new RegExp('a+$', 'l').test('aaa');
    } catch {
      linearEngine = false;
    }
    if (!linearEngine) {
      logger.warn(
        'V8’s linear-time regex engine is unavailable: user regexes (regex blocked terms, keyword regex: phrases, !nuke /regex/) are switched off',
      );
    }
  }
  return linearEngine;
}
linearEngineAvailable();

// ── Time budget ─────────────────────────────────────────────────────────────

let message = { key: '', started: 0, spent: 0 };
let lastBudgetWarning = -Infinity;
let skippedOverBudget = 0;

function withinBudget(key: string, now: number): boolean {
  if (key !== message.key || now - message.started > MESSAGE_WINDOW_MS) {
    message = { key, started: now, spent: 0 };
  }
  if (message.spent < MESSAGE_BUDGET_MS) return true;
  skippedOverBudget++;
  if (now - lastBudgetWarning > 60_000) {
    lastBudgetWarning = now;
    logger.warn(
      { skipped: skippedOverBudget, messageMs: Math.round(message.spent) },
      'A chat message used up its user regex time budget: its remaining regex blocked-term, keyword or nuke checks were skipped',
    );
    skippedOverBudget = 0;
  }
  return false;
}

/** Forget what was spent (for tests). */
export function resetUserRegexBudget(): void {
  message = { key: '', started: 0, spent: 0 };
  lastBudgetWarning = -Infinity;
  skippedOverBudget = 0;
}

// ── Compiling ───────────────────────────────────────────────────────────────

export interface UserRegex {
  readonly source: string;
  readonly flags: string;
  /**
   * Whether `text` matches. `messageKey` names the chat message the check is
   * for (default: `text` itself); every user pattern tested for the same
   * message shares its time budget. False when the budget is used up.
   */
  test(text: string, messageKey?: string): boolean;
}

export type UserRegexResult = { ok: true; regex: UserRegex } | { ok: false; reason: string };

/**
 * Recently folded texts: one message (and its lookalike variants) is tested
 * against every pattern in turn.
 */
const foldCache: Record<CaseFoldMode, Map<string, string>> = {
  unicode: new Map(),
  legacy: new Map(),
};

function folded(text: string, mode: CaseFoldMode): string {
  const cache = foldCache[mode];
  let out = cache.get(text);
  if (out === undefined) {
    out = foldCase(text, mode);
    if (cache.size >= 8) cache.delete(cache.keys().next().value as string);
    cache.set(text, out);
  }
  return out;
}

function compile(source: string, flags: string, options: UserRegexOptions): UserRegexResult {
  if (!linearEngineAvailable()) {
    return {
      ok: false,
      reason: 'User regexes are off: this Node has no linear-time regex engine.',
    };
  }
  const plan = planUserRegex(source, flags, options);
  if (plan.mode === 'skip') return { ok: false, reason: plan.reason };
  const { linear } = plan;
  let pattern: RegExp;
  try {
    pattern = new RegExp(linear.source, `${linear.flags}l`);
  } catch {
    // This V8 refused the translation. Never fall back to the backtracking engine.
    return { ok: false, reason: 'The bot’s safe regex engine can’t run it. Simplify the pattern.' };
  }
  const fold = linear.fold;
  return {
    ok: true,
    regex: {
      source,
      flags,
      test(text, messageKey = text) {
        const started = performance.now();
        if (!withinBudget(messageKey, started)) return false;
        const input = text.length > INPUT_MAX ? text.slice(0, INPUT_MAX) : text;
        try {
          return pattern.test(fold ? folded(input, fold) : input);
        } finally {
          message.spent += performance.now() - started;
        }
      },
    },
  };
}

/**
 * Compiled patterns (and refusals) by flags, length limit and source. A
 * compiled regex holds no state (no g or y flag), so channels share them.
 */
const compiled = new Map<string, UserRegexResult>();
/** More than the most user patterns one config can hold (10,000 keyword phrases). */
const COMPILED_MAX = 20_000;

/**
 * Compile a user regex for chat. A pattern the linear engine can't run comes
 * back `ok: false` with the reason; it is never run on the backtracking engine.
 */
export function compileUserRegex(
  source: string,
  flags = '',
  options: UserRegexOptions = {},
): UserRegexResult {
  const clean = flags.replace(/[gyd]/g, '');
  const key = `${clean}\u0000${options.maxLength ?? ''}\u0000${source}`;
  let result = compiled.get(key);
  if (!result) {
    result = compile(source, clean, options);
    if (compiled.size >= COMPILED_MAX) compiled.delete(compiled.keys().next().value as string);
    compiled.set(key, result);
  }
  return result;
}

const warned = new Set<string>();

/**
 * compileUserRegex for saved config: null when the pattern can't run on the
 * linear engine, logging why once per pattern.
 */
export function compileUserRegexOrSkip(
  source: string,
  flags: string,
  where: string,
  options: UserRegexOptions = {},
): UserRegex | null {
  const result = compileUserRegex(source, flags, options);
  if (result.ok) return result.regex;
  const key = `${where}\u0000${flags}\u0000${source}`;
  if (!warned.has(key)) {
    if (warned.size > 1000) warned.clear();
    warned.add(key);
    logger.warn(
      { where, pattern: source.slice(0, 200), flags, reason: result.reason },
      'Skipping a user regex the bot can’t run safely',
    );
  }
  return null;
}
