import { describe, expect, it } from 'vitest';
import {
  TWITCH_BONK_DEFAULT_ITEMS,
  TWITCH_CHECKIN_MAX_STREAK_CAP,
  TWITCH_DEFAULTS,
  TWITCH_MODEL_ACTION_SUGGESTIONS,
  TWITCH_SECTIONS,
  TWITCH_TTS_MAX_CHARS,
  TTS_FALLBACK_VOICE,
  TWITCH_TTS_VOICES,
  ttsPiperVoice,
  ttsVoiceInfo,
  modelActionByCommand,
  modelActionsForReward,
  twitchCanUse,
  twitchChatConfigProblems,
  twitchChatConfigSchema,
  twitchCheckInNamed,
  twitchCheckInReward,
  twitchDefaultNames,
  twitchNameTaken,
  twitchDefaultAvailable,
  twitchLevelFromBadges,
} from './twitchChat';
import { ttsPollyUsageKey } from '../twitchTts';
import { TWITCH_BONK_MAX_SOUNDS } from '../twitchBonk';

const command = (id: string, name: string, extra: Record<string, unknown> = {}) => ({
  id,
  name,
  response: 'hi $(user)',
  ...extra,
});

describe('twitchChatConfigSchema', () => {
  it('fills defaults from an empty blob', () => {
    const config = twitchChatConfigSchema.parse({});
    expect(config.channel).toBeNull();
    expect(config.commands).toEqual([]);
    expect(config.defaults.uptime).toEqual({ enabled: true, permission: 'everyone', cooldown: 5 });
    expect(config.defaults.urban.enabled).toBe(false);
    expect(config.defaults.nuke.permission).toBe('moderator');
    expect(config.filters.exempt).toBe('vip');
    expect(config.filters.links.enabled).toBe(false);
    expect(config.filters.escalation.enabled).toBe(true);
    expect(config.alerts.sub.enabled).toBe(true);
    expect(config.alerts.follow.enabled).toBe(false);
    expect(config.songs.enabled).toBe(false);
  });

  it('upgrades settings saved by the first version', () => {
    const config = twitchChatConfigSchema.parse({
      channel: 'thesleepyfroggo',
      builtins: { uptime: false, shoutout: false, commands: true },
      commands: [command('a', 'discord', { reply: true })],
      timers: [
        {
          id: 't',
          name: 'Discord',
          message: 'join!',
          interval: 20,
          onlineOnly: false,
          minLines: 3,
        },
      ],
      filters: {
        caps: { enabled: true, action: 'delete' },
        words: { enabled: true, list: ['frog', 'toad*'] },
      },
    });
    expect(config.defaults.uptime.enabled).toBe(false);
    expect(config.defaults.so.enabled).toBe(false);
    expect(config.defaults.commands.enabled).toBe(true);
    expect(config.commands[0]?.responseType).toBe('reply');
    expect(config.timers[0]).toMatchObject({
      messages: ['join!'],
      liveInterval: 20,
      offlineInterval: 20,
      minLines: 3,
    });
    expect(config.filters.caps).toMatchObject({ enabled: true, action: 'delete' });
    expect(config.blockedTerms.terms.map((t) => t.phrase)).toEqual(['frog', 'toad*']);
  });

  it('cleans up the channel and command names', () => {
    const config = twitchChatConfigSchema.parse({
      channel: 'https://www.twitch.tv/TheSleepyFroggo',
      commands: [command('a', '!Discord', { aliases: ['!DC'] })],
    });
    expect(config.channel).toBe('thesleepyfroggo');
    expect(config.commands[0]?.name).toBe('discord');
    expect(config.commands[0]?.aliases).toEqual(['dc']);
    expect(twitchChatConfigSchema.parse({ channel: '' }).channel).toBeNull();
    expect(twitchChatConfigSchema.safeParse({ channel: 'no spaces allowed' }).success).toBe(false);
  });

  it('lets a custom command have !minecraft or its other names', () => {
    const config = twitchChatConfigSchema.parse({
      commands: [command('a', 'minecraft', { aliases: ['mc'] })],
    });
    expect(config.defaults.minecraft).toEqual({
      enabled: true,
      permission: 'everyone',
      cooldown: 10,
    });
    expect(twitchNameTaken(config, 'minecraft')).toBe(true);
    expect(twitchNameTaken(config, 'mc')).toBe(true);
    expect(twitchNameTaken(config, 'modpack')).toBe(false);
    const off = twitchChatConfigSchema.parse({
      commands: [command('a', 'minecraft', { enabled: false })],
    });
    expect(twitchNameTaken(off, 'minecraft')).toBe(false);
  });

  it('rejects clashes with enabled default commands and between commands', () => {
    expect(twitchChatConfigSchema.safeParse({ commands: [command('a', 'uptime')] }).success).toBe(
      false,
    );
    // Turning the default off frees the name.
    expect(
      twitchChatConfigSchema.safeParse({
        defaults: { uptime: { enabled: false } },
        commands: [command('a', 'uptime')],
      }).success,
    ).toBe(true);
    const base = twitchChatConfigSchema.parse({
      commands: [command('a', 'socials'), command('b', 'links')],
    });
    const [first, second] = base.commands;
    if (!first || !second) throw new Error('missing commands');
    const problems = twitchChatConfigProblems({
      ...base,
      commands: [first, { ...second, aliases: ['socials'] }],
    });
    expect(problems[0]).toBe('Command !links: !socials is used by two commands.');
  });

  it('rejects bad names, empty responses and broken regex terms', () => {
    expect(
      twitchChatConfigSchema.safeParse({ commands: [command('a', 'has space')] }).success,
    ).toBe(false);
    expect(
      twitchChatConfigSchema.safeParse({ commands: [command('a', 'ok', { response: '  ' })] })
        .success,
    ).toBe(false);
    expect(
      twitchChatConfigSchema.safeParse({
        blockedTerms: { terms: [{ id: 'x', phrase: '([', regex: true }] },
      }).success,
    ).toBe(false);
  });
});

