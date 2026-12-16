import { describe, expect, it } from 'vitest';
import {
  cleanTtsName,
  cleanTtsText,
  foldForMatch,
  hasBlockedWord,
  joinWavs,
  textFromFragments,
  ttsLengthScale,
  ttsLanguageText,
  ttsSpokenText,
  ttsTextLanguage,
  wavDurationMs,
  wavMonoPcm,
  type TtsCleanOptions,
  type TtsCleanResult,
} from './tts';

const opts: TtsCleanOptions = { maxChars: 200, blockedWords: [] };

/** The cleaned text, failing the test if it was rejected. */
const clean = (raw: string, extra: Partial<typeof opts> = {}): string => {
  const result = cleanTtsText(raw, { ...opts, ...extra });
  if (!result.ok) throw new Error(`rejected: ${result.reason}`);
  return result.text;
};

/** The rejection reason, or null when the text was accepted. */
const reason = (raw: string, extra: Partial<typeof opts> = {}): string | null => {
  const result: TtsCleanResult = cleanTtsText(raw, { ...opts, ...extra });
  return result.ok ? null : result.reason;
};

describe('cleanTtsText', () => {
  it('keeps ordinary text as it is', () => {
    expect(clean('Hello there, how is the stream going?')).toBe(
      'Hello there, how is the stream going?',
    );
  });

  it('strips zalgo combining marks', () => {
    expect(clean('h\u{335}\u{321}\u{322}e\u{337}\u{334}\u{360}l\u{31B}l\u{489}o')).toBe('hello');
    expect(
      clean(
        'Z\u{337}\u{327}\u{31B}\u{31B}\u{324}\u{320}\u{353}\u{308}\u{301}A\u{338}\u{322}\u{34E}\u{350}L\u{336}\u{328}\u{308}\u{301}G\u{335}\u{331}\u{308}\u{301}O\u{334}\u{319}\u{35D}',
      ),
    ).toBe('ZALGO');
  });

  it('removes accents', () => {
    expect(clean('café naïve résumé')).toBe('cafe naive resume');
  });

  it('keeps the marks other scripts are spelled with, but not zalgo on them', () => {
    expect(clean('がんばって、ぷよぷよ')).toBe('がんばって、ぷよぷよ');
    expect(clean('नमस्ते दोस्तों, कैसे हो?')).toBe('नमस्ते दोस्तों, कैसे हो?');
    expect(clean('Привет, йогурт и ёж')).toBe('Привет, йогурт и ёж');
    expect(clean('안녕하세요')).toBe('안녕하세요');
    expect(clean('مرحبا بالجميع')).toBe('مرحبا بالجميع');
    expect(clean('สวัสดีครับ')).toBe('สวัสดีครับ');
    // Hindi isn't "mostly symbols" because of its vowel signs.
    expect(reason('कि कि कि की')).toBeNull();
  });

  it('strips accents, strokes and enclosing marks from other scripts too', () => {
    expect(clean('д\u{336}\u{337}\u{338}\u{335}\u{334}\u{321}\u{322}а')).toBe('да');
    expect(clean('Н̶̷̸е̶̷̸llo')).toBe('Неllo');
    expect(clean('п\u{20DD}\u{20DD}\u{20DD}ривет')).toBe('привет');
    expect(clean('ж\u{489}ук')).toBe('жук');
    expect(clean('漢\u{301}\u{302}字')).toBe('漢字');
    // A stress accent can't hide a word from the blocked terms (matched as written).
    expect(clean('с\u{301}ука')).toBe('сука');
    expect(clean('ё и й')).toBe('ё и й');
  });

  it('doesn’t let marks pass box art off as words', () => {
    const symbols = 'Mostly symbols — nothing to read.';
    expect(reason('ж\u{300}\u{301}\u{302}╔═╗'.repeat(5))).toBe(symbols);
    expect(reason('क\u{93F}\u{902}\u{94D}╔═╗ ख\u{93F}\u{902}\u{94D}╔═╗')).toBe(symbols);
  });

  it('doesn’t cut Chinese or Japanese at 30 characters (they have no spaces)', () => {
    const chinese = '我们今天一起玩游戏吧真的非常开心谢谢大家的支持我们明天再见吧朋友们';
    expect([...chinese].length).toBeGreaterThan(30);
    expect(clean(chinese)).toBe(chinese);
    expect([...clean(chinese, { maxChars: 20 })]).toHaveLength(20);
  });

  it('removes zero-width characters', () => {
    expect(clean('he\u{200B}l\u{200C}lo\u{200D} wo\u{2060}r\u{FEFF}ld\u{AD}')).toBe('hello world');
  });

  it('removes bidi overrides and isolates', () => {
    expect(clean('\u{202E}dlrow olleh\u{202C}')).toBe('dlrow olleh');
    expect(clean('a\u{2066}b\u{2067}c\u{2068}d\u{2069}e\u{200F}f\u{200E}g\u{61C}')).toBe('abcdefg');
  });

  it('turns line breaks and tabs into spaces and drops other control characters', () => {
    expect(clean('hello\nthere\tfriend\r\nok')).toBe('hello there friend ok');
    expect(clean('be\u0000e\u0007p')).toBe('beep');
  });

  it('folds fullwidth and maths letters to plain letters', () => {
    expect(clean('ｈｅｌｌｏ 𝐰𝐨𝐫𝐥𝐝 𝓯𝓪𝓷𝓬𝔂')).toBe('hello world fancy');
  });

  it('rejects braille art', () => {
    expect(reason('⣿⣿⣿⣿ hello')).toBe("Braille art can't be read out.");
    expect(reason('hello \u{2800} there')).toBe("Braille art can't be read out.");
  });

  it('reads links as "link"', () => {
    expect(clean('check https://evil.example/path?x=1 now')).toBe('check link now');
    expect(clean('go to www.something.org/abc')).toBe('go to link');
    expect(clean('follow twitch.tv/someone please')).toBe('follow link please');
    expect(clean('HTTP://SHOUTY.COM')).toBe('link');
  });

  it('strips emoji, skin tones, ZWJ sequences, flags and keycaps', () => {
    expect(clean('hi 😀 there')).toBe('hi there');
    expect(clean('nice👍🏽one')).toBe('nice one');
    expect(clean('family 👨\u{200D}👩\u{200D}👧\u{200D}👦 time')).toBe('family time');
    expect(clean('pirate 🏴\u{200D}☠\u{FE0F} flag 🇺🇸 ok')).toBe('pirate flag ok');
    expect(clean('heart ❤\u{FE0F} red')).toBe('heart red');
    expect(clean('keycap 1\u{FE0F}\u{20E3} one')).toBe('keycap 1 one');
    expect(clean('scotland 🏴\u{E0067}\u{E0062}\u{E0073}\u{E0063}\u{E0074}\u{E007F} yes')).toBe(
      'scotland yes',
    );
  });

  it('has nothing to read when only emoji are left', () => {
    expect(reason('😀😀 👍🏽 👨\u{200D}👩\u{200D}👧')).toBe('Nothing to read.');
  });

  it('strips [[phoneme]] blocks and markup brackets', () => {
    const text = clean('say [[ h ɛ l oʊ ]] and <b>bold</b> {x} [[[odd]]]');
    expect(text).not.toMatch(/[[\]<>{}]/);
    expect(text).toContain('bold');
    expect(clean('[[x]]')).toBe('x');
    expect(clean('[<[nope]>]')).toBe('nope');
  });

  it('cuts runs of the same character to two', () => {
    expect(clean('wooooooow!!!!!!')).toBe('woow!!');
    expect(clean('nooo way.....')).toBe('noo way..');
    expect(clean('ok')).toBe('ok');
  });

  it('reads long digit runs as "a big number" without shortening numbers first', () => {
    expect(clean('I have 12345678 points')).toBe('I have a big number points');
    expect(clean('just 1000000 more')).toBe('just a big number more');
    expect(clean('only 999999 left')).toBe('only 999999 left');
    expect(clean('1,000,000 views')).toBe('1,000,000 views');
  });

  it('cuts very long words to 30 characters', () => {
    const word = 'abcdefghij'.repeat(5);
    expect(clean(`see ${word} there`)).toBe(`see ${word.slice(0, 30)} there`);
  });

  it('keeps at most three of the same word in a row', () => {
    expect(clean('lol lol lol lol lol lol')).toBe('lol lol lol');
    expect(clean('LOL lol, Lol lol! ok')).toBe('LOL lol, Lol ok');
    expect(clean('go go go stop go go go go')).toBe('go go go stop go go go');
  });

  it('rejects a word that appears more than 15 times', () => {
    const many = (n: number) => Array.from({ length: n }, () => 'spam and').join(' ');
    expect(reason(many(15))).toBeNull();
    expect(reason(many(16))).toBe('Too repetitive.');
  });

  it('does not count trimmed repeats toward the 15-word limit', () => {
    expect(reason(Array.from({ length: 40 }, () => 'hype').join(' '))).toBeNull();
  });

  it('has nothing to read for empty or invisible text', () => {
    expect(reason('')).toBe('Nothing to read.');
    expect(reason('    ')).toBe('Nothing to read.');
    expect(reason('\u{200B}\u{200D}\u{FEFF}')).toBe('Nothing to read.');
    expect(reason('[[ ]] <> {}')).toBe('Nothing to read.');
  });

  it('rejects text that is mostly symbols', () => {
    const symbols = 'Mostly symbols — nothing to read.';
    expect(reason('!! ?? ## %% hi')).toBe(symbols);
    expect(reason('( \u{361}° \u{35C}ʖ \u{361}°)')).toBe(symbols);
    expect(reason('┌─┐ └─┘ ab')).toBe(symbols);
    expect(reason('hello!!')).toBeNull();
    expect(reason('2024')).toBeNull();
    // Exactly half letters is fine.
    expect(reason('ab!?')).toBeNull();
  });

  describe('blocked words', () => {
    const blocked = { blockedWords: ['nice'] };

    it.each([
      ['plain', 'that is nice'],
      ['upper case', 'NICE one'],
      ['spaced out', 'n i c e'],
      ['dotted', 'n.i.c.e'],
      ['leetspeak', 'n1ce'],
      ['more leetspeak', 'n!c3 n1c3'],
      ['diacritics', 'nïce'],
      ['fullwidth', 'ｎｉｃｅ'],
      ['zero-width', 'ni\u{200B}ce'],
      ['stretched', 'niiiiice'],
      ['zalgo', 'n\u{336}i\u{337}c\u{338}e'],
      ['inside a word', 'verynicely'],
    ])('catches %s', (_label, text) => {
      expect(reason(text, blocked)).toBe('That message has a blocked word.');
    });

    it('lets other text through', () => {
      expect(reason('nyce try', blocked)).toBeNull();
      expect(reason('n ice', { blockedWords: ['nice!'] })).toBe('That message has a blocked word.');
    });

    it('folds the blocked words too', () => {
      expect(reason('this is bad', { blockedWords: ['B4D'] })).toBe(
        'That message has a blocked word.',
      );
      expect(reason('such a badword', { blockedWords: ['bad word'] })).toBe(
        'That message has a blocked word.',
      );
      expect(reason('$ucker', { blockedWords: ['sucker'] })).toBe(
        'That message has a blocked word.',
      );
      expect(reason('@wesome', { blockedWords: ['awesome'] })).toBe(
        'That message has a blocked word.',
      );
    });

    it('ignores blocked words that fold to nothing', () => {
      expect(reason('hello there', { blockedWords: ['', '!!', '   '] })).toBeNull();
    });

    it.each([
      ['a Hangul filler', 'bad\u{3164}word'],
      ['a halfwidth Hangul filler', 'bad\u{FFA0}word'],
      ['a choseong filler', 'bad\u{115F}word'],
      ['Cyrillic look-alikes', 'b\u{430}dw\u{43E}rd'],
      ['small capitals', '\u{299}\u{1D00}\u{1D05}\u{1D21}\u{1D0F}\u{280}\u{1D05}'],
    ])('catches a word split or disguised with %s', (_label, text) => {
      expect(reason(text, { blockedWords: ['badword'] })).toBe('That message has a blocked word.');
    });

    it('strips blank filler letters from what is read', () => {
      expect(clean('hi\u{3164}there')).toBe('hithere');
    });

    it('uses the channel look-alikes, including extra ones', () => {
      expect(reason('k!ll them', { blockedWords: ['kill'] })).toBe(
        'That message has a blocked word.',
      );
      expect(reason('he|| no', { blockedWords: ['hell'] })).toBe(
        'That message has a blocked word.',
      );
      expect(reason('k*ll', { blockedWords: ['kill'] })).toBeNull();
      expect(reason('k*ll', { blockedWords: ['kill'], lookalikes: { '*': 'i' } })).toBe(
        'That message has a blocked word.',
      );
    });

    it('matches numbers as written', () => {
      expect(reason('heil 88', { blockedWords: ['88'] })).toBe('That message has a blocked word.');
      expect(reason('14 88', { blockedWords: ['1488'] })).toBe('That message has a blocked word.');
      expect(reason('I love media from Asia', { blockedWords: ['1488'] })).toBeNull();
      expect(reason('what a hobby', { blockedWords: ['88'] })).toBeNull();
      expect(reason('make it rain $$', { blockedWords: ['$$'] })).toBe(
        'That message has a blocked word.',
      );
    });

    it('does not let one-letter folds match everything', () => {
      expect(reason('a bubbly bee', { blockedWords: ['b!'] })).toBeNull();
      expect(reason('a bubbly bee', { blockedWords: ['8'] })).toBeNull();
    });

    it('checks the whole message, not just the part that would be read', () => {
      expect(
        reason('this is a long message that ends with nice', { maxChars: 20, ...blocked }),
      ).toBe('That message has a blocked word.');
    });
  });

  describe('maxChars', () => {
    const sentence = 'the quick brown fox jumps over the lazy dog';

    it('leaves short text alone', () => {
      expect(clean(sentence, { maxChars: 200 })).toBe(sentence);
      expect(clean(sentence, { maxChars: sentence.length })).toBe(sentence);
    });

    it('cuts at a word boundary without an ellipsis', () => {
      expect(clean(sentence, { maxChars: 12 })).toBe('the quick');
      expect(clean(sentence, { maxChars: 9 })).toBe('the quick');
      expect(clean(sentence, { maxChars: 10 })).toBe('the quick');
      expect(clean(sentence, { maxChars: 20 })).toBe('the quick brown fox');
    });

    it('hard-cuts a single word longer than the limit', () => {
      expect(clean('abcdefghijklmnopqrstuvwxyz', { maxChars: 20 })).toBe('abcdefghijklmnopqrst');
    });

    it('counts characters, not UTF-16 units', () => {
      const text = clean('𝐚𝐛𝐜 ab', { maxChars: 6 });
      expect(text).toBe('abc ab');
    });
  });
});

