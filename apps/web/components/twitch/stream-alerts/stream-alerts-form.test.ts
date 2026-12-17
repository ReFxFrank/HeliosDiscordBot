import {
  STREAM_ALERTS_MAX,
  STREAM_ALERT_EVENTS,
  STREAM_ALERT_NAME_MAX,
  TWITCH_GOAL_TYPES,
  streamAlertDesignSchema,
  twitchChatConfigProblems,
  twitchChatConfigSchema,
  twitchStreamAlertsSchema,
  type StreamAlertTrigger,
} from '@refx/shared';
import { describe, expect, it } from 'vitest';
import {
  DESIGN_PRESETS,
  EMPTY_STATUS,
  GOAL_DEFAULT_NAMES,
  alertDesignProblem,
  alertGroup,
  alertNameHint,
  alertProblem,
  alertTab,
  blankAlert,
  blankPartyItem,
  blankTrack,
  dragPosition,
  dragWidth,
  duplicateAlert,
  eventVariantLabel,
  goalPastNote,
  goalProgressLabel,
  goalSourceOf,
  groupEventAlerts,
  manualPartyInput,
  moveAlert,
  moveAlertInGroup,
  nameForTrigger,
  nudgePosition,
  paletteName,
  partySummary,
  prepareStreamAlerts,
  presetDesign,
  presetPalette,
  raidPartyProblem,
  readStreamAlertsStatus,
  sampleVars,
  snapPointOf,
  snapPosition,
  streamAlertsProblem,
  strobeRedNote,
  toggleGoalTypes,
  toggleLightEffect,
  triggerSummary,
  varsForTrigger,
  type StreamAlerts,
} from './stream-alerts-form';

const MEDIA = '/media/abcdefghijklmnopqrstuvwx';
const section = (over: Partial<StreamAlerts> = {}): StreamAlerts => ({
  ...twitchStreamAlertsSchema.parse({}),
  ...over,
});
const goal = (over: Partial<Extract<StreamAlertTrigger, { type: 'goal' }>> = {}) => ({
  ...(blankAlert('goal', 'goal-1').trigger as Extract<StreamAlertTrigger, { type: 'goal' }>),
  ...over,
});

/** Saved through the real schema, the way the save action checks it. */
const saves = (value: StreamAlerts) =>
  twitchChatConfigProblems({ ...twitchChatConfigSchema.parse({}), streamAlerts: value });

describe('presets', () => {
  it('every preset parses as a design', () => {
    for (const preset of DESIGN_PRESETS) {
      expect(streamAlertDesignSchema.safeParse(preset.design).success).toBe(true);
      expect(presetDesign(preset.id)).toEqual(streamAlertDesignSchema.parse(preset.design));
    }
  });

  it('keeps the picture, sound, words and duration when a preset is applied', () => {
    const before = presetDesign('pond-card');
    const keep = {
      ...before,
      media: { ...before.media, url: `${MEDIA}.gif` },
      sound: { ...before.sound, url: `${MEDIA}.mp3`, volume: 40 },
      duration: { mode: 'media' as const, seconds: 12 },
      text: { ...before.text, title: 'Hi $(name)', message: 'Hello' },
    };
    const after = presetDesign('arcade', keep);
    expect(after.text.font).toBe('press-start-2p');
    expect(after.media.url).toBe(`${MEDIA}.gif`);
    expect(after.sound).toEqual(keep.sound);
    expect(after.duration).toEqual(keep.duration);
    expect(after.text.title).toBe('Hi $(name)');
    expect(after.text.message).toBe('Hello');
  });
});