describe('Twitch text to speech settings', () => {
  it('fills TTS defaults from an empty blob', () => {
    const { tts, defaults } = twitchChatConfigSchema.parse({});
    expect(tts).toMatchObject({
      enabled: false,
      voice: 'en_US-joe-medium',
      speed: 1,
      volume: 80,
      maxChars: 200,
      announceName: true,
      liveOnly: true,
      requireApproval: false,
      maxQueue: 10,
      maxAgeMinutes: 10,
      maxSeconds: 30,
      userCooldown: 60,
      blockedWords: [],
      blockedUsers: [],
      command: { enabled: true, cost: 500 },
      reward: { enabled: false, rewardId: null, title: 'Text to speech', cost: 1000, cooldown: 60 },
      bits: { enabled: false, min: 100 },
      resub: { enabled: false },
    });
    expect(defaults.tts).toEqual({ enabled: true, permission: 'everyone', cooldown: 0 });
    expect(TWITCH_TTS_VOICES.map((voice) => voice.id)).toContain(tts.voice);
    expect(TWITCH_SECTIONS).toContain('tts');
  });

  it('cleans lists and refuses unknown voices or out-of-range values', () => {
    const { tts } = twitchChatConfigSchema.parse({
      tts: {
        blockedWords: ['  frog  '],
        blockedUsers: ['@SomeViewer'],
        voice: 'en_GB-cori-medium',
      },
    });
    expect(tts.blockedWords).toEqual(['frog']);
    expect(tts.blockedUsers).toEqual(['someviewer']);
    expect(tts.voice).toBe('en_GB-cori-medium');
    expect(twitchChatConfigSchema.safeParse({ tts: { voice: 'robot' } }).success).toBe(false);
    expect(twitchChatConfigSchema.safeParse({ tts: { speed: 2 } }).success).toBe(false);
    expect(
      twitchChatConfigSchema.safeParse({ tts: { maxChars: TWITCH_TTS_MAX_CHARS + 1 } }).success,
    ).toBe(false);
    expect(twitchChatConfigSchema.safeParse({ tts: { blockedWords: ['  '] } }).success).toBe(false);
  });

  it('offers the Piper voices first and the Polly standard voices after', () => {
    // Saved configs use these ids: they must never change.
    expect(TWITCH_TTS_VOICES.slice(0, 4).map((voice) => voice.id)).toEqual([
      'en_US-joe-medium',
      'en_US-kristin-medium',
      'en_US-norman-medium',
      'en_GB-cori-medium',
    ]);
    expect(TWITCH_TTS_VOICES[0]?.provider).toBe('piper');
    const polly = TWITCH_TTS_VOICES.filter((voice) => voice.provider === 'polly');
    expect(polly.map((voice) => voice.pollyId)).toEqual([
      'Brian',
      'Amy',
      'Emma',
      'Geraint',
      'Joey',
      // No Justin: AWS only offers him as a neural voice, and these are standard.
      'Matthew',
      'Joanna',
      'Kimberly',
      'Salli',
      'Ivy',
      'Russell',
      'Nicole',
      'Raveena',
    ]);
    for (const voice of polly) {
      expect(voice.id).toBe(`polly-${voice.pollyId?.toLowerCase()}`);
    }
    expect(polly[0]?.label).toBe('Brian (UK, male) — the classic stream voice');
    for (const voice of TWITCH_TTS_VOICES.filter((v) => v.provider === 'piper')) {
      expect(voice.pollyId).toBeUndefined();
    }
    expect(new Set(TWITCH_TTS_VOICES.map((voice) => voice.id)).size).toBe(TWITCH_TTS_VOICES.length);
  });

  it('accepts Polly voices but keeps the free default', () => {
    expect(twitchChatConfigSchema.parse({}).tts.voice).toBe(TTS_FALLBACK_VOICE);
    expect(TTS_FALLBACK_VOICE).toBe('en_US-joe-medium');
    expect(twitchChatConfigSchema.parse({ tts: { voice: 'polly-brian' } }).tts.voice).toBe(
      'polly-brian',
    );
    expect(twitchChatConfigSchema.safeParse({ tts: { voice: 'Brian' } }).success).toBe(false);
  });

  it('looks voices up and picks a Piper voice for Piper calls', () => {
    expect(ttsVoiceInfo('polly-brian')).toMatchObject({ provider: 'polly', pollyId: 'Brian' });
    expect(ttsVoiceInfo('en_GB-cori-medium')).toMatchObject({ provider: 'piper' });
    expect(ttsVoiceInfo('robot')).toBeUndefined();
    expect(ttsPiperVoice('en_GB-cori-medium')).toBe('en_GB-cori-medium');
    expect(ttsPiperVoice('polly-brian')).toBe(TTS_FALLBACK_VOICE);
    expect(ttsPiperVoice('robot')).toBe(TTS_FALLBACK_VOICE);
  });

  it('keys Polly usage by UTC month', () => {
    expect(ttsPollyUsageKey(new Date('2026-11-17T12:00:00Z'))).toBe(
      'twitchtts:polly:chars:2026-11',
    );
    expect(ttsPollyUsageKey(new Date('2027-01-01T00:30:00+01:00'))).toBe(
      'twitchtts:polly:chars:2026-12',
    );
    expect(ttsPollyUsageKey()).toMatch(/^twitchtts:polly:chars:\d{4}-\d{2}$/);
  });

  it('needs Points on to charge for !tts', () => {
    const problems = twitchChatConfigProblems({ tts: { enabled: true } });
    expect(problems).toEqual(['Turn on Points to charge for !tts, or set the cost to 0.']);
    const parsed = twitchChatConfigSchema.safeParse({ tts: { enabled: true } });
    expect(parsed.success).toBe(false);
    if (!parsed.success) expect(parsed.error.issues[0]?.path).toEqual(['tts', 'command', 'cost']);
    // Free, paid with points on, command off, or TTS off are all fine.
    for (const config of [
      { tts: { enabled: true, command: { cost: 0 } } },
      { tts: { enabled: true }, points: { enabled: true } },
      { tts: { enabled: true, command: { enabled: false } } },
      { tts: { enabled: false } },
    ]) {
      expect(twitchChatConfigSchema.safeParse(config).success).toBe(true);
    }
  });

  it('frees the !tts name while TTS or its command is off', () => {
    const custom = { commands: [command('a', 'tts')] };
    expect(twitchChatConfigSchema.safeParse(custom).success).toBe(true);
    expect(
      twitchChatConfigSchema.safeParse({
        ...custom,
        tts: { enabled: true, command: { enabled: false } },
      }).success,
    ).toBe(true);
    expect(
      twitchChatConfigProblems({ ...custom, tts: { enabled: true, command: { cost: 0 } } }),
    ).toEqual(['Command !tts: !tts is a default command (turn that off first).']);
  });

  it('decides which default commands exist', () => {
    const config = twitchChatConfigSchema.parse({});
    const on = twitchChatConfigSchema.parse({
      points: { enabled: true },
      tts: { enabled: true },
    });
    expect(twitchDefaultAvailable({ group: 'Information' }, config)).toBe(true);
    expect(twitchDefaultAvailable({ group: 'Points' }, config)).toBe(false);
    expect(twitchDefaultAvailable({ group: 'TTS' }, config)).toBe(false);
    expect(twitchDefaultAvailable({ group: 'Points' }, on)).toBe(true);
    expect(twitchDefaultAvailable({ group: 'TTS' }, on)).toBe(true);
    expect(
      twitchDefaultAvailable(
        { group: 'TTS' },
        { ...on, tts: { ...on.tts, command: { ...on.tts.command, enabled: false } } },
      ),
    ).toBe(false);
  });
});