describe('foldForMatch', () => {
  it('lowercases, strips accents, undoes leetspeak and drops non-letters', () => {
    expect(foldForMatch('N 1 ç E')).toBe('nice');
    expect(foldForMatch('h4x0r $7uff @ll')).toBe('haxorstuffall');
    expect(foldForMatch('2 6 9')).toBe('');
  });
  it('uses the channel look-alikes and Cyrillic/Greek/small-capital look-alikes', () => {
    expect(foldForMatch('k!|| 8€')).toBe('killbe');
    expect(foldForMatch('\u{441}\u{3BF}\u{1D0F}l')).toBe('cool');
    expect(foldForMatch('a\u{3164}b')).toBe('ab');
  });
});

describe('hasBlockedWord', () => {
  it('checks display names the same way as messages', () => {
    expect(hasBlockedWord('Bad_W0rd_Fan', ['badword'])).toBe(true);
    expect(hasBlockedWord('NiceViewer', ['badword'])).toBe(false);
  });
});

describe('ttsSpokenText', () => {
  it('prefixes the cleaned name', () => {
    expect(ttsSpokenText('Cool_Guy😎', 'hi there', true)).toBe('Cool Guy says: hi there');
    expect(ttsSpokenText('Streamer', 'hello', true)).toBe('Streamer says: hello');
  });

  it('leaves the text alone when names are off', () => {
    expect(ttsSpokenText('Cool_Guy', 'hi there', false)).toBe('hi there');
  });

  it('sanitizes zalgo, bidi and phoneme tricks in the name', () => {
    expect(ttsSpokenText('\u{202E}evil\u{202C}', 'hi', true)).toBe('evil says: hi');
    expect(ttsSpokenText('Z\u{336}\u{337}a\u{338}c', 'hi', true)).toBe('Zac says: hi');
    expect(ttsSpokenText('[[x]]Bob', 'hi', true)).toBe('x Bob says: hi');
    expect(ttsSpokenText('ｂｏｂ', 'hi', true)).toBe('bob says: hi');
  });

  it('falls back to the login, then "Someone"', () => {
    expect(ttsSpokenText('😎😎', 'hi', true, 'cool_guy')).toBe('cool guy says: hi');
    expect(ttsSpokenText('', 'hi', true)).toBe('Someone says: hi');
    expect(ttsSpokenText('⣿⣿', 'hi', true, '')).toBe('Someone says: hi');
  });

  it('keeps names short', () => {
    expect([...cleanTtsName('abcdefghij'.repeat(5))]).toHaveLength(25);
  });
});