describe('new and copied alerts', () => {
  it('makes alerts of every kind that save', () => {
    const alerts = [
      blankAlert('goal', 'a-goal'),
      blankAlert('twitch-goal', 'a-twitch'),
      ...STREAM_ALERT_EVENTS.map((event) => blankAlert('event', `a-${event}`, event)),
    ];
    const value = prepareStreamAlerts(section({ alerts }));
    expect(streamAlertsProblem(value)).toBeNull();
    expect(saves(value)).toEqual([]);
    expect(alerts[1]?.trigger).toEqual({ type: 'twitch-goal', goalTypes: [...TWITCH_GOAL_TYPES] });
    expect(alerts.map(alertTab)).toEqual([
      'goals',
      'goals',
      ...STREAM_ALERT_EVENTS.map(() => 'events'),
    ]);
  });

  it('copies with a new id and a name within the limit', () => {
    const alert = { ...blankAlert('goal', 'one'), name: 'x'.repeat(STREAM_ALERT_NAME_MAX) };
    const copy = duplicateAlert(alert, 'two');
    expect(copy.id).toBe('two');
    expect(copy.name.endsWith(' (copy)')).toBe(true);
    expect(Array.from(copy.name).length).toBeLessThanOrEqual(STREAM_ALERT_NAME_MAX);
    copy.design.text.title = 'changed';
    expect(alert.design.text.title).not.toBe('changed');
  });

  it('moves past the neighbour in the same list only', () => {
    const list = [
      blankAlert('goal', 'g1'),
      blankAlert('event', 'f1', 'follow'),
      blankAlert('goal', 'g2'),
      blankAlert('event', 'b1', 'bits'),
      blankAlert('event', 'f2', 'follow'),
    ];
    expect(alertGroup(list[1]!)).toBe('event:follow');
    expect(moveAlertInGroup(list, 'g2', -1).map((a) => a.id)).toEqual([
      'g2',
      'f1',
      'g1',
      'b1',
      'f2',
    ]);
    expect(moveAlertInGroup(list, 'f1', 1).map((a) => a.id)).toEqual([
      'g1',
      'f2',
      'g2',
      'b1',
      'f1',
    ]);
    expect(moveAlertInGroup(list, 'b1', 1).map((a) => a.id)).toEqual(list.map((a) => a.id));
    expect(moveAlertInGroup(list, 'nope', 1)).toEqual(list);
  });

  it('moves within the list and not past its ends', () => {
    expect(moveAlert(['a', 'b', 'c'], 0, 1)).toEqual(['b', 'a', 'c']);
    expect(moveAlert(['a', 'b', 'c'], 2, 1)).toEqual(['a', 'b', 'c']);
    expect(moveAlert(['a', 'b', 'c'], 0, -1)).toEqual(['a', 'b', 'c']);
  });
});

