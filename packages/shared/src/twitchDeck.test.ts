import { describe, expect, it } from 'vitest';
import {
  DECK_EVENT_MAX_AGE_MS,
  DECK_OBS_REPORT_BYTES,
  bonkEventsAfter,
  deckActionNeedsConfirm,
  deckModsDefault,
  deckModsOpen,
  deckObsForReport,
  deckAppName,
  deckObsLinkHash,
  deckStreamlabsLinkHash,
  emptyDeckObsStatus,
  isDeckColor,
  isDeckEmoji,
  isDeckIcon,
  parseDeckObsStatus,
  readDeckObsCommand,
  readDeckObsHash,
  readDeckStreamlabsHash,
  twitchChatConfigProblems,
  twitchChatConfigSchema,
  twitchDeckActionSchema,
  twitchDeckButtonSchema,
  type DeckObsStatus,
  type TwitchBonkEvent,
} from './index';

describe('deck icons, emoji and colours', () => {
  it('knows its icons', () => {
    expect(isDeckIcon('mic-off')).toBe(true);
    expect(isDeckIcon('power')).toBe(true);
    expect(isDeckIcon('rocket')).toBe(false);
    expect(isDeckIcon(3)).toBe(false);
  });

  it('takes an emoji and nothing else', () => {
    expect(isDeckEmoji('🐸')).toBe(true);
    expect(isDeckEmoji('🌧️')).toBe(true);
    expect(isDeckEmoji('👩‍👩‍👧‍👦')).toBe(true);
    expect(isDeckEmoji('🇬🇧')).toBe(true);
    expect(isDeckEmoji('a')).toBe(false);
    expect(isDeckEmoji('1')).toBe(false);
    expect(isDeckEmoji('#')).toBe(false);
    expect(isDeckEmoji('hi 🐸')).toBe(false);
    expect(isDeckEmoji('')).toBe(false);
    expect(isDeckEmoji('🐸'.repeat(9))).toBe(false);
  });

  it('takes the named colours and lowercase #rrggbb', () => {
    expect(isDeckColor('pink')).toBe(true);
    expect(isDeckColor('green')).toBe(true);
    expect(isDeckColor('cream')).toBe(true);
    expect(isDeckColor('#a1b2c3')).toBe(true);
    expect(isDeckColor('#A1B2C3')).toBe(false);
    expect(isDeckColor('#abc')).toBe(false);
    expect(isDeckColor('red')).toBe(false);
    expect(isDeckColor('url(x)')).toBe(false);
  });
});

describe('twitchDeckActionSchema', () => {
  it('reads every kind of action', () => {
    for (const action of [
      { type: 'scene', scene: 'Live' },
      { type: 'mute', input: 'Mic/Aux', mode: 'toggle' },
      { type: 'stream', mode: 'stop' },
      { type: 'source', scene: 'Live', source: 'Webcam', mode: 'hide' },
      { type: 'media', input: 'BGM', mode: 'restart' },
      { type: 'hotkey', hotkey: { id: '', name: 'Cry' }, kind: 'expression' },
      { type: 'model-action', actionId: 'ma-1' },
      { type: 'model-reset' },
      { type: 'say', message: 'Hydrate!' },
    ]) {
      expect(twitchDeckActionSchema.safeParse(action).success, JSON.stringify(action)).toBe(true);
    }
  });

  it('refuses empty names, unknown modes and long messages', () => {
    expect(twitchDeckActionSchema.safeParse({ type: 'scene', scene: '  ' }).success).toBe(false);
    expect(
      twitchDeckActionSchema.safeParse({ type: 'scene', scene: 'x'.repeat(101) }).success,
    ).toBe(false);
    expect(
      twitchDeckActionSchema.safeParse({ type: 'mute', input: 'Mic', mode: 'louder' }).success,
    ).toBe(false);
    expect(twitchDeckActionSchema.safeParse({ type: 'stream', mode: 'pause' }).success).toBe(false);
    expect(twitchDeckActionSchema.safeParse({ type: 'say', message: '' }).success).toBe(false);
    expect(
      twitchDeckActionSchema.safeParse({ type: 'say', message: 'x'.repeat(301) }).success,
    ).toBe(false);
    expect(twitchDeckActionSchema.safeParse({ type: 'launch-rocket' }).success).toBe(false);
  });

  it('gives a hotkey expression a timed default', () => {
    const parsed = twitchDeckActionSchema.parse({
      type: 'hotkey',
      hotkey: { id: '', name: 'Cry' },
      kind: 'expression',
    });
    expect(parsed).toMatchObject({ expression: { mode: 'timed', seconds: 15 } });
  });

  it('only stream buttons need a second tap', () => {
    expect(deckActionNeedsConfirm({ type: 'stream' })).toBe(true);
    expect(
      deckActionNeedsConfirm(twitchDeckActionSchema.parse({ type: 'stream', mode: 'start' })),
    ).toBe(true);
    expect(deckActionNeedsConfirm({ type: 'scene' })).toBe(false);
  });
});