describe('textFromFragments', () => {
  it('keeps text and mentions and drops emotes and cheermotes', () => {
    expect(
      textFromFragments(
        [
          { type: 'cheermote', text: 'Cheer100' },
          { type: 'text', text: ' hello ' },
          { type: 'mention', text: '@streamer' },
          { type: 'text', text: ' nice ' },
          { type: 'emote', text: 'Kappa' },
          { type: 'text', text: ' play' },
        ],
        'fallback',
      ),
    ).toBe('hello streamer nice play');
  });

  it('does not join words around a removed emote', () => {
    expect(
      textFromFragments(
        [
          { type: 'text', text: 'good' },
          { type: 'emote', text: 'PogChamp' },
          { type: 'text', text: 'game' },
        ],
        '',
      ),
    ).toBe('good game');
  });

  it('is empty when only emotes were sent', () => {
    expect(
      textFromFragments(
        [
          { type: 'emote', text: 'Kappa' },
          { type: 'cheermote', text: 'Cheer500' },
        ],
        'Kappa Cheer500',
      ),
    ).toBe('');
  });

  it('uses the fallback without fragments', () => {
    expect(textFromFragments(undefined, 'plain text')).toBe('plain text');
    expect(textFromFragments([], 'plain text')).toBe('plain text');
  });
});