describe('Twitch bonk settings', () => {
  it('fills Bonk defaults from an empty blob', () => {
    const { bonk, defaults } = twitchChatConfigSchema.parse({});
    expect(bonk).toMatchObject({
      enabled: false,
      liveOnly: true,
      vtsPort: 8001,
      side: 'both',
      aim: { x: 50, y: 35 },
      emotes: { enabled: false, weight: 3 },
      command: { enabled: true, cost: 100, userCooldown: 30 },
      barrageCommand: { enabled: true, cost: 1000, count: 15, userCooldown: 120 },
      globalCooldown: 3,
      rewards: [],
      bits: { enabled: true, min: 1, perItem: 100, max: 30 },
      subs: { enabled: true, kind: 'single' },
      giftSubs: { enabled: true, max: 50 },
      follows: { enabled: false, kind: 'single' },
      raids: { enabled: true, minViewers: 1, max: 40 },
    });
    expect(bonk.items).toEqual(TWITCH_BONK_DEFAULT_ITEMS);
    expect(bonk.items.map((item) => item.image)).toContain('builtin:frog');
    expect(defaults.bonk).toEqual({ enabled: true, permission: 'everyone', cooldown: 0 });
    expect(defaults.barrage).toEqual({ enabled: true, permission: 'everyone', cooldown: 0 });
    expect(TWITCH_SECTIONS).toContain('bonk');
  });

  it('only takes item images the overlay may load', () => {
    const item = (image: string) => ({ bonk: { items: [{ id: 'x', name: 'X', image }] } });
    expect(twitchChatConfigSchema.safeParse(item('builtin:duck')).success).toBe(true);
    expect(twitchChatConfigSchema.safeParse(item('/media/abcdefghij0123456789.png')).success).toBe(
      true,
    );
    expect(twitchChatConfigSchema.safeParse(item('https://example.com/x.png')).success).toBe(false);
    expect(twitchChatConfigSchema.safeParse(item('builtin:rocket')).success).toBe(false);
  });

  it('needs Points on to charge for !bonk or !barrage', () => {
    expect(twitchChatConfigProblems({ bonk: { enabled: true } })).toEqual([
      'Turn on Points to charge for !bonk, or set the cost to 0.',
      'Turn on Points to charge for !barrage, or set the cost to 0.',
    ]);
    const parsed = twitchChatConfigSchema.safeParse({
      bonk: { enabled: true, barrageCommand: { cost: 0 } },
    });
    expect(parsed.success).toBe(false);
    if (!parsed.success) expect(parsed.error.issues[0]?.path).toEqual(['bonk', 'command', 'cost']);
    for (const config of [
      { bonk: { enabled: true, command: { cost: 0 }, barrageCommand: { cost: 0 } } },
      { bonk: { enabled: true }, points: { enabled: true } },
      { bonk: { enabled: true, command: { enabled: false }, barrageCommand: { enabled: false } } },
      { bonk: { enabled: false } },
    ]) {
      expect(twitchChatConfigSchema.safeParse(config).success).toBe(true);
    }
  });

  it('refuses duplicate items and rewards', () => {
    const items = [
      { id: 'a', name: 'A', image: 'builtin:frog' },
      { id: 'a', name: 'B', image: 'builtin:duck' },
    ];
    expect(twitchChatConfigProblems({ bonk: { items } })).toEqual([
      expect.stringContaining('Two bonk items share an id.'),
    ]);
    const rewards = [
      { id: 'r1', title: 'Bonk' },
      { id: 'r2', title: ' bonk ' },
    ];
    expect(twitchChatConfigProblems({ bonk: { rewards } })).toEqual([
      expect.stringContaining('The “bonk” reward is listed twice.'),
    ]);
  });

  it('only offers !bonk and !barrage while Bonk and that command are on', () => {
    const off = twitchChatConfigSchema.parse({});
    const on = twitchChatConfigSchema.parse({ points: { enabled: true }, bonk: { enabled: true } });
    const bonk = { group: 'Bonk', key: 'bonk' } as const;
    const barrage = { group: 'Bonk', key: 'barrage' } as const;
    expect(twitchDefaultAvailable(bonk, off)).toBe(false);
    expect(twitchDefaultAvailable(barrage, off)).toBe(false);
    expect(twitchDefaultAvailable(bonk, on)).toBe(true);
    expect(twitchDefaultAvailable(barrage, on)).toBe(true);
    const noBarrage = {
      ...on,
      bonk: { ...on.bonk, barrageCommand: { ...on.bonk.barrageCommand, enabled: false } },
    };
    expect(twitchDefaultAvailable(bonk, noBarrage)).toBe(true);
    expect(twitchDefaultAvailable(barrage, noBarrage)).toBe(false);
    const noBonk = { ...on, bonk: { ...on.bonk, command: { ...on.bonk.command, enabled: false } } };
    expect(twitchDefaultAvailable(bonk, noBonk)).toBe(false);
    expect(twitchDefaultAvailable(barrage, noBonk)).toBe(true);
    // Callers that don't pass Bonk settings never see the commands.
    expect(twitchDefaultAvailable(bonk, { points: on.points, tts: on.tts })).toBe(false);
  });

  describe('hit sounds', () => {
    const URL_MP3 = '/media/abcdefghij0123456789.mp3';
    const boop = { id: 'boop', name: 'Boop', url: URL_MP3 };
    const item = (sound: unknown) => ({ id: 'x', name: 'Frog', image: 'builtin:frog', sound });

    it('defaults to the built-in sounds with pitch variation and no uploads', () => {
      const { bonk } = twitchChatConfigSchema.parse({});
      expect(bonk.sounds).toEqual([]);
      expect(bonk.defaultSound).toBe('bonk');
      expect(bonk.varyPitch).toBe(true);
      // Built-in items keep their own built-in sounds.
      expect(bonk.items.find((entry) => entry.id === 'frog')?.sound).toBe('boing');
      // A custom item without a sound gets "bonk".
      const parsed = twitchChatConfigSchema.parse({
        bonk: { items: [{ id: 'x', name: 'X', image: 'builtin:frog' }] },
      });
      expect(parsed.bonk.items[0]?.sound).toBe('bonk');
    });

    it('fills a sound’s volume and keeps its upload address', () => {
      const { bonk } = twitchChatConfigSchema.parse({ bonk: { sounds: [boop] } });
      expect(bonk.sounds).toEqual([{ ...boop, volume: 100 }]);
      const loud = twitchChatConfigSchema.safeParse({
        bonk: { sounds: [{ ...boop, volume: 101 }] },
      });
      expect(loud.success).toBe(false);
    });

    it('only takes sounds uploaded on this dashboard', () => {
      for (const url of [
        'https://evil.example/boop.mp3',
        '/media/abcdefghij0123456789.png',
        'javascript:alert(1)',
        '',
      ]) {
        const parsed = twitchChatConfigSchema.safeParse({ bonk: { sounds: [{ ...boop, url }] } });
        expect(parsed.success).toBe(false);
      }
      for (const url of [URL_MP3, 'https://dash.example/media/abcdefghij0123456789.ogg']) {
        const parsed = twitchChatConfigSchema.safeParse({ bonk: { sounds: [{ ...boop, url }] } });
        expect(parsed.success).toBe(true);
      }
    });

    it('takes every kind of sound choice for an item', () => {
      for (const sound of ['thud', 'none', 'default', 'random', 'custom:boop']) {
        const parsed = twitchChatConfigSchema.safeParse({
          bonk: { sounds: [boop], items: [item(sound)] },
        });
        expect(parsed.success).toBe(true);
      }
      for (const sound of ['loud', 'custom:', 'custom:Boop', 42]) {
        const parsed = twitchChatConfigSchema.safeParse({
          bonk: { sounds: [boop], items: [item(sound)] },
        });
        expect(parsed.success).toBe(false);
      }
    });

    it('refuses an item or the default pointing at a deleted sound', () => {
      expect(twitchChatConfigProblems({ bonk: { items: [item('custom:gone')] } })).toEqual([
        expect.stringContaining('“Frog” uses a sound that was deleted.'),
      ]);
      expect(twitchChatConfigProblems({ bonk: { defaultSound: 'custom:gone' } })).toEqual([
        expect.stringContaining('The default hit sound was deleted'),
      ]);
      const parsed = twitchChatConfigSchema.safeParse({
        bonk: { sounds: [boop], defaultSound: 'custom:gone' },
      });
      expect(parsed.success).toBe(false);
      if (!parsed.success) expect(parsed.error.issues[0]?.path).toEqual(['bonk', 'defaultSound']);
      expect(
        twitchChatConfigSchema.safeParse({
          bonk: { sounds: [boop], defaultSound: 'custom:boop', items: [item('custom:boop')] },
        }).success,
      ).toBe(true);
    });

    it('never lets the default sound be "default"', () => {
      expect(twitchChatConfigSchema.safeParse({ bonk: { defaultSound: 'default' } }).success).toBe(
        false,
      );
      for (const defaultSound of ['random', 'none', 'squeak']) {
        expect(twitchChatConfigSchema.safeParse({ bonk: { defaultSound } }).success).toBe(true);
      }
    });

    it('refuses two sounds with one id, and more than the cap', () => {
      expect(
        twitchChatConfigProblems({ bonk: { sounds: [boop, { ...boop, name: 'Other' }] } }),
      ).toEqual([expect.stringContaining('Two bonk sounds share an id.')]);
      const many = Array.from({ length: TWITCH_BONK_MAX_SOUNDS + 1 }, (_, index) => ({
        ...boop,
        id: `s${index}`,
      }));
      expect(twitchChatConfigSchema.safeParse({ bonk: { sounds: many } }).success).toBe(false);
      expect(
        twitchChatConfigSchema.safeParse({
          bonk: { sounds: many.slice(0, TWITCH_BONK_MAX_SOUNDS) },
        }).success,
      ).toBe(true);
    });
  });

  it('frees the !bonk name while Bonk is off', () => {
    const custom = { commands: [command('a', 'bonk')] };
    expect(twitchChatConfigSchema.safeParse(custom).success).toBe(true);
    expect(
      twitchChatConfigProblems({
        ...custom,
        points: { enabled: true },
        bonk: { enabled: true },
      }),
    ).toEqual(['Command !bonk: !bonk is a default command (turn that off first).']);
  });
});

