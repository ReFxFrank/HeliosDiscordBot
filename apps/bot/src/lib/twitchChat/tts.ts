/**
 * Pure helpers for Twitch text to speech: cleaning viewer text so it is safe
 * and pleasant to read aloud, the "<name> says:" prefix, EventSub fragments,
 * WAV length and the Piper speed setting. The TTS service does the I/O.
 */
import { TWITCH_DEFAULT_LOOKALIKES, type TwitchTtsLanguage } from '@refx/shared';

export type TtsCleanResult = { ok: true; text: string } | { ok: false; reason: string };

type Lookalikes = Readonly<Record<string, string>>;

export interface TtsCleanOptions {
  maxChars: number;
  blockedWords: readonly string[];
  /** Characters read as letters when matching blocked words (default: the channel defaults). */
  lookalikes?: Lookalikes;
}

/** Longest raw input looked at (Twitch messages are 500 characters at most). */
const MAX_INPUT = 2_000;
/** Longer words are cut to this many characters. */
const MAX_TOKEN = 30;
/** Same word more than this many times in a row is cut back to it. */
const MAX_IN_A_ROW = 3;
/** Any word appearing more than this many times rejects the message. */
const MAX_OCCURRENCES = 15;

/**
 * Zero-width, bidi and other invisible characters. `\p{Cf}` covers
 * U+200B–U+200F, U+202A–U+202E, U+2060–U+2064, U+2066–U+2069, U+FEFF, the
 * soft hyphen and emoji tag characters. Default-ignorable code points add the
 * blank letters that would otherwise split a word unseen: the Hangul fillers
 * U+115F, U+1160, U+3164 and U+FFA0 (NFKC turns the last two into U+1160),
 * U+034F, U+17B4/U+17B5 and the Mongolian selectors.
 */
const INVISIBLE = /[\p{Cf}\p{Default_Ignorable_Code_Point}]/gu;
const CONTROL_SPACE = /[\t\n\v\f\r\u0085]/g;
const CONTROL = /\p{Cc}/gu;
const MARKS = /\p{M}/gu;
const BRAILLE = /[\u{2800}-\u{28FF}]/u;
const BRAILLE_ALL = /[\u{2800}-\u{28FF}]/gu;

/** Same TLD list as the links filter in filters.ts. */
const COMMON_TLDS =
  'com|net|org|tv|gg|io|co|me|ly|be|us|uk|de|xyz|app|dev|info|biz|link|live|shop|site|online|store|club|ru|cn|fr|ca|au|in|jp|gl|to|sh|tk|ml|ga|cf|gq|lol|fun|top|page|stream';
const URL_PATTERN = new RegExp(
  String.raw`(?:https?:\/\/[^\s]+)|(?:www\.[^\s]+)|(?:\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:${COMMON_TLDS})\b(?:\/[^\s]*)?)`,
  'gi',
);

/** Emoji, skin tones, flags, keycap and variation selectors, ZWJ. */
const EMOJI =
  /[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}\u{FE00}-\u{FE0F}\u{20E3}]|\u{200D}/gu;
/** Square brackets (Piper reads `[[ … ]]` as raw phonemes), angle and curly brackets. */
const BRACKETS = /[[\]<>{}]/g;
/** Three or more of the same non-digit character ("woooow", "!!!!"). */
const CHAR_RUN = /(\P{N})\1{2,}/gu;
const DIGIT_RUN = /\p{Nd}{7,}/gu;
/** Scripts written without spaces between words. */
const NO_SPACES = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u;

/**
 * Cyrillic, Greek and small-capital letters that look like Latin ones (after
 * lowercasing). Only used for matching blocked words; the text is read as is.
 */