// ── WAV ─────────────────────────────────────────────────────────────────────

function chunk(id: string, body: Buffer, sizeField = body.length): Buffer {
  const header = Buffer.alloc(8);
  header.write(id, 0, 'ascii');
  header.writeUInt32LE(sizeField, 4);
  const pad = body.length % 2 === 1 ? Buffer.alloc(1) : Buffer.alloc(0);
  return Buffer.concat([header, body, pad]);
}

function fmtChunk(sampleRate: number, channels: number, bits: number): Buffer {
  const body = Buffer.alloc(16);
  body.writeUInt16LE(1, 0); // PCM
  body.writeUInt16LE(channels, 2);
  body.writeUInt32LE(sampleRate, 4);
  body.writeUInt32LE((sampleRate * channels * bits) / 8, 8);
  body.writeUInt16LE((channels * bits) / 8, 12);
  body.writeUInt16LE(bits, 14);
  return chunk('fmt ', body);
}

function riff(...chunks: Buffer[]): Buffer {
  const body = Buffer.concat([Buffer.from('WAVE', 'ascii'), ...chunks]);
  const header = Buffer.alloc(8);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(body.length, 4);
  return Buffer.concat([header, body]);
}

/** A Piper-style clip: 22050 Hz mono 16-bit. */
const piperWav = (ms: number, sizeField?: number) => {
  const data = Buffer.alloc(Math.round((22050 * 2 * ms) / 1000));
  return riff(fmtChunk(22050, 1, 16), chunk('data', data, sizeField ?? data.length));
};