describe('summaries and variables', () => {
  it('describes triggers in plain words', () => {
    expect(triggerSummary(goal({ mode: 'every', target: 50 }))).toBe(
      'Every 50 followers · this stream',
    );
    expect(triggerSummary(goal({ metric: 'subs', target: 1000, scope: 'total' }))).toBe(
      'At 1,000 subs · all time',
    );
    expect(triggerSummary(goal({ target: Number.NaN }))).toBe('At ? followers · this stream');
    expect(triggerSummary({ type: 'twitch-goal', goalTypes: ['follow', 'new_bit'] })).toBe(
      'Twitch goals: followers, bits',
    );
    expect(triggerSummary({ type: 'twitch-goal', goalTypes: [...TWITCH_GOAL_TYPES] })).toBe(
      'Twitch goals: any goal',
    );
    expect(triggerSummary({ type: 'event', event: 'bits', min: 500 })).toBe('Bits ≥ 500');
    expect(triggerSummary({ type: 'event', event: 'raid', min: 50 })).toBe('Raid ≥ 50 viewers');
    expect(triggerSummary({ type: 'event', event: 'follow', min: 0 })).toBe('Any follow');
    expect(eventVariantLabel({ event: 'bits', min: 0 })).toBe('Any bits');
  });

  it('offers $(next) only for a goal that plays every time', () => {
    expect(varsForTrigger(goal({ mode: 'every' }))).toContain('next');
    expect(varsForTrigger(goal({ mode: 'once' }))).not.toContain('next');
  });

  it('renames a goal still called by its default when the metric changes, never a typed name', () => {
    const followers = goal({ metric: 'followers' });
    const subs = goal({ metric: 'subs' });
    expect(nameForTrigger(GOAL_DEFAULT_NAMES.followers, followers, subs)).toBe(
      GOAL_DEFAULT_NAMES.subs,
    );
    expect(nameForTrigger('Road to 100', followers, subs)).toBe('Road to 100');
    expect(nameForTrigger(GOAL_DEFAULT_NAMES.followers, followers, followers)).toBe(
      GOAL_DEFAULT_NAMES.followers,
    );
    expect(blankAlert('goal', 'g').name).toBe(GOAL_DEFAULT_NAMES.followers);
  });

  it('says a goal’s name shows on stream', () => {
    expect(alertNameHint(goal())).toMatch(/on stream/);
    expect(alertNameHint({ type: 'twitch-goal' })).toMatch(/on stream/);
    expect(alertNameHint({ type: 'event' })).toBe('Only you see it.');
  });

  it('gives a test of an emptied box a plain sentence, not the schema’s', () => {
    const alert = blankAlert('event', 'e1', 'follow');
    const emptied = {
      ...alert,
      design: {
        ...alert.design,
        sound: { ...alert.design.sound, volume: null as unknown as number },
      },
    };
    expect(alertDesignProblem(emptied)).toBe(
      '“Follow alert”: sound volume: use a whole number from 0 to 100.',
    );
    expect(alertDesignProblem(alert)).toBeNull();
    const party = section().raidParty;
    expect(raidPartyProblem(party)).toBeNull();
    expect(raidPartyProblem({ ...party, durationSeconds: null as unknown as number })).toMatch(
      /^Raid party: seconds: /,
    );
  });

  it('offers the variables of each trigger', () => {
    expect(varsForTrigger(goal())).toContain('target');
    expect(varsForTrigger({ type: 'event', event: 'bits', min: 0 })).toEqual([
      'name',
      'amount',
      'message',
    ]);
    expect(varsForTrigger({ type: 'event', event: 'raid', min: 0 })).toContain('viewers');
  });

  it('fills sample values that fit the trigger', () => {
    expect(sampleVars(goal({ mode: 'every', target: 50 }))).toMatchObject({
      count: 50,
      target: 50,
      next: 100,
      metric: 'followers',
    });
    expect(sampleVars(goal({ mode: 'once', target: 50 })).next).toBeUndefined();
    expect(sampleVars({ type: 'event', event: 'bits', min: 500 }).amount).toBe(500);
    expect(sampleVars({ type: 'event', event: 'raid', min: 0 }).viewers).toBe(42);
    for (const event of STREAM_ALERT_EVENTS) {
      const vars = sampleVars({ type: 'event', event, min: 0 });
      for (const name of Object.keys(vars)) {
        expect(varsForTrigger({ type: 'event', event, min: 0 })).toContain(name);
      }
    }
  });

  it('groups event alerts by event in list order', () => {
    const big = {
      ...blankAlert('event', 'big', 'bits'),
      trigger: { type: 'event' as const, event: 'bits' as const, min: 500 },
    };
    const groups = groupEventAlerts([
      blankAlert('event', 'f', 'follow'),
      blankAlert('event', 'b', 'bits'),
      big,
      blankAlert('goal', 'g'),
    ]);
    expect(groups.map((group) => group.event)).toEqual(['follow', 'bits']);
    expect(groups[1]?.alerts.map((alert) => alert.id)).toEqual(['b', 'big']);
  });

  it('works out where the goals are set', () => {
    expect(goalSourceOf([])).toBe('here');
    expect(goalSourceOf([blankAlert('twitch-goal', 't')])).toBe('twitch');
    expect(goalSourceOf([blankAlert('twitch-goal', 't'), blankAlert('goal', 'g')])).toBe('both');
  });

  it('shows goal progress and the already-past note', () => {
    expect(goalProgressLabel(goal({ target: 50 }), 23)).toBe('23 / 50');
    expect(goalProgressLabel(goal({ mode: 'every', target: 50 }), 120)).toBe('120 / 150');
    expect(goalProgressLabel(goal(), null)).toBeNull();
    expect(goalPastNote(goal({ target: 50 }), 60)).toMatch(/Already past/);
    expect(goalPastNote(goal({ target: 50 }), 10)).toBeNull();
    expect(goalPastNote(goal({ mode: 'every', target: 50 }), 60)).toBeNull();
  });
});