const CONFUSABLES: Lookalikes = {
  // Cyrillic а в е к о р с у х і ј ѕ һ ԁ ԛ ԝ
  а: 'a',
  в: 'b',
  е: 'e',
  к: 'k',
  о: 'o',
  р: 'p',
  с: 'c',
  у: 'y',
  х: 'x',
  і: 'i',
  ј: 'j',
  ѕ: 's',
  һ: 'h',
  ԁ: 'd',
  ԛ: 'q',
  ԝ: 'w',
  // Greek α ε ι κ ν ο ρ τ υ
  α: 'a',
  ε: 'e',
  ι: 'i',
  κ: 'k',
  ν: 'v',
  ο: 'o',
  ρ: 'p',
  τ: 't',
  υ: 'u',
  // Small capitals ᴀ ʙ ᴄ ᴅ ᴇ ꜰ ɢ ʜ ɪ ᴊ ᴋ ʟ ᴍ ɴ ᴏ ᴘ ʀ ꜱ ᴛ ᴜ ᴠ ᴡ ʏ ᴢ
  ᴀ: 'a',
  ʙ: 'b',
  ᴄ: 'c',
  ᴅ: 'd',
  ᴇ: 'e',
  ꜰ: 'f',
  ɢ: 'g',
  ʜ: 'h',
  ɪ: 'i',
  ᴊ: 'j',
  ᴋ: 'k',
  ʟ: 'l',
  ᴍ: 'm',
  ɴ: 'n',
  ᴏ: 'o',
  ᴘ: 'p',
  ʀ: 'r',
  ꜱ: 's',
  ᴛ: 't',
  ᴜ: 'u',
  ᴠ: 'v',
  ᴡ: 'w',
  ʏ: 'y',
  ᴢ: 'z',
};

/** A base character and the combining marks on it. */
const MARKED = /(\P{M}?)(\p{M}+)/gu;
const NON_LATIN_LETTER = /^(?!\p{Script=Latin})\p{L}$/u;
/** Marks a letter of another script may keep: Hindi needs up to three, zalgo stacks dozens. */
const MAX_MARKS = 3;
/**
 * Scripts spelled with combining marks that have no precomposed form (Hindi
 * and other Indic vowel signs, Thai vowels, Arabic and Hebrew vowels, kana's
 * ゛ on rare letters). Each keeps only marks of its own script (Unicode's
 * Script_Extensions), so a generic accent, stroke or enclosing circle never
 * survives on them, and letters of any other script keep no loose marks.
 */
const SCRIPTS_WITH_MARKS = [
  'Arabic',
  'Hebrew',
  'Syriac',
  'Thaana',
  'Devanagari',
  'Bengali',
  'Gurmukhi',
  'Gujarati',
  'Oriya',
  'Tamil',
  'Telugu',
  'Kannada',
  'Malayalam',
  'Sinhala',
  'Thai',
  'Lao',
  'Tibetan',
  'Myanmar',
  'Khmer',
  'Hiragana',
  'Katakana',
].map((name) => ({
  letter: new RegExp(`^\\p{Script=${name}}$`, 'u'),
  mark: new RegExp(`^\\p{Script_Extensions=${name}}$`, 'u'),
}));

/** The marks `base` may keep, out of those written on it. */
function keptMarks(base: string, marks: string): string {
  const script = SCRIPTS_WITH_MARKS.find((entry) => entry.letter.test(base));
  if (!script) return '';
  return [...marks]
    .filter((mark) => script.mark.test(mark))
    .slice(0, MAX_MARKS)
    .join('');
}

/**
 * Marks come off Latin letters ("café" → "cafe") and anything that isn't a
 * letter. Other scripts keep what they're spelled with, in two steps: marks
 * that make a precomposed letter (Russian й, Japanese が) survive until NFC
 * puts it back together; after that only the marks keptMarks allows stay, so
 * accents and zalgo on Cyrillic or CJK go ("с́ука" reads, and is matched, as
 * "сука").
 */
function stripMarks(decomposed: string): string {
  const composed = decomposed
    .replace(MARKED, (_match, base: string, marks: string) =>
      NON_LATIN_LETTER.test(base) ? base + [...marks].slice(0, MAX_MARKS).join('') : base,
    )
    .normalize('NFC');
  return composed.replace(
    MARKED,
    (_match, base: string, marks: string) => base + keptMarks(base, marks),
  );
}

/** Unicode clean-up shared by message text and display names. */
function normalizeUnicode(raw: string): string {
  const decomposed = raw
    .slice(0, MAX_INPUT)
    .normalize('NFKC')
    .replace(INVISIBLE, '')
    .replace(CONTROL_SPACE, ' ')
    .replace(CONTROL, '')
    .normalize('NFKD');
  return stripMarks(decomposed).normalize('NFC');
}