describe('wavDurationMs', () => {
  it('reads a plain PCM clip', () => {
    expect(wavDurationMs(piperWav(1000))).toBe(1000);
    expect(wavDurationMs(piperWav(2500))).toBe(2500);
    expect(wavDurationMs(piperWav(0))).toBe(0);
  });

  it('uses channels, sample rate and bit depth', () => {
    const stereo = riff(fmtChunk(44100, 2, 16), chunk('data', Buffer.alloc(44100 * 4)));
    expect(wavDurationMs(stereo)).toBe(1000);
    const eightBit = riff(fmtChunk(8000, 1, 8), chunk('data', Buffer.alloc(4000)));
    expect(wavDurationMs(eightBit)).toBe(500);
  });

  it('skips extra chunks such as LIST, including odd-sized ones', () => {
    const list = chunk('LIST', Buffer.from('INFOISFT\x05\x00\x00\x00Piper', 'binary'));
    const odd = chunk('junk', Buffer.alloc(3));
    const data = chunk('data', Buffer.alloc(22050 * 2));
    expect(wavDurationMs(riff(list, fmtChunk(22050, 1, 16), odd, data))).toBe(1000);
    expect(wavDurationMs(riff(fmtChunk(22050, 1, 16), list, data))).toBe(1000);
  });

  it('falls back to the bytes present for a streamed data size', () => {
    expect(wavDurationMs(piperWav(1500, 0xffffffff))).toBe(1500);
    expect(wavDurationMs(piperWav(1500, 0))).toBe(1500);
  });

  it('uses the bytes present when the data size runs past the end', () => {
    expect(wavDurationMs(piperWav(750, 22050 * 2 * 10))).toBe(750);
  });

  it('handles a data chunk before the fmt chunk', () => {
    const wav = riff(chunk('data', Buffer.alloc(22050 * 2)), fmtChunk(22050, 1, 16));
    expect(wavDurationMs(wav)).toBe(1000);
  });

  it('returns null for things that are not usable WAV files', () => {
    expect(wavDurationMs(Buffer.alloc(0))).toBeNull();
    expect(wavDurationMs(Buffer.from('RIFF'))).toBeNull();
    expect(wavDurationMs(Buffer.from('<html>not audio at all</html>'))).toBeNull();
    const notWave = piperWav(1000);
    notWave.write('AVI ', 8, 'ascii');
    expect(wavDurationMs(notWave)).toBeNull();
    expect(wavDurationMs(riff(fmtChunk(22050, 1, 16)))).toBeNull();
    expect(wavDurationMs(riff(chunk('data', Buffer.alloc(100))))).toBeNull();
    expect(wavDurationMs(riff(fmtChunk(0, 1, 16), chunk('data', Buffer.alloc(100))))).toBeNull();
    expect(
      wavDurationMs(riff(chunk('fmt ', Buffer.alloc(8)), chunk('data', Buffer.alloc(8)))),
    ).toBeNull();
  });
});