describe('twitchDeckButtonSchema', () => {
  const button = (extra: Record<string, unknown>) => ({
    id: 'deck-1',
    label: 'End Stream',
    icon: 'power',
    color: 'pink',
    action: { type: 'stream', mode: 'stop' },
    ...extra,
  });

  it('lets mods press every button by default but Go Live, End Stream included', () => {
    expect(twitchDeckButtonSchema.parse(button({})).mods).toBe(true);
    expect(
      twitchDeckButtonSchema.parse(button({ action: { type: 'stream', mode: 'start' } })).mods,
    ).toBe(false);
    expect(
      twitchDeckButtonSchema.parse(button({ action: { type: 'scene', scene: 'BRB' } })).mods,
    ).toBe(true);
    expect(twitchDeckButtonSchema.parse(button({ mods: false })).mods).toBe(false);
    expect(
      twitchDeckButtonSchema.parse(
        button({ action: { type: 'stream', mode: 'start' }, mods: true }),
      ).mods,
    ).toBe(true);
    expect(deckModsDefault({ type: 'stream', mode: 'stop' })).toBe(true);
    expect(deckModsDefault({ type: 'stream', mode: 'start' })).toBe(false);
  });

  it('checks the label, icon and colour', () => {
    expect(twitchDeckButtonSchema.safeParse(button({ label: '' })).success).toBe(false);
    expect(twitchDeckButtonSchema.safeParse(button({ label: 'x'.repeat(25) })).success).toBe(false);
    expect(twitchDeckButtonSchema.safeParse(button({ label: 'x'.repeat(24) })).success).toBe(true);
    expect(twitchDeckButtonSchema.safeParse(button({ icon: 'rocket' })).success).toBe(false);
    expect(twitchDeckButtonSchema.safeParse(button({ icon: '🐸' })).success).toBe(true);
    expect(twitchDeckButtonSchema.safeParse(button({ color: 'red' })).success).toBe(false);
    expect(twitchDeckButtonSchema.parse(button({ color: '#ABCDEF' })).color).toBe('#abcdef');
    expect(twitchDeckButtonSchema.safeParse(button({ color: 'javascript:1' })).success).toBe(false);
  });
});

describe('the deck section', () => {
  const buttons = (count: number) =>
    Array.from({ length: count }, (_, index) => ({
      id: `deck-${index}`,
      label: `Scene ${index}`,
      icon: 'clapperboard',
      color: 'green',
      action: { type: 'scene', scene: `Scene ${index}` },
    }));

  it('defaults to an empty four-column deck closed to mods', () => {
    const config = twitchChatConfigSchema.parse({});
    expect(config.deck).toEqual({ columns: 4, modsEnabled: false, buttons: [], devices: [] });
  });

  it('holds 32 buttons and 3 to 6 columns', () => {
    expect(twitchChatConfigSchema.safeParse({ deck: { buttons: buttons(32) } }).success).toBe(true);
    expect(twitchChatConfigSchema.safeParse({ deck: { buttons: buttons(33) } }).success).toBe(
      false,
    );
    expect(twitchChatConfigSchema.safeParse({ deck: { columns: 2 } }).success).toBe(false);
    expect(twitchChatConfigSchema.safeParse({ deck: { columns: 7 } }).success).toBe(false);
    expect(twitchChatConfigSchema.safeParse({ deck: { columns: 6 } }).success).toBe(true);
  });

  it('refuses two buttons with the same id', () => {
    const twice = [...buttons(1), ...buttons(1)];
    expect(twitchChatConfigSchema.safeParse({ deck: { buttons: twice } }).success).toBe(false);
  });

  it('names the button in its problems', () => {
    const problems = twitchChatConfigProblems({
      deck: { buttons: [{ ...buttons(1)[0], action: { type: 'scene', scene: '' } }] },
    });
    expect(problems.join(' ')).toContain('Scene 0');
  });

  it('opens the mods’ deck only with a channel, the viewer site and mods allowed', () => {
    const open = { channel: 'froggo', rewards: { viewerSite: true }, deck: { modsEnabled: true } };
    expect(deckModsOpen(open)).toBe(true);
    expect(deckModsOpen({ ...open, channel: null })).toBe(false);
    expect(deckModsOpen({ ...open, rewards: { viewerSite: false } })).toBe(false);
    expect(deckModsOpen({ ...open, deck: { modsEnabled: false } })).toBe(false);
  });
});

