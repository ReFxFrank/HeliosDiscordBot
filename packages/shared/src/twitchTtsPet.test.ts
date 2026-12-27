import { describe, expect, it } from 'vitest';
import { twitchChatConfigProblems, twitchChatConfigSchema } from './config/twitchChat';
import { isTtsPetCommand, ttsPetLine } from './twitchTts';

const pet = { command: 'say', maxChars: 80 };
/** What keeps these settings from being saved, with Points on (which !tts needs). */
const problems = (config: object) =>
  twitchChatConfigProblems({ points: { enabled: true }, ...config });

describe('ttsPetLine', () => {
  it('sends a short message whole', () => {
    expect(ttsPetLine('hello pond', pet)).toBe('!say hello pond');
    expect(ttsPetLine('a'.repeat(80), pet)).toBe(`!say ${'a'.repeat(80)}`);
  });

  it('cuts a long one at a whole word, never past the limit', () => {
    const line = ttsPetLine('ribbit '.repeat(30), pet) ?? '';
    const words = line.slice('!say '.length);
    expect(words).toBe(`${'ribbit '.repeat(11).trim()}…`);
    expect([...words].length).toBeLessThanOrEqual(80);
    // Exactly filled: the cut lands on the space after a whole word.
    expect(ttsPetLine('one two three four', { command: 'say', maxChars: 8 })).toBe('!say one two…');
  });

  it('cuts inside a word only when there is nothing else', () => {
    expect(ttsPetLine('a'.repeat(100), { command: 'say', maxChars: 10 })).toBe(
      `!say ${'a'.repeat(9)}…`,
    );
  });

  it('counts characters, not code units', () => {
    expect(ttsPetLine('𝒜'.repeat(12), { command: 'say', maxChars: 10 })).toBe(
      `!say ${'𝒜'.repeat(9)}…`,
    );
  });

  it('stays one line and never repeats the command', () => {
    expect(ttsPetLine('hi\n/ban  you\tnow', pet)).toBe('!say hi /ban you now');
    expect(ttsPetLine('!say !SAY hello', pet)).toBe('!say hello');
    expect(ttsPetLine('!sayonara', pet)).toBe('!say !sayonara');
    expect(ttsPetLine('!say', pet)).toBeNull();
    expect(ttsPetLine('  ', pet)).toBeNull();
  });
});

describe('isTtsPetCommand', () => {
  it('matches the whole command, any case', () => {
    for (const text of ['!say hi', ' !SAY hi', '!say'])
      expect(isTtsPetCommand(text, 'say')).toBe(true);
    for (const text of ['say hi', '!sayhi', 'well !say hi', ''])
      expect(isTtsPetCommand(text, 'say')).toBe(false);
  });
});

describe('the stream pet settings', () => {
  const on = { enabled: true, pet: { enabled: true } };

  it('are off in settings saved before there was a pet', () => {
    expect(
      twitchChatConfigSchema.parse({ points: { enabled: true }, tts: { enabled: true } }).tts.pet,
    ).toEqual({
      enabled: false,
      command: 'say',
      maxChars: 80,
    });
  });

  it('take the command with its ! and in capitals', () => {
    const parsed = twitchChatConfigSchema.parse({
      tts: { pet: { enabled: true, command: ' !Speak ' } },
    });
    expect(parsed.tts.pet.command).toBe('speak');
  });

  it('refuse a bad name or limit', () => {
    expect(problems({ tts: { pet: { command: 'say it' } } })[0]).toMatch(/^Stream pet: /);
    expect(problems({ tts: { pet: { maxChars: 9 } } })).toHaveLength(1);
    expect(problems({ tts: { pet: { maxChars: 401 } } })).toHaveLength(1);
  });

  it('refuse a name the bot answers to itself', () => {
    const custom = { id: 'c1', name: 'talk', aliases: ['say'], response: 'hi' };
    expect(problems({ commands: [custom], tts: on })[0]).toMatch(/^Stream pet: !say /);
    expect(problems({ commands: [{ ...custom, enabled: false }], tts: on })).toEqual([]);
    // Off, the pet keeps no name for itself.
    expect(problems({ commands: [custom], tts: { enabled: true } })).toEqual([]);
    for (const command of ['tts', 'commands'])
      expect(problems({ tts: { ...on, pet: { enabled: true, command } } })[0]).toMatch(
        /^Stream pet: /,
      );
    // !tts is refused with the paid command off as well: mods still use it.
    expect(
      problems({
        tts: { ...on, command: { enabled: false }, pet: { enabled: true, command: 'tts' } },
      }),
    ).toHaveLength(1);
  });
});