describe('Twitch check-in settings', () => {
  const URL_MP3 = '/media/abcdefghij0123456789.mp3';

  it('starts off with a ribbit, points and a streak bonus', () => {
    const { checkIn, defaults } = twitchChatConfigSchema.parse({});
    expect(checkIn).toEqual({
      enabled: false,
      command: 'ribbit',
      aliases: [],
      reward: 50,
      streakBonus: 10,
      streakCap: 10,
      sound: 'ribbit',
      volume: 80,
      reply: true,
    });
    expect(defaults.checkin).toEqual({ enabled: true, permission: 'everyone', cooldown: 0 });
    expect(TWITCH_SECTIONS).toContain('checkIn');
    const doc = TWITCH_DEFAULTS.find((entry) => entry.key === 'checkin');
    expect(doc).toMatchObject({ name: 'ribbit', group: 'Points', permission: 'everyone' });
  });

  it('checks the numbers', () => {
    for (const checkIn of [
      { reward: -1 },
      { streakBonus: 1.5 },
      { streakCap: 0 },
      { streakCap: TWITCH_CHECKIN_MAX_STREAK_CAP + 1 },
      { volume: 101 },
      { sound: 'moo' },
    ]) {
      expect(twitchChatConfigSchema.safeParse({ checkIn }).success).toBe(false);
    }
    expect(
      twitchChatConfigSchema.safeParse({ checkIn: { reward: 0, streakBonus: 0 } }).success,
    ).toBe(true);
  });

  it('accepts built-in, random and default sounds, and uploaded ones that still exist', () => {
    for (const sound of ['bonk', 'none', 'random', 'default']) {
      expect(twitchChatConfigSchema.parse({ checkIn: { sound } }).checkIn.sound).toBe(sound);
    }
    const boop = { id: 'boop', name: 'Boop', url: URL_MP3 };
    expect(
      twitchChatConfigSchema.safeParse({
        bonk: { sounds: [boop] },
        checkIn: { sound: 'custom:boop' },
      }).success,
    ).toBe(true);
    expect(twitchChatConfigProblems({ checkIn: { sound: 'custom:gone' } })).toEqual([
      'The check-in sound was deleted. Pick another one.',
    ]);
    const parsed = twitchChatConfigSchema.safeParse({ checkIn: { sound: 'custom:gone' } });
    if (!parsed.success) expect(parsed.error.issues[0]?.path).toEqual(['checkIn', 'sound']);
  });

  it('offers !ribbit while check-ins are on, with or without Points', () => {
    const doc = { group: 'Points', key: 'checkin' } as const;
    const off = twitchChatConfigSchema.parse({ points: { enabled: true } });
    const on = twitchChatConfigSchema.parse({ checkIn: { enabled: true } });
    expect(twitchDefaultAvailable(doc, off)).toBe(false);
    expect(twitchDefaultAvailable(doc, on)).toBe(true);
    expect(on.points.enabled).toBe(false);
    // The other Points commands still need Points.
    expect(twitchDefaultAvailable({ group: 'Points', key: 'points' }, on)).toBe(false);
    // Callers that don't pass check-in settings never see it.
    expect(twitchDefaultAvailable(doc, { points: { enabled: true }, tts: on.tts })).toBe(false);
  });

  it('frees the !ribbit name while check-ins are off', () => {
    const custom = { commands: [command('a', 'ribbit')] };
    expect(twitchChatConfigSchema.safeParse(custom).success).toBe(true);
    expect(twitchChatConfigProblems({ ...custom, checkIn: { enabled: true } })).toEqual([
      'Command !ribbit: !ribbit is now the check-in command (Points page). Switch this custom command off or rename it first.',
    ]);
    // An alias clashes the same way.
    expect(
      twitchChatConfigProblems({
        commands: [command('a', 'frog', { aliases: ['ribbit'] })],
        checkIn: { enabled: true },
      }),
    ).toEqual([
      'Command !frog: !ribbit is now the check-in command (Points page). Switch this custom command off or rename it first.',
    ]);
    expect(
      twitchChatConfigSchema.safeParse({
        ...custom,
        checkIn: { enabled: true },
        defaults: { checkin: { enabled: false } },
      }).success,
    ).toBe(true);
  });

  it('takes another command name and other names, and frees !ribbit', () => {
    const daily = { enabled: true, command: ' !Daily ', aliases: ['CheckIn'] };
    const config = twitchChatConfigSchema.parse({
      commands: [command('a', 'ribbit')],
      checkIn: daily,
    });
    expect(config.checkIn).toMatchObject({ command: 'daily', aliases: ['checkin'] });
    const doc = TWITCH_DEFAULTS.find((entry) => entry.key === 'checkin');
    if (!doc) throw new Error('no check-in');
    expect(twitchDefaultNames(doc, config)).toEqual(['daily', 'checkin']);
    expect(twitchDefaultNames({ key: 'song', name: 'song', aliases: ['np'] }, config)).toEqual([
      'song',
      'np',
    ]);
    expect(twitchCheckInNamed(config, 'daily')).toBe(true);
    expect(twitchCheckInNamed(config, 'checkin')).toBe(true);
    expect(twitchCheckInNamed(config, 'ribbit')).toBe(false);
    expect(twitchNameTaken(config, 'daily')).toBe(true);
    // Off, on either page: the names mean nothing.
    for (const off of [
      { checkIn: { ...daily, enabled: false } },
      { checkIn: daily, defaults: { checkin: { enabled: false } } },
    ]) {
      expect(twitchCheckInNamed(twitchChatConfigSchema.parse(off), 'daily')).toBe(false);
    }
    // The new names clash like the old one did, aliases too.
    expect(
      twitchChatConfigProblems({ commands: [command('a', 'checkin')], checkIn: daily }),
    ).toEqual([
      'Command !checkin: !checkin is now the check-in command (Points page). Switch this custom command off or rename it first.',
    ]);
  });

  it('refuses the bot’s own command names, repeats and odd characters', () => {
    const problems = (checkIn: Record<string, unknown>, rest: Record<string, unknown> = {}) =>
      twitchChatConfigProblems({ ...rest, checkIn: { enabled: true, ...checkIn } });
    expect(problems({ command: 'uptime' })).toEqual([
      '!uptime is one of the bot’s own commands, so the check-in command needs another name (Points page).',
    ]);
    expect(problems({ aliases: ['uptime'] })).toHaveLength(1);
    expect(problems({ command: 'daily', aliases: ['daily'] })).toEqual([
      'The check-in command lists !daily twice.',
    ]);
    expect(problems({ command: 'check-in' })).toHaveLength(1);
    expect(problems({ command: '' })).toHaveLength(1);
    // Free while that command is off or doesn't exist here; never while check-ins are off.
    expect(problems({ command: 'uptime' }, { defaults: { uptime: { enabled: false } } })).toEqual(
      [],
    );
    expect(problems({ command: 'points' })).toEqual([]);
    expect(problems({ command: 'points' }, { points: { enabled: true } })).toHaveLength(1);
    expect(problems({ command: 'uptime', enabled: false })).toEqual([]);
    // !minecraft steps aside for a channel's own command, the check-in included.
    expect(problems({ command: 'minecraft' })).toEqual([]);
    // A reward's name is reported from the reward's side.
    expect(
      problems(
        { command: 'hydrate' },
        { rewards: { rewards: [{ id: 'r', title: 'Hydrate', command: 'hydrate', cost: 0 }] } },
      ),
    ).toEqual([
      'Reward “Hydrate”: !hydrate is the check-in command (Points page). Pick another name.',
    ]);
  });

  it('lets a switched-off custom command keep a default’s name', () => {
    // The live channel's old custom !ribbit: switched off, check-ins can go on.
    const off = command('a', 'ribbit', { enabled: false, aliases: ['frog'] });
    expect(
      twitchChatConfigSchema.safeParse({ commands: [off], checkIn: { enabled: true } }).success,
    ).toBe(true);
    expect(
      twitchChatConfigSchema.safeParse({ commands: [command('b', 'uptime', { enabled: false })] })
        .success,
    ).toBe(true);
    // Two custom commands still can't share a name, on or off.
    expect(
      twitchChatConfigProblems({
        commands: [off, command('b', 'frog', { enabled: false })],
        checkIn: { enabled: true },
      }),
    ).toEqual(['Command !frog: !frog is used by two commands.']);
    // A switched-on one after a switched-off one still clashes with the default.
    expect(
      twitchChatConfigProblems({
        commands: [off, command('b', 'ribbit2', { aliases: ['ribbit'] })],
        checkIn: { enabled: true },
      }),
    ).toEqual([
      'Command !ribbit2: !ribbit is now the check-in command (Points page). Switch this custom command off or rename it first.',
      'Command !ribbit2: !ribbit is used by two commands.',
    ]);
  });

  it('adds the streak bonus up to the cap', () => {
    const config = { reward: 50, streakBonus: 10, streakCap: 3 };
    expect(twitchCheckInReward(config, 1)).toBe(50);
    expect(twitchCheckInReward(config, 2)).toBe(60);
    expect(twitchCheckInReward(config, 4)).toBe(80);
    expect(twitchCheckInReward(config, 40)).toBe(80);
    expect(twitchCheckInReward(config, 0)).toBe(50);
    expect(twitchCheckInReward({ reward: 0, streakBonus: 0, streakCap: 10 }, 9)).toBe(0);
  });
});