describe('readDeckObsCommand', () => {
  it('reads commands and trims names', () => {
    expect(readDeckObsCommand({ type: 'scene', scene: ' Live ' })).toEqual({
      type: 'scene',
      scene: 'Live',
    });
    expect(readDeckObsCommand({ type: 'mute', input: 'Mic' })).toEqual({
      type: 'mute',
      input: 'Mic',
      mode: 'toggle',
    });
    expect(readDeckObsCommand({ type: 'stream', mode: 'stop' })).toEqual({
      type: 'stream',
      mode: 'stop',
    });
    expect(
      readDeckObsCommand({ type: 'source', scene: 'Live', source: 'Cam', mode: 'show' }),
    ).toEqual({
      type: 'source',
      scene: 'Live',
      source: 'Cam',
      mode: 'show',
    });
    expect(readDeckObsCommand({ type: 'media', input: 'BGM', mode: 'nope' })).toEqual({
      type: 'media',
      input: 'BGM',
      mode: 'toggle',
    });
  });

  it('refuses anything else', () => {
    expect(readDeckObsCommand(null)).toBeNull();
    expect(readDeckObsCommand({ type: 'stream', mode: 'toggle' })).toBeNull();
    expect(readDeckObsCommand({ type: 'scene', scene: '' })).toBeNull();
    expect(readDeckObsCommand({ type: 'source', scene: 'Live' })).toBeNull();
    expect(readDeckObsCommand({ type: 'CallVendorRequest' })).toBeNull();
  });
});

describe('parseDeckObsStatus and deckObsForReport', () => {
  const connected: DeckObsStatus = {
    state: 'connected',
    scene: 'Live',
    scenes: ['Starting Soon', 'Live', 'BRB'],
    inputs: [{ name: 'Mic/Aux', muted: true }],
    media: [{ name: 'BGM', state: 'playing' }],
    items: [{ scene: 'Live', source: 'Cam', id: 3, enabled: true }],
    streaming: true,
    results: [{ id: 'press-0001', ok: true, message: 'Switched to Live.' }],
  };

  it('reads a connected status', () => {
    expect(parseDeckObsStatus(connected)).toEqual(connected);
  });

  it('drops lists unless connected, and bad entries', () => {
    const parsed = parseDeckObsStatus({ ...connected, state: 'unreachable' });
    expect(parsed).toMatchObject({
      state: 'unreachable',
      scene: null,
      scenes: [],
      inputs: [],
      streaming: false,
    });
    expect(parsed?.results).toHaveLength(1);
    expect(parseDeckObsStatus({ state: 'hacked' })).toBeNull();
    expect(parseDeckObsStatus('connected')).toBeNull();
    const bad = parseDeckObsStatus({
      ...connected,
      items: [{ scene: 'Live', source: 'Cam', id: -1 }],
      results: [{ id: 'NOT VALID', ok: true, message: 'x' }],
    });
    expect(bad?.items).toEqual([]);
    expect(bad?.results).toEqual([]);
  });

  it('cuts a huge OBS setup to fit the heartbeat', () => {
    const big: DeckObsStatus = {
      ...connected,
      items: Array.from({ length: 200 }, (_, id) => ({
        scene: 'S'.repeat(90),
        source: 'X'.repeat(90),
        id,
        enabled: true,
      })),
    };
    const report = deckObsForReport(big);
    expect(new TextEncoder().encode(JSON.stringify(report)).length).toBeLessThanOrEqual(
      DECK_OBS_REPORT_BYTES,
    );
    expect(report.truncated).toBe(true);
    expect(report.scenes).toEqual(connected.scenes);
    expect(deckObsForReport(connected).truncated).toBeUndefined();
    expect(emptyDeckObsStatus().state).toBe('off');
  });
});

