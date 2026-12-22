import { describe, expect, it } from 'vitest';
import { STREAM_ALERTS_MAX, STREAM_ALERT_MAX_AGE_MS } from '../twitchStreamAlerts';
import { TWITCH_SECTIONS, twitchChatConfigProblems, twitchChatConfigSchema } from './twitchChat';
import {
  raidPartySchema,
  readStreamAlertEvent,
  readStreamAlertEvents,
  streamAlertDesignSchema,
  streamAlertsMediaPaths,
  streamAlertsOverlayState,
  twitchStreamAlertsSchema,
} from './twitchStreamAlerts';

const ID = 'cmhx2k9z80000abcdefghijkl';
const ID2 = 'cmhx2k9z80000abcdefghijkm';

const goal = (over: Record<string, unknown> = {}) => ({
  id: 'goal-1',
  name: 'Big follow goal',
  trigger: { type: 'goal', metric: 'followers', target: 50, ...over },
});

describe('defaults', () => {
  it('parses {} into a complete, switched-off-by-default section', () => {
    const section = twitchStreamAlertsSchema.parse({});
    expect(section.enabled).toBe(true);
    expect(section.alerts).toEqual([]);
    expect(section.general).toEqual({ masterVolume: 80, gapMs: 600 });
    expect(section.raidParty.enabled).toBe(false);
    expect(section.raidParty.durationSeconds).toBe(30);
    expect(section.raidParty.cooldownSeconds).toBe(120);
    expect(section.raidParty.frogs).toBe(3);
    expect(section.raidParty.text.title).toBe('$(raider) is raiding with $(viewers) viewers!');
    expect(section.raidParty.lights.effects).toEqual(['edgeGlow', 'beams', 'confetti']);
    expect(section.raidParty.lights.coverage).toBe('edges');
    expect(section.raidParty.lights.strobe).toEqual({
      enabled: false,
      hz: 2,
      color: '#FFFFFF',
      intensity: 40,
    });
  });

  it('gives a design every default', () => {
    const design = streamAlertDesignSchema.parse({});
    expect(design.layout).toBe('stack-image-top');
    expect(design.position).toEqual({ x: 50, y: 50, width: 40, rotate: 0 });
    expect(design.sound).toEqual({ url: null, volume: 70, delayMs: 0 });
    expect(design.duration).toEqual({ mode: 'fixed', seconds: 8 });
    expect(design.backdrop.color).toBe('#9147FF');
    expect(design.animation.in).toBe('pop');
  });

  it('is part of the Twitch settings, and settings without it still parse', () => {
    const config = twitchChatConfigSchema.parse({});
    expect(config.streamAlerts.alerts).toEqual([]);
    expect(TWITCH_SECTIONS).toContain('streamAlerts');
    const saved = twitchChatConfigSchema.parse({ streamAlerts: { alerts: [goal()] } });
    const again = twitchChatConfigSchema.parse(JSON.parse(JSON.stringify(saved)));
    expect(again.streamAlerts).toEqual(saved.streamAlerts);
  });
});

describe('media fields', () => {
  it('stores a pasted address as its path and refuses outside links', () => {
    const design = streamAlertDesignSchema.parse({
      media: { url: `https://dash.example.com/media/${ID}.webm` },
      sound: { url: ` /media/${ID2}.ogg ` },
    });
    expect(design.media.url).toBe(`/media/${ID}.webm`);
    expect(design.sound.url).toBe(`/media/${ID2}.ogg`);
    expect(streamAlertDesignSchema.parse({ media: { url: '' } }).media.url).toBeNull();
    const bad = streamAlertDesignSchema.safeParse({ media: { url: 'https://example.com/a.gif' } });
    expect(bad.success).toBe(false);
    expect(bad.error?.issues[0]?.message).toBe('Upload the picture or video here.');
    expect(streamAlertDesignSchema.safeParse({ sound: { url: `/media/${ID}.webm` } }).success).toBe(
      false,
    );
  });

  it('needs a file for each party track and picture', () => {
    expect(raidPartySchema.safeParse({ music: { tracks: [{ url: null }] } }).success).toBe(false);
    expect(raidPartySchema.safeParse({ items: [{ id: 'a' }] }).success).toBe(false);
    expect(raidPartySchema.safeParse({ frogs: 0 }).success).toBe(true);
    expect(raidPartySchema.safeParse({ frogs: 8 }).success).toBe(false);
    const party = raidPartySchema.parse({
      music: { tracks: [{ url: `/media/${ID}.mp3` }] },
      items: [{ id: 'a', url: `/media/${ID2}.gif` }],
    });
    expect(party.music.tracks[0]?.loop).toBe(true);
    expect(party.items[0]?.layer).toBe('front');
  });
});

