import type { TwitchKeyword } from '@refx/shared';
import { compileUserRegexOrSkip } from '../userRegex';

/**
 * Keyword matching, Fossabot style. Each phrase may carry flags in front:
 * `regex:`, `sensitive:` and `negative:` (any order, chainable). A plain phrase
 * matches anywhere, ignoring case and spaces. A group matches when all of its
 * phrases match; the keyword fires when any group matches.
 */

interface CompiledPhrase {
  negative: boolean;
  /** `message`: the chat message this check is for, so its regexes share one time budget. */
  test: (text: string, message?: string) => boolean;
}

export interface CompiledKeyword {
  keyword: TwitchKeyword;
  groups: CompiledPhrase[][];
}

const squash = (value: string) => value.replace(/\s+/g, '');

export function compilePhrase(raw: string): CompiledPhrase | null {
  let rest = raw;
  const flags = new Set<string>();
  for (;;) {
    const match = rest.match(/^(regex|sensitive|negative):/i);
    if (!match?.[1]) break;
    flags.add(match[1].toLowerCase());
    rest = rest.slice(match[0].length);
  }
  if (!rest) return null;
  const sensitive = flags.has('sensitive');
  if (flags.has('regex')) {
    // Runs on every chat message on the thread all servers share: only on the
    // linear-time engine, or skipped (like an invalid one) when that can't run it.
    const pattern = compileUserRegexOrSkip(rest, sensitive ? 'u' : 'iu', 'keyword');
    if (!pattern) return null;
    return {
      negative: flags.has('negative'),
      test: (text, message) => pattern.test(text, message),
    };
  }
  const needle = squash(sensitive ? rest : rest.toLowerCase());
  return {
    negative: flags.has('negative'),
    test: (text) => squash(sensitive ? text : text.toLowerCase()).includes(needle),
  };
}

export function compileKeywords(keywords: TwitchKeyword[]): CompiledKeyword[] {
  return keywords
    .filter((keyword) => keyword.enabled)
    .map((keyword) => ({
      keyword,
      groups: keyword.groups
        .map((group) => group.map(compilePhrase).filter((p): p is CompiledPhrase => p !== null))
        .filter((group) => group.length > 0),
    }))
    .filter((compiled) => compiled.groups.length > 0);
}

export function keywordMatches(
  compiled: CompiledKeyword,
  message: string,
  username: string,
  /** Names this chat message for the regex time budget; defaults to the text. */
  messageKey: string = message,
): boolean {
  const targets =
    compiled.keyword.target === 'message'
      ? [message]
      : compiled.keyword.target === 'username'
        ? [username]
        : [message, username];
  return compiled.groups.some((group) =>
    group.every((phrase) => {
      const hit = targets.some((text) => phrase.test(text, messageKey));
      return phrase.negative ? !hit : hit;
    }),
  );
}