describe('the overlay link’s OBS part', () => {
  it('round-trips the password and port', () => {
    expect(deckObsLinkHash('s3cret')).toBe('#obs=s3cret');
    expect(deckObsLinkHash('a b&c#d+e', 4460)).toBe('#obs=a%20b%26c%23d%2Be&obsport=4460');
    expect(readDeckObsHash(deckObsLinkHash('a b&c#d+e', 4460))).toEqual({
      password: 'a b&c#d+e',
      port: 4460,
    });
    expect(readDeckObsHash(deckObsLinkHash(''))).toEqual({ password: '', port: 4455 });
    expect(deckObsLinkHash('x', 99999)).toBe('#obs=x');
  });

  it('is off without #obs', () => {
    expect(readDeckObsHash('')).toBeNull();
    expect(readDeckObsHash('#')).toBeNull();
    expect(readDeckObsHash('#debug=1')).toBeNull();
    expect(readDeckObsHash('#obs=x&obsport=abc')).toEqual({ password: 'x', port: 4455 });
  });
});

describe('the overlay link’s Streamlabs part', () => {
  it('round-trips the API token and port', () => {
    expect(deckStreamlabsLinkHash('abc123')).toBe('#slobs=abc123');
    expect(deckStreamlabsLinkHash('a b&c#d', 59651)).toBe('#slobs=a%20b%26c%23d&slport=59651');
    expect(readDeckStreamlabsHash(deckStreamlabsLinkHash('a b&c#d', 59651))).toEqual({
      token: 'a b&c#d',
      port: 59651,
    });
    expect(readDeckStreamlabsHash(deckStreamlabsLinkHash('tok'))).toEqual({
      token: 'tok',
      port: 59650,
    });
    expect(deckStreamlabsLinkHash('x', 0)).toBe('#slobs=x');
  });

  it('is off without #slobs, and leaves the OBS part to OBS', () => {
    expect(readDeckStreamlabsHash('')).toBeNull();
    expect(readDeckStreamlabsHash('#obs=pw')).toBeNull();
    expect(readDeckStreamlabsHash('#slobs=x&slport=abc')).toEqual({ token: 'x', port: 59650 });
    expect(readDeckObsHash('#slobs=x')).toBeNull();
    // Both parts (someone pasted both): each reader finds its own.
    expect(readDeckObsHash('#obs=pw&slobs=tok')).toEqual({ password: 'pw', port: 4455 });
    expect(readDeckStreamlabsHash('#obs=pw&slobs=tok')).toEqual({ token: 'tok', port: 59650 });
  });
});

describe('the app in the OBS status', () => {
  const base = emptyDeckObsStatus('connected');

  it('keeps a known app and drops anything else', () => {
    expect(parseDeckObsStatus({ ...base, app: 'streamlabs' })?.app).toBe('streamlabs');
    expect(parseDeckObsStatus({ ...base, app: 'obs' })?.app).toBe('obs');
    expect(parseDeckObsStatus({ ...base, app: 'xsplit' })).not.toHaveProperty('app');
    // Overlays from before Streamlabs support send none.
    expect(parseDeckObsStatus(base)).not.toHaveProperty('app');
    expect(deckObsForReport({ ...base, app: 'streamlabs' }).app).toBe('streamlabs');
  });

  it('names the app', () => {
    expect(deckAppName('obs')).toBe('OBS');
    expect(deckAppName('streamlabs')).toBe('Streamlabs');
  });
});

describe('bonkEventsAfter and deck events', () => {
  const NOW = 1_800_000_000_000;
  const deck = (seq: number, ageMs: number): TwitchBonkEvent =>
    ({
      seq,
      at: NOW - ageMs,
      type: 'deck',
      id: `press-${seq}000000`,
      obs: { type: 'stream', mode: 'stop' },
      by: 'Froggo',
    }) as TwitchBonkEvent;

  it('never delivers a deck press older than ten seconds', () => {
    const events = [deck(1, DECK_EVENT_MAX_AGE_MS + 1), deck(2, DECK_EVENT_MAX_AGE_MS - 1)];
    const raw = events.map((event) => JSON.stringify(event));
    const out = bonkEventsAfter(raw, 0, NOW);
    expect(out.map((event) => event.seq)).toEqual([2]);
  });
});