describe('ttsLengthScale', () => {
  it('is the inverse of the speed', () => {
    expect(ttsLengthScale(1)).toBe(1);
    expect(ttsLengthScale(1.25)).toBe(0.8);
    expect(ttsLengthScale(0.8)).toBe(1.25);
    expect(ttsLengthScale(1.5)).toBe(0.667);
    expect(ttsLengthScale(0.7)).toBe(1.429);
  });

  it('is clamped to 0.66–1.43', () => {
    expect(ttsLengthScale(2)).toBe(0.66);
    expect(ttsLengthScale(100)).toBe(0.66);
    expect(ttsLengthScale(0.5)).toBe(1.43);
    expect(ttsLengthScale(0.01)).toBe(1.43);
  });

  it('uses normal speed for nonsense values', () => {
    expect(ttsLengthScale(0)).toBe(1);
    expect(ttsLengthScale(-1)).toBe(1);
    expect(ttsLengthScale(Number.NaN)).toBe(1);
    expect(ttsLengthScale(Number.POSITIVE_INFINITY)).toBe(1);
  });
});

describe('ttsTextLanguage', () => {
  it('finds the languages the English voices can’t read', () => {
    expect(ttsTextLanguage('明朝萬歲 我們才能安心地吃起司漢堡')).toBe('zh');
    expect(ttsTextLanguage('这个游戏太难了 lol')).toBe('zh');
    expect(ttsTextLanguage('今日は本当に楽しかった')).toBe('ja');
    expect(ttsTextLanguage('カエルかわいい')).toBe('ja');
    expect(ttsTextLanguage('안녕하세요 여러분')).toBe('ko');
    expect(ttsTextLanguage('Привет всем, как дела?')).toBe('ru');
    expect(ttsTextLanguage('Слава Україні')).toBe('ru');
    expect(ttsTextLanguage('مرحبا بالجميع')).toBe('ar');
    expect(ttsTextLanguage('नमस्ते दोस्तों')).toBe('hi');
  });

  it('leaves English, other Latin languages and odd mixes to the usual voice', () => {
    expect(ttsTextLanguage('Hello chat, how are we doing?')).toBeNull();
    expect(ttsTextLanguage('¿Qué tal, amigos? ¡Vamos!')).toBeNull();
    expect(ttsTextLanguage('I just learned 你好 means hello')).toBeNull();
    expect(ttsTextLanguage('the word for cat in Russian is кошка')).toBeNull();
    expect(ttsTextLanguage('12345 !!! ???')).toBeNull();
    expect(ttsTextLanguage('')).toBeNull();
    // Greek, Hebrew and Thai have no voice: nothing to switch to.
    expect(ttsTextLanguage('Γεια σας φίλοι')).toBeNull();
    expect(ttsTextLanguage('שלום לכולם')).toBeNull();
  });
});