describe('refusals', () => {
  it('refuses an all-time bits goal', () => {
    const result = twitchStreamAlertsSchema.safeParse({
      alerts: [goal({ metric: 'bits', scope: 'total' })],
    });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toContain('no all-time bits total');
  });

  it('refuses a "since" goal with no date and takes one with a date', () => {
    expect(twitchStreamAlertsSchema.safeParse({ alerts: [goal({ scope: 'since' })] }).success).toBe(
      false,
    );
    expect(
      twitchStreamAlertsSchema.safeParse({
        alerts: [goal({ scope: 'since', since: '2026-12-01T20:00:00.000Z' })],
      }).success,
    ).toBe(true);
  });

  it('refuses a strobe over 3 flashes a second', () => {
    const result = raidPartySchema.safeParse({ lights: { strobe: { enabled: true, hz: 3.5 } } });
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.message).toBe('Strobe is limited to 3 flashes a second.');
    expect(raidPartySchema.safeParse({ lights: { strobe: { intensity: 61 } } }).success).toBe(
      false,
    );
  });

  it('refuses too many alerts and repeated ids', () => {
    const many = Array.from({ length: STREAM_ALERTS_MAX + 1 }, (_, i) => ({
      ...goal(),
      id: `g${i}`,
    }));
    expect(twitchStreamAlertsSchema.safeParse({ alerts: many }).success).toBe(false);
    const twice = twitchStreamAlertsSchema.safeParse({ alerts: [goal(), goal()] });
    expect(twice.success).toBe(false);
    expect(twice.error?.issues[0]?.message).toContain('same id');
  });

  it('names the alert in the dashboard’s problem list', () => {
    const problems = twitchChatConfigProblems({
      streamAlerts: { alerts: [goal({ metric: 'bits', scope: 'total' })] },
    });
    expect(problems[0]).toMatch(/^Stream alert “Big follow goal”: /);
  });

  it('keeps the strobe chip in step with the strobe switch', () => {
    const on = raidPartySchema.parse({ lights: { effects: ['beams'], strobe: { enabled: true } } });
    expect(on.lights.effects).toEqual(['beams', 'strobe']);
    const off = raidPartySchema.parse({ lights: { effects: ['strobe', 'beams', 'beams'] } });
    expect(off.lights.effects).toEqual(['beams']);
  });

  it('needs at least one Twitch goal type', () => {
    const alert = { id: 't', name: 'Twitch goal', trigger: { type: 'twitch-goal', goalTypes: [] } };
    expect(twitchStreamAlertsSchema.safeParse({ alerts: [alert] }).success).toBe(false);
  });
});

describe('readStreamAlertEvent', () => {
  const now = 5_000_000;
  const base = {
    seq: 1,
    at: now,
    type: 'alert',
    id: 'a1',
    alertId: 'test-alert',
    trigger: 'event',
    event: 'bits',
    priority: 1,
    vars: { name: 'Froggo', amount: 100 },
  };

  it('lets only a test carry its own design', () => {
    const test = readStreamAlertEvent({ ...base, source: 'test', design: { layout: 'text-only' } });
    expect(test?.type === 'alert' && test.design?.layout).toBe('text-only');
    const live = readStreamAlertEvent({ ...base, source: 'live', design: { layout: 'text-only' } });
    expect(live && 'design' in live).toBe(false);
  });

  it('drops a test whose design or party doesn’t parse', () => {
    expect(
      readStreamAlertEvent({ ...base, source: 'test', design: { layout: 'giant-blink' } }),
    ).toBeNull();
    const party = {
      seq: 2,
      at: now,
      type: 'party',
      id: 'p1',
      source: 'test',
      raider: { name: 'FroggoFan', login: 'froggofan', avatar: null },
      viewers: 42,
    };
    expect(readStreamAlertEvent({ ...party, party: { lights: { strobe: { hz: 9 } } } })).toBeNull();
    const ok = readStreamAlertEvent({ ...party, party: {} });
    expect(ok?.type === 'party' && ok.party?.durationSeconds).toBe(30);
    const manual = readStreamAlertEvent({ ...party, source: 'manual', party: {} });
    expect(manual && 'party' in manual).toBe(false);
  });

  it('reads a Redis list with the full check', () => {
    const lines = [
      JSON.stringify({ ...base, source: 'test', design: {} }),
      JSON.stringify({ ...base, seq: 2, at: now - STREAM_ALERT_MAX_AGE_MS - 1, source: 'live' }),
    ];
    const events = readStreamAlertEvents(lines, 0, now);
    expect(events).toHaveLength(1);
    expect(events[0]?.type === 'alert' && events[0].design?.layout).toBe('stack-image-top');
  });
});

describe('overlay settings', () => {
  const section = twitchStreamAlertsSchema.parse({
    alerts: [
      {
        ...goal(),
        design: { media: { url: `/media/${ID}.gif` }, sound: { url: `/media/${ID2}.mp3` } },
      },
      { id: 'off', name: 'Off', enabled: false, trigger: { type: 'event', event: 'follow' } },
    ],
    raidParty: { enabled: true, music: { tracks: [{ url: `/media/${ID2}.mp3` }] } },
  });

  it('sends switched-on alerts and the files to preload, party first, no repeats', () => {
    expect(streamAlertsMediaPaths(section)).toEqual([`/media/${ID2}.mp3`, `/media/${ID}.gif`]);
    const { settings, version } = streamAlertsOverlayState(section, true);
    expect(settings.enabled).toBe(true);
    expect(settings.alerts.map((alert) => alert.id)).toEqual(['goal-1']);
    expect(version).toBe(streamAlertsOverlayState(section, true).version);
    expect(streamAlertsOverlayState(section, false).version).not.toBe(version);
    expect(streamAlertsOverlayState(section, false).settings.enabled).toBe(false);
  });
});