describe('Twitch chat permissions', () => {
  it('reads the highest badge', () => {
    expect(twitchLevelFromBadges([])).toBe('everyone');
    expect(twitchLevelFromBadges(['subscriber', 'premium'])).toBe('subscriber');
    expect(twitchLevelFromBadges(['founder'])).toBe('subscriber');
    expect(twitchLevelFromBadges(['subscriber', 'vip'])).toBe('vip');
    expect(twitchLevelFromBadges(['moderator', 'subscriber'])).toBe('moderator');
    expect(twitchLevelFromBadges(['broadcaster', 'subscriber'])).toBe('broadcaster');
  });

  it('lets higher levels use lower commands', () => {
    expect(twitchCanUse('moderator', 'vip')).toBe(true);
    expect(twitchCanUse('vip', 'subscriber')).toBe(true);
    expect(twitchCanUse('subscriber', 'vip')).toBe(false);
  });
});

describe('Twitch model actions', () => {
  const action = (id: string, extra: Record<string, unknown> = {}) => ({
    id,
    label: 'Shake',
    hotkey: { id: 'ffcf66d18fb44cefb50bc8dcd9fd2fa3', name: 'Anim Shake' },
    kind: 'animation',
    ...extra,
  });
  const withCommand = (id: string, name: string, extra: Record<string, unknown> = {}) =>
    action(id, { command: { enabled: true, name, ...extra } });

  it('is off by default and saves on its own', () => {
    const { modelActions } = twitchChatConfigSchema.parse({});
    expect(modelActions).toEqual({
      enabled: false,
      liveOnly: true,
      globalCooldown: 3,
      actions: [],
    });
    expect(TWITCH_SECTIONS).toContain('modelActions');
  });

  it('fills in an action’s defaults', () => {
    const parsed = twitchChatConfigSchema.parse({
      modelActions: { actions: [action('a1', { kind: undefined })] },
    });
    expect(parsed.modelActions.actions[0]).toEqual({
      id: 'a1',
      enabled: true,
      label: 'Shake',
      hotkey: { id: 'ffcf66d18fb44cefb50bc8dcd9fd2fa3', name: 'Anim Shake' },
      kind: 'other',
      length: 5,
      expression: { mode: 'timed', seconds: 30 },
      command: { enabled: false, name: '', permission: 'everyone', cost: 0, userCooldown: 30 },
      reward: { enabled: false, title: '' },
      bits: { enabled: false, min: 100 },
      subs: false,
      giftSubs: false,
      follows: false,
      raids: false,
    });
  });

  it('keeps an animation length within 0.5 to 60 seconds', () => {
    const lengthOk = (length: number) =>
      twitchChatConfigSchema.safeParse({ modelActions: { actions: [action('a1', { length })] } })
        .success;
    expect(lengthOk(0.5)).toBe(true);
    expect(lengthOk(60)).toBe(true);
    expect(lengthOk(0.4)).toBe(false);
    expect(lengthOk(61)).toBe(false);
  });

  it('checks hotkeys and command names', () => {
    const ok = (extra: Record<string, unknown>) =>
      twitchChatConfigSchema.safeParse({ modelActions: { actions: [action('a1', extra)] } })
        .success;
    expect(ok({ hotkey: { id: 'not-hex', name: 'Anim Shake' } })).toBe(false);
    expect(ok({ hotkey: { id: '', name: '' } })).toBe(false);
    expect(ok({ hotkey: { id: '', name: 'Anim Shake' } })).toBe(true);
    expect(ok({ command: { name: 'has space' } })).toBe(false);
    expect(ok({ label: '' })).toBe(false);
    const parsed = twitchChatConfigSchema.parse({
      modelActions: { actions: [action('a1', { command: { name: '!HeadPat' } })] },
    });
    expect(parsed.modelActions.actions[0]?.command.name).toBe('headpat');
  });

  it('needs a name for a switched-on command and a title for a switched-on reward', () => {
    expect(
      twitchChatConfigProblems({
        modelActions: {
          actions: [action('a1', { command: { enabled: true }, reward: { enabled: true } })],
        },
      }),
    ).toEqual([
      'Model action “Shake”: Give the chat command a name, or switch it off.',
      'Model action “Shake”: Type the channel point reward’s title, or switch it off.',
    ]);
  });

  it('keeps action commands clear of defaults, enabled custom commands and each other', () => {
    const problems = (config: Record<string, unknown>) => twitchChatConfigProblems(config);
    expect(
      problems({ modelActions: { enabled: true, actions: [withCommand('a1', 'uptime')] } }),
    ).toEqual(['Model action “Shake”: !uptime is a default command (turn that off first).']);
    // A default that's switched off doesn't own its name.
    expect(
      problems({
        defaults: { uptime: { enabled: false } },
        modelActions: { enabled: true, actions: [withCommand('a1', 'uptime')] },
      }),
    ).toEqual([]);
    expect(
      problems({
        commands: [command('c1', 'hi', { aliases: ['shake'] })],
        modelActions: { enabled: true, actions: [withCommand('a1', 'shake')] },
      }),
    ).toEqual([
      'Command !hi: !shake is the “Shake” model action’s command (Model page). Pick another name, or switch that action’s command off first.',
      'Model action “Shake”: !shake is a custom command. Switch that command off or pick another name.',
    ]);
    expect(
      problems({
        commands: [command('c1', 'shake', { enabled: false })],
        modelActions: { enabled: true, actions: [withCommand('a1', 'shake')] },
      }),
    ).toEqual([]);
    expect(
      problems({
        modelActions: {
          enabled: true,
          actions: [withCommand('a1', 'shake'), withCommand('a2', 'shake')],
        },
      }),
    ).toEqual(['Model action “Shake”: !shake is used by two model actions.']);
    // While the feature, the action or its command is off, the name isn't taken.
    for (const modelActions of [
      { enabled: false, actions: [withCommand('a1', 'uptime')] },
      { enabled: true, actions: [{ ...withCommand('a1', 'uptime'), enabled: false }] },
      { enabled: true, actions: [action('a1', { command: { name: 'uptime' } })] },
    ]) {
      expect(problems({ modelActions })).toEqual([]);
    }
  });

  it('tells whoever adds a clashing custom command (like !addcmd) that a model action has the name', () => {
    const parsed = twitchChatConfigSchema.safeParse({
      commands: [command('c1', 'shake')],
      modelActions: { enabled: true, actions: [withCommand('a1', 'shake')] },
    });
    expect(parsed.success).toBe(false);
    // The bot's !addcmd replies with the first problem, unprefixed.
    if (!parsed.success) {
      expect(parsed.error.issues[0]?.path).toEqual(['commands', 0, 'name']);
      expect(parsed.error.issues[0]?.message).toBe(
        '!shake is the “Shake” model action’s command (Model page). Pick another name, or switch that action’s command off first.',
      );
    }
    // A switched-off action command doesn't hold the name.
    expect(
      twitchChatConfigProblems({
        commands: [command('c1', 'shake')],
        modelActions: { enabled: false, actions: [withCommand('a1', 'shake')] },
      }),
    ).toEqual([]);
  });

  it('needs Points on to charge for an action command', () => {
    const modelActions = { enabled: true, actions: [withCommand('a1', 'shake', { cost: 50 })] };
    expect(twitchChatConfigProblems({ modelActions })).toEqual([
      'Model action “Shake”: Turn on Points to charge for !shake, or set the cost to 0.',
    ]);
    const parsed = twitchChatConfigSchema.safeParse({ modelActions });
    if (!parsed.success) {
      expect(parsed.error.issues[0]?.path).toEqual([
        'modelActions',
        'actions',
        0,
        'command',
        'cost',
      ]);
    }
    expect(twitchChatConfigProblems({ modelActions, points: { enabled: true } })).toEqual([]);
  });

  it('refuses two actions with one id', () => {
    expect(
      twitchChatConfigProblems({ modelActions: { actions: [action('a1'), action('a1')] } }),
    ).toEqual(['Model action “Shake”: Two model actions share an id.']);
  });

  it('finds the action for a chat command or a reward', () => {
    const config = twitchChatConfigSchema.parse({
      modelActions: {
        enabled: true,
        actions: [
          withCommand('a1', 'shake'),
          action('a2', { label: 'Pat', reward: { enabled: true, title: 'Head Pat' } }),
          action('a3', { label: 'Pat too', reward: { enabled: true, title: ' head pat ' } }),
          action('a4', {
            label: 'Off',
            enabled: false,
            reward: { enabled: true, title: 'Head pat' },
          }),
          action('a5', { label: 'Reward off', reward: { enabled: false, title: 'Head pat' } }),
        ],
      },
    });
    expect(modelActionByCommand(config, '!Shake')?.id).toBe('a1');
    expect(modelActionByCommand(config, 'shake')?.id).toBe('a1');
    expect(modelActionByCommand(config, 'headpat')).toBeNull();
    expect(modelActionByCommand(config, '')).toBeNull();
    expect(modelActionsForReward(config, 'HEAD PAT').map((entry) => entry.id)).toEqual([
      'a2',
      'a3',
    ]);
    expect(modelActionsForReward(config, '')).toEqual([]);
    const off = { modelActions: { ...config.modelActions, enabled: false } };
    expect(modelActionByCommand(off, 'shake')).toBeNull();
    expect(modelActionsForReward(off, 'Head Pat')).toEqual([]);
  });

  it('suggests the Type-H4 model’s five actions, ready to save', () => {
    expect(TWITCH_MODEL_ACTION_SUGGESTIONS.map((entry) => entry.hotkey.name)).toEqual([
      'Anim Gift',
      'Anim Shake',
      'Anim Head Pat',
      'Anim Bit Drop',
      'EXP - Hair OFF',
    ]);
    const [gift, shake, headpat, bitDrop, hairOff] = TWITCH_MODEL_ACTION_SUGGESTIONS;
    expect(gift).toMatchObject({ kind: 'animation', giftSubs: true, command: { enabled: false } });
    expect(shake?.command).toMatchObject({
      enabled: true,
      name: 'shake',
      permission: 'everyone',
      cost: 0,
    });
    expect([gift, shake, headpat, bitDrop].map((entry) => entry?.length)).toEqual([4.5, 8, 5, 9]);
    expect(headpat?.command).toMatchObject({ enabled: true, name: 'headpat', cost: 0 });
    expect(bitDrop?.bits).toEqual({ enabled: true, min: 100 });
    expect(hairOff).toMatchObject({
      kind: 'expression',
      expression: { mode: 'timed', seconds: 15 },
      command: { enabled: true, name: 'hairoff', permission: 'moderator' },
    });
    // All five saved together (with ids, as the dashboard adds them) is a valid config.
    const actions = TWITCH_MODEL_ACTION_SUGGESTIONS.map((entry, index) => ({
      ...entry,
      id: `s${index}`,
    }));
    expect(twitchChatConfigProblems({ modelActions: { enabled: true, actions } })).toEqual([]);
  });
});
