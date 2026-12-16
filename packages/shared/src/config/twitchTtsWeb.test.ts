import { describe, expect, it } from 'vitest';
import {
  TWITCH_TTS_MAX_CHARS,
  tidyTtsText,
  ttsPrice,
  ttsTextLength,
  ttsWebVoices,
  twitchChatConfigSchema,
  viewerTtsOpen,
} from './twitchChat';

/** TTS on the viewer site: its settings, who can open it, and what it costs. */

const open = (extra: Record<string, unknown> = {}) =>
  twitchChatConfigSchema.parse({
    channel: 'thesleepyfroggo',
    points: { enabled: true },
    rewards: { viewerSite: true },
    tts: { enabled: true, web: { enabled: true } },
    ...extra,
  });

describe('TTS website settings', () => {
  it('defaults to off with only the main voice, and old settings still parse', () => {
    expect(twitchChatConfigSchema.parse({}).tts.web).toEqual({ enabled: false, voices: [] });
    // A saved TTS section from before the website option.
    const old = twitchChatConfigSchema.parse({
      points: { enabled: true },
      tts: { enabled: true, voice: 'polly-brian', command: { cost: 2000 } },
    });
    expect(old.tts.web).toEqual({ enabled: false, voices: [] });
    expect(old.tts.command.cost).toBe(2000);
  });

  it('only takes voices the bot has, without repeats', () => {
    const { tts } = twitchChatConfigSchema.parse({
      tts: { web: { enabled: true, voices: ['polly-amy', 'en_US-joe-medium', 'polly-amy'] } },
    });
    expect(tts.web.voices).toEqual(['polly-amy', 'en_US-joe-medium']);
    expect(twitchChatConfigSchema.safeParse({ tts: { web: { voices: ['robot'] } } }).success).toBe(false);
    expect(twitchChatConfigSchema.safeParse({ tts: { web: { voices: ['Brian'] } } }).success).toBe(false);
  });

  it('lists the main voice first, then the picks in the voice list’s order', () => {
    const { tts } = twitchChatConfigSchema.parse({
      tts: { voice: 'polly-brian', web: { voices: ['polly-ivy', 'en_US-joe-medium', 'polly-brian'] } },
    });
    expect(ttsWebVoices(tts)).toEqual(['polly-brian', 'en_US-joe-medium', 'polly-ivy']);
    expect(ttsWebVoices({ voice: 'en_GB-cori-medium', web: { voices: [] } })).toEqual(['en_GB-cori-medium']);
  });
});

describe('viewerTtsOpen', () => {
  it('needs a channel, Points, the viewer site, TTS and its website option', () => {
    expect(viewerTtsOpen(open())).toBe(true);
    expect(viewerTtsOpen(open({ channel: null }))).toBe(false);
    expect(
      viewerTtsOpen(
        open({ points: { enabled: false }, tts: { enabled: true, command: { cost: 0 }, web: { enabled: true } } }),
      ),
    ).toBe(false);
    expect(viewerTtsOpen(open({ rewards: { viewerSite: false } }))).toBe(false);
    expect(viewerTtsOpen(open({ tts: { enabled: false, web: { enabled: true } } }))).toBe(false);
    expect(viewerTtsOpen(open({ tts: { enabled: true, web: { enabled: false } } }))).toBe(false);
  });

  it('doesn’t need a reward on the web or !tts on in chat', () => {
    expect(viewerTtsOpen(open({ tts: { enabled: true, command: { enabled: false }, web: { enabled: true } } }))).toBe(
      true,
    );
  });
});

describe('ttsPrice (chat and web)', () => {
  const config = (pricing: Record<string, unknown>, cost = 2000) =>
    twitchChatConfigSchema.parse({ tts: { command: { cost } }, rewards: { pricing } });
  const nobody = { broadcaster: false, moderator: false, vip: false };

  it('is the !tts cost with the Rewards role pricing', () => {
    const priced = config({ vipDiscount: 25, modsFree: true });
    expect(ttsPrice(priced, nobody)).toBe(2000);
    expect(ttsPrice(priced, { ...nobody, vip: true })).toBe(1500);
    expect(ttsPrice(priced, { ...nobody, moderator: true })).toBe(0);
    expect(ttsPrice(priced, { ...nobody, broadcaster: true })).toBe(0);
  });

  it('charges mods when mods aren’t free, and VIPs the full cost without a discount', () => {
    const plain = config({ vipDiscount: 0, modsFree: false });
    expect(ttsPrice(plain, { ...nobody, moderator: true })).toBe(2000);
    expect(ttsPrice(plain, { ...nobody, vip: true })).toBe(2000);
  });

  it('rounds a VIP price up and never below 1; free stays free', () => {
    expect(ttsPrice(config({ vipDiscount: 90 }, 5), { ...nobody, vip: true })).toBe(1);
    expect(ttsPrice(config({ vipDiscount: 30 }, 333), { ...nobody, vip: true })).toBe(234);
    expect(ttsPrice(config({ vipDiscount: 30 }, 0), { ...nobody, vip: true })).toBe(0);
  });
});

describe('website TTS text', () => {
  it('is tidied the way it’s counted', () => {
    expect(tidyTtsText('  hello​\n\n   pond \u0007 ')).toBe('hello pond');
    expect(tidyTtsText('é')).toBe('é');
    expect(ttsTextLength('é')).toBe(1);
    // Emoji count as one character each, like the bot counts them.
    expect(ttsTextLength('🐸🐸')).toBe(2);
  });

  it('counts a huge paste as too long whatever tidying would leave', () => {
    expect(ttsTextLength(' '.repeat(TWITCH_TTS_MAX_CHARS * 9))).toBeGreaterThan(TWITCH_TTS_MAX_CHARS);
  });
});