function stripDecorations(text: string): string {
  return text.replace(EMOJI, ' ').replace(BRACKETS, ' ');
}

function collapseSpaces(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** Lowercase, no diacritics or invisible characters, no spaces: "Heil 88" → "heil88". */
function plainForMatch(text: string): string {
  return text
    .replace(INVISIBLE, '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(MARKS, '')
    .replace(/\s+/g, '');
}

/**
 * Lowercase, no diacritics, look-alikes (leetspeak, Cyrillic, small capitals)
 * undone, letters only: "N 1 ç e" → "nice".
 */
export function foldForMatch(
  text: string,
  lookalikes: Lookalikes = TWITCH_DEFAULT_LOOKALIKES,
): string {
  let out = '';
  for (const char of plainForMatch(text)) {
    out += CONFUSABLES[char] ?? lookalikes[char] ?? char;
  }
  return out.replace(/\P{L}/gu, '');
}

function squeezeLetters(folded: string): string {
  return folded.replace(/(.)\1+/gu, '$1');
}

/**
 * Whether a blocked word is matched in its folded form too: it has a letter
 * and folding keeps every letter and digit. Numbers ("88", "1488") and words
 * whose digits aren't look-alikes are only matched as written, so they
 * neither vanish nor turn into common letter pairs ("1488" → "ia").
 */
function foldable(word: string, lookalikes: Lookalikes): boolean {
  let letters = 0;
  for (const char of plainForMatch(word)) {
    if (/\p{L}/u.test(char)) letters++;
    if (!/[\p{L}\p{N}]/u.test(char)) continue;
    const mapped = CONFUSABLES[char] ?? lookalikes[char] ?? char;
    if (!/^\p{L}+$/u.test(mapped)) return false;
  }
  return letters > 0;
}

/**
 * Whether the text contains one of the blocked words: as written (spaces
 * ignored), or folded, also with doubled letters squeezed so "niice" still
 * matches "nice". A trailing "!" or "." on a blocked word is also tried
 * without it, since "!" otherwise folds to "i".
 */
export function hasBlockedWord(
  text: string,
  blockedWords: readonly string[],
  lookalikes: Lookalikes = TWITCH_DEFAULT_LOOKALIKES,
): boolean {
  const plain = plainForMatch(text);
  const folded = foldForMatch(text, lookalikes);
  const squeezed = squeezeLetters(folded);
  for (const word of blockedWords) {
    const needle = plainForMatch(word);
    if (!needle) continue;
    if (plain.includes(needle)) return true;
    if (!foldable(word, lookalikes)) continue;
    const variants = new Set([word, word.replace(/[.,!?;:]+$/u, '')]);
    for (const variant of variants) {
      const foldedNeedle = foldForMatch(variant, lookalikes);
      if (foldedNeedle.length < 2) continue;
      if (folded.includes(foldedNeedle)) return true;
      const squeezedNeedle = squeezeLetters(foldedNeedle);
      if (squeezedNeedle.length >= 2 && squeezed.includes(squeezedNeedle)) return true;
    }
  }
  return false;
}

/** A word compared case- and punctuation-insensitively ("LOL," = "lol"). */
function wordKey(token: string): string {
  const key = token.toLowerCase().replace(/[\p{P}\p{S}]/gu, '');
  return key || token.toLowerCase();
}

function truncateAtWord(text: string, maxChars: number): string {
  const chars = [...text];
  if (chars.length <= maxChars) return text;
  const cut = chars.slice(0, maxChars).join('');
  // The next character is a space: the cut already ends on a whole word.
  if (/\s/.test(chars[maxChars] ?? '')) return cut.trimEnd();
  const lastSpace = cut.search(/\s\S*$/);
  return (lastSpace > 0 ? cut.slice(0, lastSpace) : cut).trimEnd();
}

/**
 * Clean viewer text for Piper, or say why it can't be read. Strips invisible
 * characters, zalgo, emoji, links and phoneme brackets, tames spam, rejects
 * braille art, symbol spam and blocked words, then cuts to `maxChars` at a
 * word boundary.
 */
export function cleanTtsText(raw: string, opts: TtsCleanOptions): TtsCleanResult {
  let text = normalizeUnicode(raw);
  if (BRAILLE.test(text)) return { ok: false, reason: "Braille art can't be read out." };

  text = text.replace(URL_PATTERN, ' link ');
  text = stripDecorations(text).replace(CHAR_RUN, '$1$1').replace(DIGIT_RUN, ' a big number ');

  const tokens: string[] = [];
  const counts = new Map<string, number>();
  let previous = '';
  let inARow = 0;
  for (const word of text.split(/\s+/)) {
    if (!word) continue;
    // Chinese, Japanese and Thai don't put spaces between words, so a
    // "word" there is a whole sentence: only maxChars limits it.
    const token = NO_SPACES.test(word) ? word : [...word].slice(0, MAX_TOKEN).join('');
    const key = wordKey(token);
    inARow = key === previous ? inARow + 1 : 1;
    previous = key;
    if (inARow > MAX_IN_A_ROW) continue;
    const seen = (counts.get(key) ?? 0) + 1;
    if (seen > MAX_OCCURRENCES) return { ok: false, reason: 'Too repetitive.' };
    counts.set(key, seen);
    tokens.push(token);
  }

  text = collapseSpaces(tokens.join(' '));
  if (!text) return { ok: false, reason: 'Nothing to read.' };

  // Marks left on (Hindi vowel signs, Thai vowels) belong to their letter, so
  // only base characters count: three marks can't make a letter worth four.
  const visible = [...text.replace(/[\s\p{M}]+/gu, '')];
  const readable = visible.filter((c) => /[\p{L}\p{N}]/u.test(c)).length;
  if (readable * 2 < visible.length) {
    return { ok: false, reason: 'Mostly symbols — nothing to read.' };
  }

  if (hasBlockedWord(text, opts.blockedWords, opts.lookalikes)) {
    return { ok: false, reason: 'That message has a blocked word.' };
  }

  return { ok: true, text: truncateAtWord(text, Math.max(1, Math.floor(opts.maxChars))) };
}

/** A display name made speakable ("Cool_Guy😎" → "Cool Guy"); empty if nothing is left. */
export function cleanTtsName(name: string): string {
  const text = stripDecorations(normalizeUnicode(name))
    .replace(BRAILLE_ALL, '')
    .replace(URL_PATTERN, ' ')
    .replace(/_/g, ' ')
    .replace(CHAR_RUN, '$1$1');
  return [...collapseSpaces(text)].slice(0, 25).join('').trim();
}

/**
 * What Piper reads: "<name> says: <text>" when names are announced. `fallback`
 * (the login) is used when the display name cleans to nothing.
 */
export function ttsSpokenText(
  name: string,
  text: string,
  announceName: boolean,
  fallback = '',
): string {
  if (!announceName) return text;
  const speaker = cleanTtsName(name) || cleanTtsName(fallback) || 'Someone';
  return `${speaker} says: ${text}`;
}

/**
 * Message text from EventSub fragments: text and mentions only, so emotes and
 * cheermotes ("Cheer100") aren't read out. `fallback` is used when there are
 * no fragments.
 */
export function textFromFragments(
  fragments: { type: string; text: string }[] | undefined,
  fallback: string,
): string {
  if (!fragments || fragments.length === 0) return fallback;
  return collapseSpaces(
    fragments
      .map((fragment) => {
        if (fragment.type === 'text') return fragment.text;
        if (fragment.type === 'mention') return fragment.text.replace(/^@/, '');
        return ' ';
      })
      .join(''),
  );
}

/**
 * Length of a RIFF/WAVE clip in milliseconds, or null when it isn't one.
 * Extra chunks (LIST, fact…) are skipped. A streamed data size (0 or
 * 0xFFFFFFFF) or one past the end falls back to the bytes actually present.
 */
export function wavDurationMs(buf: Buffer): number | null {
  if (buf.length < 12) return null;
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    return null;
  }
  let format: { channels: number; sampleRate: number; bits: number } | null = null;
  let dataBytes: number | null = null;
  let offset = 12;
  while (offset + 8 <= buf.length) {
    const id = buf.toString('ascii', offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    const body = offset + 8;
    const remaining = buf.length - body;
    if (id === 'fmt ') {
      if (size < 16 || remaining < 16) return null;
      format = {
        channels: buf.readUInt16LE(body + 2),
        sampleRate: buf.readUInt32LE(body + 4),
        bits: buf.readUInt16LE(body + 14),
      };
    } else if (id === 'data') {
      const streamed = size === 0 || size === 0xffffffff || size > remaining;
      dataBytes = streamed ? remaining : size;
      if (streamed || format) break;
    }
    if (size > remaining) break;
    offset = body + size + (size % 2);
  }
  if (!format || dataBytes === null) return null;
  const bytesPerSecond = format.sampleRate * format.channels * (format.bits / 8);
  if (!(bytesPerSecond > 0)) return null;
  return Math.round((dataBytes / bytesPerSecond) * 1000);
}

/** Piper `length_scale` for a speed setting (2 = twice as fast), kept to 0.66–1.43. */
export function ttsLengthScale(speed: number): number {
  if (!Number.isFinite(speed) || speed <= 0) return 1;
  const scale = Math.min(1.43, Math.max(0.66, 1 / speed));
  return Math.round(scale * 1000) / 1000;
}

// ── Other languages ─────────────────────────────────────────────────────────

/**
 * Writing systems the English voices can't read, by language. One Chinese or
 * Japanese character (or Korean syllable) is about a word's worth of letters,
 * so they count double against Latin letters.
 */
const SCRIPTS: readonly { language: TwitchTtsLanguage; pattern: RegExp; weight: number }[] = [
  { language: 'ja', pattern: /[\p{Script=Hiragana}\p{Script=Katakana}]/u, weight: 2 },
  { language: 'zh', pattern: /\p{Script=Han}/u, weight: 2 },
  { language: 'ko', pattern: /\p{Script=Hangul}/u, weight: 2 },
  { language: 'ru', pattern: /\p{Script=Cyrillic}/u, weight: 1 },
  { language: 'ar', pattern: /\p{Script=Arabic}/u, weight: 1 },
  { language: 'hi', pattern: /\p{Script=Devanagari}/u, weight: 1 },
];

/**
 * The language a message is mostly written in, when it's one the English
 * voices can't read (TWITCH_TTS_LANGUAGES), else null. "Mostly" means its
 * letters outweigh all the others put together. Japanese mixes kana with
 * Chinese characters, so any kana makes the Chinese characters Japanese too.
 */
export function ttsTextLanguage(text: string): TwitchTtsLanguage | null {
  const weights = new Map<TwitchTtsLanguage, number>();
  let total = 0;
  for (const char of text) {
    if (!/\p{L}/u.test(char)) continue;
    const script = SCRIPTS.find((entry) => entry.pattern.test(char));
    total += script?.weight ?? 1;
    if (script) weights.set(script.language, (weights.get(script.language) ?? 0) + script.weight);
  }
  if ((weights.get('ja') ?? 0) > 0) {
    weights.set('ja', (weights.get('ja') ?? 0) + (weights.get('zh') ?? 0));
    weights.delete('zh');
  }
  let best: TwitchTtsLanguage | null = null;
  let bestWeight = 0;
  for (const [language, weight] of weights) {
    if (weight > bestWeight) [best, bestWeight] = [language, weight];
  }
  return best && bestWeight * 2 > total ? best : null;
}

/**
 * How many English characters one of the language's takes to say: a Chinese
 * character is a whole syllable, a Japanese one (kanji-heavy) a little less,
 * Korean about two letters' worth. maxChars and maxSeconds are set with
 * English in mind.
 */
const CHAR_WEIGHT: Readonly<Record<TwitchTtsLanguage, number>> = {
  zh: 3,
  ja: 2.5,
  ko: 2,
  ru: 1,
  ar: 1,
  hi: 1,
};

/** How far back a cut in Chinese or Japanese looks for a space or punctuation to end on. */
const CJK_CUT_LOOKBACK = 8;
const CJK_BREAK = /[\s，。！？、；：,.!?;:]/u;

/**
 * A message in `language` cut to about as long to say as maxChars of English,
 * so a long Chinese message isn't refused as too long after it has already
 * been paid for. Spaced languages are cut at a word; Chinese and Japanese
 * (no spaces between words) at the limit, or at a space or punctuation mark
 * just before it, never back at a space early in the message.
 */
export function ttsLanguageText(
  text: string,
  language: TwitchTtsLanguage,
  maxChars: number,
): string {
  const limit = Math.max(10, Math.floor(maxChars / CHAR_WEIGHT[language]));
  if (language !== 'zh' && language !== 'ja') return truncateAtWord(text, limit);
  const chars = [...text];
  if (chars.length <= limit) return text;
  let end = limit;
  for (let at = limit; at > limit - CJK_CUT_LOOKBACK; at--) {
    if (CJK_BREAK.test(chars[at] ?? '')) {
      end = at;
      break;
    }
  }
  return chars.slice(0, end).join('').trimEnd();
}

// ── Joining clips ───────────────────────────────────────────────────────────

/** 16-bit mono PCM from a WAV, or null for anything else. */
export function wavMonoPcm(buf: Buffer): { sampleRate: number; samples: Int16Array } | null {
  if (buf.length < 12) return null;
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') {
    return null;
  }
  let format: { audioFormat: number; channels: number; sampleRate: number; bits: number } | null =
    null;
  let offset = 12;
  while (offset + 8 <= buf.length) {
    const id = buf.toString('ascii', offset, offset + 4);
    const size = buf.readUInt32LE(offset + 4);
    const body = offset + 8;
    const remaining = buf.length - body;
    if (id === 'fmt ') {
      if (size < 16 || remaining < 16) return null;
      format = {
        audioFormat: buf.readUInt16LE(body),
        channels: buf.readUInt16LE(body + 2),
        sampleRate: buf.readUInt32LE(body + 4),
        bits: buf.readUInt16LE(body + 14),
      };
    } else if (id === 'data') {
      if (
        !format ||
        format.audioFormat !== 1 ||
        format.channels !== 1 ||
        format.bits !== 16 ||
        !(format.sampleRate > 0)
      ) {
        return null;
      }
      const streamed = size === 0 || size === 0xffffffff || size > remaining;
      const bytes = (streamed ? remaining : size) & ~1;
      const samples = new Int16Array(bytes / 2);
      for (let i = 0; i < samples.length; i++) samples[i] = buf.readInt16LE(body + i * 2);
      return { sampleRate: format.sampleRate, samples };
    }
    if (size > remaining) break;
    offset = body + size + (size % 2);
  }
  return null;
}

/** Linear resampling: plenty for speech going from 16 kHz to 22 kHz or back. */
function resample(samples: Int16Array, from: number, to: number): Int16Array {
  if (from === to || samples.length === 0) return samples;
  const out = new Int16Array(Math.max(1, Math.round((samples.length * to) / from)));
  const step = from / to;
  for (let i = 0; i < out.length; i++) {
    const at = i * step;
    const left = Math.floor(at);
    const a = samples[Math.min(left, samples.length - 1)] ?? 0;
    const b = samples[Math.min(left + 1, samples.length - 1)] ?? 0;
    out[i] = Math.round(a + (b - a) * (at - left));
  }
  return out;
}

/**
 * One WAV from several (16-bit mono, any sample rates), at the first one's
 * rate, with `gapMs` of silence between them. Null when one isn't a WAV like that.
 */
export function joinWavs(parts: readonly Buffer[], gapMs = 150): Buffer | null {
  const decoded = parts.map(wavMonoPcm);
  const first = decoded[0];
  if (!first || decoded.some((part) => part === null)) return null;
  const rate = first.sampleRate;
  const gap = Math.round((rate * Math.max(0, gapMs)) / 1000);
  const pieces = (decoded as { sampleRate: number; samples: Int16Array }[]).map((part) =>
    resample(part.samples, part.sampleRate, rate),
  );
  const total = pieces.reduce((sum, piece) => sum + piece.length, 0) + gap * (pieces.length - 1);
  const pcm = Buffer.alloc(total * 2);
  let at = 0;
  pieces.forEach((piece, index) => {
    if (index > 0) at += gap * 2;
    for (const sample of piece) {
      pcm.writeInt16LE(sample, at);
      at += 2;
    }
  });
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}