describe('position', () => {
  it('snaps to nine points inside the canvas', () => {
    expect(snapPosition('center', 40)).toEqual({ x: 50, y: 50 });
    expect(snapPosition('top-left', 40)).toEqual({ x: 23, y: 13 });
    expect(snapPosition('bottom-right', 40)).toEqual({ x: 77, y: 87 });
    expect(snapPosition('left', 100).x).toBe(50);
    expect(snapPointOf({ ...snapPosition('bottom', 30), width: 30 })).toBe('bottom');
    expect(snapPointOf({ x: 12, y: 34, width: 30 })).toBeNull();
  });

  it('turns pixel drags into clamped percentages', () => {
    expect(dragPosition({ x: 50, y: 50 }, 96, -54, { width: 960, height: 540 })).toEqual({
      x: 60,
      y: 40,
    });
    expect(dragPosition({ x: 95, y: 5 }, 500, -500, { width: 960, height: 540 })).toEqual({
      x: 100,
      y: 0,
    });
    expect(dragPosition({ x: 10, y: 10 }, 5, 5, { width: 0, height: 0 })).toEqual({ x: 10, y: 10 });
    expect(dragWidth(50, 70, 5)).toBe(40);
    expect(dragWidth(50, 50.5, 5)).toBe(5);
    expect(dragWidth(10, 90, 5)).toBe(100);
    expect(nudgePosition({ x: 50, y: 50 }, 'ArrowLeft', false)).toEqual({ x: 49, y: 50 });
    expect(nudgePosition({ x: 50, y: 98 }, 'ArrowDown', true)).toEqual({ x: 50, y: 100 });
    expect(nudgePosition({ x: 50, y: 50 }, 'Enter', false)).toBeNull();
  });
});

describe('raid party and lights', () => {
  it('adds songs and pictures that save once uploaded', () => {
    const party = twitchStreamAlertsSchema.parse({}).raidParty;
    const value = prepareStreamAlerts(
      section({
        raidParty: {
          ...party,
          enabled: true,
          music: { ...party.music, tracks: [blankTrack(`https://alerts.example${MEDIA}.mp3`)] },
          items: [
            blankPartyItem('p1', `${MEDIA}.gif`, 0),
            blankPartyItem('p2', `${MEDIA}.webm`, 1),
          ],
        },
      }),
    );
    expect(value.raidParty.music.tracks[0]?.url).toBe(`${MEDIA}.mp3`);
    expect(value.raidParty.items[0]?.x).not.toBe(value.raidParty.items[1]?.x);
    expect(streamAlertsProblem(value)).toBeNull();
    expect(saves(value)).toEqual([]);
    expect(partySummary(value.raidParty)).toBe('Any raid · 30 seconds · 1 song · 2 pictures');
  });

  it('refuses an empty song or picture with a readable problem', () => {
    const party = twitchStreamAlertsSchema.parse({}).raidParty;
    const empty = section({
      raidParty: { ...party, music: { ...party.music, tracks: [blankTrack('')] } },
    });
    expect(streamAlertsProblem(prepareStreamAlerts(empty))).toMatch(/upload every song/);
    const noSong = section({ raidParty: { ...party, endWithTrack: true } });
    expect(streamAlertsProblem(noSong)).toMatch(/needs a song/);
  });

  it('keeps strobe out of the effect chips', () => {
    expect(toggleLightEffect(['edgeGlow'], 'beams')).toEqual(['edgeGlow', 'beams']);
    expect(toggleLightEffect(['edgeGlow', 'beams'], 'beams')).toEqual(['edgeGlow']);
    expect(toggleLightEffect(['edgeGlow'], 'strobe')).toEqual(['edgeGlow']);
  });

  it('knows palette presets', () => {
    expect(paletteName('rainbow')).toBe('rainbow');
    expect(paletteName(presetPalette('neon'))).toBe('neon');
    expect(paletteName(['#000000', '#FFFFFF'])).toBe('custom');
    expect(presetPalette('rainbow')).toBe('rainbow');
  });

  it('refuses a strobe faster than 3 a second', () => {
    const party = twitchStreamAlertsSchema.parse({}).raidParty;
    const fast = section({
      raidParty: {
        ...party,
        lights: { ...party.lights, strobe: { ...party.lights.strobe, enabled: true, hz: 3.5 } },
      },
    });
    expect(streamAlertsProblem(fast)).toMatch(/strobe flashes a second/);
    expect(strobeRedNote('#FF0000')).toMatch(/paler/);
    expect(strobeRedNote('#FFFFFF')).toBeNull();
  });
});