describe('ttsLanguageText', () => {
  it('cuts Chinese to a third, Japanese to two fifths and Korean to half of maxChars', () => {
    const chinese = '我'.repeat(150);
    expect([...ttsLanguageText(chinese, 'zh', 200)]).toHaveLength(66);
    expect([...ttsLanguageText('あ'.repeat(150), 'ja', 200)]).toHaveLength(80);
    expect(ttsLanguageText('안녕하세요 여러분 반갑습니다', 'ko', 28)).toBe('안녕하세요 여러분');
    expect(ttsLanguageText('Привет всем', 'ru', 200)).toBe('Привет всем');
    expect([...ttsLanguageText(chinese, 'zh', 20)]).toHaveLength(10);
  });

  it('never cuts Chinese or Japanese back to a space early in the message', () => {
    const greeting = `主播你好 ${'我'.repeat(117)}`;
    expect([...ttsLanguageText(greeting, 'zh', 200)]).toHaveLength(66);
    expect(ttsLanguageText(greeting, 'zh', 200).startsWith('主播你好 我我')).toBe(true);
    expect([...ttsLanguageText(`lol ${'我'.repeat(116)}`, 'zh', 200)]).toHaveLength(66);
    // A space or punctuation mark just before the limit is a cleaner place to stop.
    const sentence = `${'我'.repeat(62)}。${'你'.repeat(40)}`;
    expect(ttsLanguageText(sentence, 'zh', 200)).toBe('我'.repeat(62));
    expect([...ttsLanguageText(`こんにちは ${'あ'.repeat(138)}`, 'ja', 200)]).toHaveLength(80);
  });
});

describe('joinWavs', () => {
  const tone = (rate: number, seconds: number, value = 1000): Buffer => {
    const samples = Math.round(rate * seconds);
    const buf = Buffer.alloc(44 + samples * 2);
    buf.write('RIFF', 0, 'ascii');
    buf.writeUInt32LE(36 + samples * 2, 4);
    buf.write('WAVE', 8, 'ascii');
    buf.write('fmt ', 12, 'ascii');
    buf.writeUInt32LE(16, 16);
    buf.writeUInt16LE(1, 20);
    buf.writeUInt16LE(1, 22);
    buf.writeUInt32LE(rate, 24);
    buf.writeUInt32LE(rate * 2, 28);
    buf.writeUInt16LE(2, 32);
    buf.writeUInt16LE(16, 34);
    buf.write('data', 36, 'ascii');
    buf.writeUInt32LE(samples * 2, 40);
    for (let i = 0; i < samples; i++) buf.writeInt16LE(value, 44 + i * 2);
    return buf;
  };

  it('joins clips at the first one’s rate with a gap between them', () => {
    const joined = joinWavs([tone(22_050, 1, 500), tone(16_000, 0.5, -700)], 200);
    expect(joined).not.toBeNull();
    const pcm = wavMonoPcm(joined as Buffer);
    expect(pcm?.sampleRate).toBe(22_050);
    expect(wavDurationMs(joined as Buffer)).toBe(1700);
    const samples = pcm?.samples ?? new Int16Array();
    expect(samples[0]).toBe(500);
    expect(samples[22_050 + 100]).toBe(0); // the gap is silent
    expect(samples.at(-1)).toBe(-700);
  });

  it('refuses anything that isn’t 16-bit mono PCM', () => {
    const stereo = tone(16_000, 0.1);
    stereo.writeUInt16LE(2, 22);
    expect(joinWavs([tone(16_000, 0.1), stereo])).toBeNull();
    expect(joinWavs([Buffer.from('not a wav at all')])).toBeNull();
    expect(joinWavs([])).toBeNull();
  });
});