describe('problems', () => {
  it('flags one alert at a time', () => {
    expect(alertProblem(blankAlert('goal', 'g1'))).toBeNull();
    expect(
      alertProblem({
        ...blankAlert('twitch-goal', 't1'),
        trigger: { type: 'twitch-goal', goalTypes: [] },
      }),
    ).toMatch(/at least one kind/);
    const event = blankAlert('event', 'e1', 'bits');
    expect(alertProblem({ ...event, trigger: { type: 'event', event: 'bits', min: -1 } })).toMatch(
      /smallest amount/,
    );
  });

  it('names the alert that needs a target', () => {
    const alert = {
      ...blankAlert('goal', 'g1'),
      name: 'Big Sub',
      trigger: goal({ target: Number.NaN }),
    };
    expect(streamAlertsProblem(section({ alerts: [alert] }))).toBe('“Big Sub” needs a target.');
  });

  it('refuses bits for all time and a since goal with no start', () => {
    const bits = {
      ...blankAlert('goal', 'g1'),
      name: 'Bits',
      trigger: goal({ metric: 'bits', scope: 'total' }),
    };
    expect(streamAlertsProblem(section({ alerts: [bits] }))).toMatch(/no all-time bits total/);
    const since = {
      ...blankAlert('goal', 'g2'),
      name: 'Subathon',
      trigger: goal({ scope: 'since', since: null }),
    };
    expect(streamAlertsProblem(section({ alerts: [since] }))).toMatch(/Start counting now/);
    const started = {
      ...since,
      trigger: goal({ scope: 'since', since: new Date(0).toISOString() }),
    };
    expect(streamAlertsProblem(section({ alerts: [started] }))).toBeNull();
  });

  it('drops a since date when the scope changes', () => {
    const alert = {
      ...blankAlert('goal', 'g1'),
      trigger: goal({ scope: 'stream', since: '2026-01-01T00:00:00.000Z' }),
    };
    const value = prepareStreamAlerts(section({ alerts: [alert] }));
    expect(value.alerts[0]?.trigger).toMatchObject({ since: null });
  });

  it('catches empty names, empty numbers, bad colours and outside links', () => {
    const base = blankAlert('event', 'e1', 'follow');
    const alerts = (change: Partial<typeof base>) => section({ alerts: [{ ...base, ...change }] });
    expect(streamAlertsProblem(alerts({ name: ' ' }))).toBe('Give every alert a name.');
    expect(
      streamAlertsProblem(
        alerts({ design: { ...base.design, text: { ...base.design.text, size: Number.NaN } } }),
      ),
    ).toBe('“Follow alert”: text size: use a whole number from 12 to 160.');
    expect(
      streamAlertsProblem(
        alerts({ design: { ...base.design, text: { ...base.design.text, color: 'red' } } }),
      ),
    ).toMatch(/text colour: use # and six digits/);
    const outside = prepareStreamAlerts(
      alerts({
        design: {
          ...base.design,
          media: { ...base.design.media, url: 'https://example.com/a.gif' },
        },
      }),
    );
    expect(streamAlertsProblem(outside)).toMatch(/upload the picture or video here/);
    expect(
      streamAlertsProblem(alerts({ design: { ...base.design, layout: 'image-only' } })),
    ).toMatch(/needs one/);
    expect(streamAlertsProblem(section({ general: { masterVolume: 120, gapMs: 600 } }))).toMatch(
      /Master volume/,
    );
    expect(
      streamAlertsProblem(
        section({
          alerts: Array.from({ length: STREAM_ALERTS_MAX + 1 }, (_, i) =>
            blankAlert('goal', `g${i}`),
          ),
        }),
      ),
    ).toMatch(/Up to/);
    expect(streamAlertsProblem(section({ alerts: [base, base] }))).toMatch(/listed twice/);
  });

  it('strips the host from pasted media links', () => {
    const base = blankAlert('event', 'e1', 'follow');
    const value = prepareStreamAlerts(
      section({
        alerts: [
          {
            ...base,
            design: {
              ...base.design,
              media: { ...base.design.media, url: ` https://dash.example${MEDIA}.png ` },
              sound: { ...base.design.sound, url: '' },
              text: { ...base.design.text, color: '#abcdef' },
            },
          },
        ],
      }),
    );
    expect(value.alerts[0]?.design.media.url).toBe(`${MEDIA}.png`);
    expect(value.alerts[0]?.design.sound.url).toBeNull();
    expect(value.alerts[0]?.design.text.color).toBe('#ABCDEF');
    expect(saves(value)).toEqual([]);
  });
});

describe('Twitch goal choices', () => {
  it('ticks both follower spellings together, in the schema order', () => {
    expect(toggleGoalTypes([], ['follow', 'follower'])).toEqual(['follow', 'follower']);
    expect(toggleGoalTypes(['new_bit', 'follow', 'follower'], ['follow', 'follower'])).toEqual([
      'new_bit',
    ]);
    expect(toggleGoalTypes(['new_bit'], ['subscription'])).toEqual(['subscription', 'new_bit']);
  });
});

describe('manual party and status', () => {
  it('checks the raider and viewers', () => {
    expect(manualPartyInput('', 42)).toEqual({ ok: true, raider: '', viewers: 42 });
    expect(manualPartyInput('@Lily_Pad', 0)).toEqual({ ok: true, raider: 'Lily_Pad', viewers: 0 });
    expect(manualPartyInput('not a name', 5).ok).toBe(false);
    expect(manualPartyInput('frog', Number.NaN).ok).toBe(false);
  });

  it('reads the status answer defensively', () => {
    expect(readStreamAlertsStatus(null)).toEqual(EMPTY_STATUS);
    expect(readStreamAlertsStatus({ ok: false, error: 'x' })).toEqual(EMPTY_STATUS);
    expect(
      readStreamAlertsStatus({
        overlayOpen: true,
        partyRunning: false,
        goals: { g1: { count: 7 } },
      }),
    ).toEqual({ overlayOpen: true, partyRunning: false, counts: { g1: 7 } });
    expect(
      readStreamAlertsStatus({
        ok: true,
        status: { overlay: '1', partyOn: 1, progress: [{ alertId: 'g2', count: 3 }, { id: 'x' }] },
      }),
    ).toEqual({ overlayOpen: true, partyRunning: true, counts: { g2: 3 } });
  });
});
