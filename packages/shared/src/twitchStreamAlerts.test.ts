import { describe, expect, it } from 'vitest';
import {
  STREAM_ALERT_MAX_AGE_MS,
  STREAM_ALERT_PARTY_MAX_AGE_MS,
  STREAM_GOAL_MILESTONES_MAX,
  STROBE_MAX_HZ,
  STROBE_MIN_GAP_MS,
  crossedMilestones,
  isSaturatedRed,
  lightPaletteColors,
  nextMilestone,
  pickEventAlert,
  pushStreamAlertEvent,
  raidPartyRunningSeconds,
  renderStreamAlertTemplate,
  safeStrobe,
  streamAlertAvatar,
  streamAlertPriority,
  streamAlertSoundPath,
  streamAlertSubPoints,
  streamAlertTemplateText,
  streamAlertTierLabel,
  streamAlertVar,
  streamAlertVars,
  streamAlertVisualPath,
  streamAlertsAfter,
  streamAlertsEventsKey,
  streamAlertsSettingsVersion,
  streamGoalCounterKey,
  streamGoalWindow,
  streamGoalWindowTtl,
  twitchGoalMetric,
  twitchGoalTypesForMetric,
} from './twitchStreamAlerts';

const ID = 'cmhx2k9z80000abcdefghijkl';

describe('crossedMilestones', () => {
  it('fires a "once" goal only when the count reaches the target', () => {
    expect(crossedMilestones(49, 50, 50, 'once')).toEqual([50]);
    expect(crossedMilestones(40, 60, 50, 'once')).toEqual([50]);
    expect(crossedMilestones(50, 51, 50, 'once')).toEqual([]);
    expect(crossedMilestones(10, 49, 50, 'once')).toEqual([]);
  });

  it('fires an "every" goal at each multiple, exactly on target too', () => {
    expect(crossedMilestones(49, 50, 50, 'every')).toEqual([50]);
    expect(crossedMilestones(50, 99, 50, 'every')).toEqual([]);
    expect(crossedMilestones(99, 100, 50, 'every')).toEqual([100]);
    expect(crossedMilestones(5, 35, 10, 'every')).toEqual([10, 20, 30]);
  });

  it('returns nothing when the count drops or stays, or the target is unusable', () => {
    expect(crossedMilestones(100, 99, 50, 'every')).toEqual([]);
    expect(crossedMilestones(100, 100, 50, 'once')).toEqual([]);
    expect(crossedMilestones(0, 10, 0, 'every')).toEqual([]);
    expect(crossedMilestones(0, Number.NaN, 5, 'every')).toEqual([]);
  });

  it('keeps a huge gift bomb cheap: only the highest milestones, highest last', () => {
    const crossed = crossedMilestones(0, 100_000, 1, 'every');
    expect(crossed).toHaveLength(STREAM_GOAL_MILESTONES_MAX);
    expect(crossed[crossed.length - 1]).toBe(100_000);
    expect(crossed[0]).toBe(100_000 - STREAM_GOAL_MILESTONES_MAX + 1);
  });

  it('knows the next milestone', () => {
    expect(nextMilestone(23, 50, 'every')).toBe(50);
    expect(nextMilestone(50, 50, 'every')).toBe(100);
    expect(nextMilestone(50, 50, 'once')).toBeNull();
    expect(nextMilestone(10, 50, 'once')).toBe(50);
  });
});

describe('pickEventAlert', () => {
  const alert = (id: string, event: string, min: number, enabled = true) => ({
    id,
    enabled,
    trigger: { type: 'event', event, min },
  });
  const alerts = [
    alert('any', 'bits', 0),
    alert('big', 'bits', 500),
    alert('big-too', 'bits', 500),
    alert('huge-off', 'bits', 1000, false),
    alert('raid', 'raid', 10),
    { id: 'goal', enabled: true, trigger: { type: 'goal' } },
  ];

  it('picks the highest minimum the amount reaches, ties to the earlier one', () => {
    expect(pickEventAlert(alerts, 'bits', 100)?.id).toBe('any');
    expect(pickEventAlert(alerts, 'bits', 500)?.id).toBe('big');
    expect(pickEventAlert(alerts, 'bits', 5000)?.id).toBe('big');
  });

  it('skips switched-off alerts, other events and amounts under every minimum', () => {
    expect(pickEventAlert(alerts, 'raid', 3)).toBeNull();
    expect(pickEventAlert(alerts, 'raid', 10)?.id).toBe('raid');
    expect(pickEventAlert(alerts, 'follow', 1)).toBeNull();
  });
});

describe('renderStreamAlertTemplate', () => {
  it('fills variables in one pass and marks them for the highlight colour', () => {
    expect(
      renderStreamAlertTemplate('$(name) cheered $(amount) bits!', {
        name: 'Froggo',
        amount: 1500,
      }),
    ).toEqual([
      { text: 'Froggo', highlight: true },
      { text: ' cheered ', highlight: false },
      { text: '1,500', highlight: true },
      { text: ' bits!', highlight: false },
    ]);
  });

  it('never expands $(...) inside a viewer’s text', () => {
    const text = streamAlertTemplateText('$(name): $(message)', {
      name: '$(amount)',
      message: 'hi $(name) $(viewers)',
      amount: 5,
    });
    expect(text).toBe('$(amount): hi $(name) $(viewers)');
  });

  it('leaves unknown or empty variables as written', () => {
    expect(streamAlertTemplateText('$(nope) $(name) $(Name)', {})).toBe('$(nope) $(name) $(Name)');
    expect(streamAlertTemplateText('Hi $(NAME)', { name: 'Al' })).toBe('Hi Al');
    expect(renderStreamAlertTemplate('', {})).toEqual([]);
  });

  it('shows a missing message or streak as nothing', () => {
    expect(streamAlertTemplateText('$(name) cheered! $(message)', { name: 'Al' })).toBe(
      'Al cheered! ',
    );
    expect(streamAlertTemplateText('Streak $(streak)', { streak: '' })).toBe('Streak ');
    expect(streamAlertTemplateText('$(recipient)', {})).toBe('$(recipient)');
    // A goal that plays once has no next milestone.
    expect(streamAlertTemplateText('Next stop: $(next)!', {})).toBe('Next stop: !');
  });
});

describe('streamAlertVar', () => {
  it('cleans text and cuts it to the variable’s limit', () => {
    expect(streamAlertVar('name', 'Fr​og‮go')).toBe('Fr og go');
    expect(Array.from(String(streamAlertVar('name', 'x'.repeat(40))))).toHaveLength(25);
    expect(Array.from(String(streamAlertVar('message', 'y'.repeat(300))))).toHaveLength(200);
    expect(streamAlertVar('name', '   ')).toBeNull();
    expect(streamAlertVar('amount', 12.9)).toBe(12);
    expect(streamAlertVar('amount', Number.POSITIVE_INFINITY)).toBeNull();
  });

  it('keeps only known variables', () => {
    expect(streamAlertVars({ name: 'A', evil: 'x', viewers: 3, months: null })).toEqual({
      name: 'A',
      viewers: 3,
    });
    expect(streamAlertVars('nope')).toEqual({});
  });
});

describe('media paths', () => {
  it('takes uploads with or without the host and gives back the path', () => {
    expect(streamAlertVisualPath(`https://dash.example.com/media/${ID}.png`)).toBe(
      `/media/${ID}.png`,
    );
    expect(streamAlertVisualPath(` /media/${ID}.webm `)).toBe(`/media/${ID}.webm`);
    expect(streamAlertSoundPath(`http://localhost:3000/media/${ID}.mp3`)).toBe(`/media/${ID}.mp3`);
  });

  it('refuses SVG, outside links and a video used as a sound', () => {
    expect(streamAlertVisualPath(`/media/${ID}.svg`)).toBeNull();
    expect(streamAlertVisualPath('https://example.com/cat.gif')).toBeNull();
    expect(streamAlertVisualPath(`/media/${ID}.mp3`)).toBeNull();
    expect(streamAlertSoundPath(`/media/${ID}.webm`)).toBeNull();
    expect(streamAlertSoundPath('javascript:alert(1)')).toBeNull();
    expect(streamAlertSoundPath('')).toBeNull();
  });

  it('keeps avatars from Twitch’s image host only', () => {
    const ok = 'https://static-cdn.jtvnw.net/jtv_user_pictures/abc-profile_image-300x300.png';
    expect(streamAlertAvatar(ok)).toBe(ok);
    expect(streamAlertAvatar('https://evil.example/x.png')).toBeNull();
    expect(streamAlertAvatar('https://static-cdn.jtvnw.net.evil.example/x.png')).toBeNull();
    expect(streamAlertAvatar(42)).toBeNull();
  });
});

describe('safeStrobe', () => {
  it('caps the rate at 3 Hz with at least 334 ms between flashes', () => {
    const fast = safeStrobe({ enabled: true, hz: 10, color: '#FFFFFF', intensity: 50 });
    expect(fast.hz).toBe(STROBE_MAX_HZ);
    expect(fast.periodMs).toBeGreaterThanOrEqual(STROBE_MIN_GAP_MS);
    for (const hz of [0, 0.5, 1, 2.9, 3, 3.01, 1000, Number.NaN, -5]) {
      expect(safeStrobe({ enabled: true, hz }).periodMs).toBeGreaterThanOrEqual(STROBE_MIN_GAP_MS);
    }
  });

  it('keeps full-screen strobe at 60 % or less and tones down saturated red', () => {
    const full = safeStrobe({ enabled: true, hz: 2, color: '#FF0000', intensity: 100 }, 'full');
    expect(full.intensity).toBeLessThanOrEqual(60);
    expect(full.redToned).toBe(true);
    expect(isSaturatedRed(full.color)).toBe(false);
    expect(safeStrobe({ color: '#FFFFFF' }).redToned).toBe(false);
    expect(safeStrobe(null).enabled).toBe(false);
  });
});

describe('Twitch goals', () => {
  it('treats EventSub’s "follow" and Helix’s "follower" as the same metric', () => {
    expect(twitchGoalMetric('follow')).toBe(twitchGoalMetric('follower'));
    expect(twitchGoalMetric('follow')).toBe('followers');
    expect(twitchGoalMetric('new_subscription_count')).toBe('subs');
    expect(twitchGoalMetric('new_cheerer')).toBe('bits');
    expect(twitchGoalMetric('something_new')).toBeNull();
    expect(twitchGoalTypesForMetric('followers')).toEqual(['follow', 'follower']);
  });
});

describe('subs', () => {
  it('labels tiers and counts points the way Twitch does', () => {
    expect(streamAlertTierLabel('1000')).toBe('Tier 1');
    expect(streamAlertTierLabel('3000')).toBe('Tier 3');
    expect(streamAlertTierLabel('1000', true)).toBe('Prime');
    expect(streamAlertSubPoints('2000')).toBe(2);
    expect(streamAlertSubPoints('3000')).toBe(6);
    expect(streamAlertSubPoints('3000', true)).toBe(1);
  });
});

describe('goal windows', () => {
  it('counts stream goals only while live, and since goals from their date', () => {
    expect(streamGoalWindow({ scope: 'stream' }, '123')).toBe('stream:123');
    expect(streamGoalWindow({ scope: 'stream' }, null)).toBeNull();
    expect(streamGoalWindow({ scope: 'total' }, null)).toBe('total');
    expect(streamGoalWindow({ scope: 'since', since: '2026-12-01T00:00:00.000Z' }, null)).toBe(
      `since:${Date.parse('2026-12-01T00:00:00.000Z')}`,
    );
    expect(streamGoalWindow({ scope: 'since', since: null }, '1')).toBeNull();
    expect(streamGoalWindowTtl('stream:1')).toBe(3 * 86_400);
    expect(streamGoalWindowTtl('total')).toBe(400 * 86_400);
  });
});

describe('priority', () => {
  it('puts goals over subs and follows last', () => {
    expect(streamAlertPriority('goal')).toBe(2);
    expect(streamAlertPriority('twitch-goal')).toBe(2);
    expect(streamAlertPriority('event', 'bits')).toBe(1);
    expect(streamAlertPriority('event', 'follow')).toBe(0);
  });
});

describe('palette', () => {
  it('falls back to the rainbow when a palette is unusable', () => {
    expect(lightPaletteColors('rainbow').length).toBeGreaterThan(2);
    expect(lightPaletteColors(['#ff0000', '#00ff00'])).toEqual(['#FF0000', '#00FF00']);
    expect(lightPaletteColors(['#ff0000'])).toEqual(lightPaletteColors('rainbow'));
    expect(lightPaletteColors(null)).toEqual(lightPaletteColors('rainbow'));
  });
});

describe('the Redis feed', () => {
  const now = 1_000_000;
  const line = (value: object) => JSON.stringify(value);

  it('pushes with the shared Lua and its own keys', async () => {
    const calls: unknown[][] = [];
    const redis = {
      eval: async (...args: unknown[]) => {
        calls.push(args);
        return 7;
      },
    };
    const seq = await pushStreamAlertEvent(
      redis,
      'g1',
      { type: 'control', id: 'c1', action: 'skip' },
      now,
    );
    expect(seq).toBe(7);
    expect(calls[0]?.[2]).toBe(streamAlertsEventsKey('g1'));
    expect(JSON.parse(String(calls[0]?.[4]))).toEqual({
      at: now,
      type: 'control',
      id: 'c1',
      action: 'skip',
    });
  });

  it('returns fresh events after the last seen one, oldest first', () => {
    const alert = (seq: number, at: number) =>
      line({
        seq,
        at,
        type: 'alert',
        id: `a${seq}`,
        source: 'live',
        alertId: 'goal-1',
        trigger: 'goal',
        priority: 2,
        vars: { count: 50, target: 50, junk: 'x' },
      });
    const raw = [
      alert(3, now),
      alert(1, now),
      alert(2, now - STREAM_ALERT_MAX_AGE_MS - 1),
      line({
        seq: 4,
        at: now - STREAM_ALERT_PARTY_MAX_AGE_MS - 1,
        type: 'party',
        id: 'p',
        source: 'live',
        raider: { name: 'R', login: 'r', avatar: null },
        viewers: 5,
      }),
      line({
        seq: 5,
        at: now,
        type: 'party',
        id: 'p2',
        source: 'live',
        raider: { name: 'R', login: 'R!', avatar: 'https://evil/x.png' },
        viewers: 5,
      }),
      'not json',
      line({
        seq: 6,
        at: now,
        type: 'alert',
        id: 'bad',
        source: 'live',
        alertId: 'bad id!',
        trigger: 'goal',
      }),
    ];
    const events = streamAlertsAfter(raw, 1, now);
    expect(events.map((event) => event.seq)).toEqual([3, 5]);
    const first = events[0];
    expect(first?.type === 'alert' && first.vars).toEqual({ count: 50, target: 50 });
    const party = events[1];
    expect(party?.type === 'party' && party.raider).toEqual({ name: 'R', login: '', avatar: null });
  });

  it('drops a design or party unless the reader can check it', () => {
    const raw = [
      line({
        seq: 1,
        at: now,
        type: 'alert',
        id: 'a',
        source: 'test',
        alertId: 'x',
        trigger: 'event',
        event: 'follow',
        priority: 0,
        vars: {},
        design: { layout: 'text-only' },
      }),
    ];
    const [event] = streamAlertsAfter(raw, 0, now);
    expect(event && 'design' in event).toBe(false);
  });
});

describe('streamAlertsSettingsVersion', () => {
  it('is the same for equal settings whatever the key order, and changes with them', () => {
    const a = streamAlertsSettingsVersion({ x: 1, y: [1, { b: 2, a: 1 }] });
    const b = streamAlertsSettingsVersion({ y: [1, { a: 1, b: 2 }], x: 1 });
    expect(a).toBe(b);
    expect(streamAlertsSettingsVersion({ x: 2, y: [1, { a: 1, b: 2 }] })).not.toBe(a);
    expect(a).toMatch(/^[0-9a-z]+$/);
  });
});

describe('streamGoalCounterKey', () => {
  const plain = { countResubs: true, giftsCount: true, subUnit: 'count' } as const;
  it('shares one counter per metric and window, with a variant for other sub options', () => {
    expect(streamGoalCounterKey('g', { metric: 'followers', ...plain }, 'stream:s1')).toBe(
      'twitchalerts:n:g:followers:stream:s1',
    );
    expect(streamGoalCounterKey('g', { metric: 'subs', ...plain }, 'stream:s1')).toBe(
      'twitchalerts:n:g:subs:stream:s1',
    );
    expect(
      streamGoalCounterKey('g', { metric: 'subs', ...plain, countResubs: false }, 'since:5'),
    ).toBe('twitchalerts:n:g:subs:since:5~r0g1c');
    // Bits and followers have no sub options, whatever the stored values.
    expect(
      streamGoalCounterKey('g', { metric: 'bits', ...plain, subUnit: 'points' }, 'stream:s1'),
    ).toBe('twitchalerts:n:g:bits:stream:s1');
  });

  it('reads the cached Helix total for total, sub points apart', () => {
    expect(streamGoalCounterKey('g', { metric: 'subs', ...plain }, 'total')).toBe(
      'twitchalerts:total:g:subs',
    );
    expect(
      streamGoalCounterKey('g', { metric: 'subs', ...plain, subUnit: 'points' }, 'total'),
    ).toBe('twitchalerts:total:g:subs:points');
  });
});

describe('raidPartyRunningSeconds', () => {
  it('covers the party, its fades and a little grace', () => {
    const music = { fadeInMs: 1500, fadeOutMs: 2000 };
    expect(raidPartyRunningSeconds({ endWithTrack: false, durationSeconds: 30, music })).toBe(44);
    expect(raidPartyRunningSeconds({ endWithTrack: true, durationSeconds: 30, music })).toBe(314);
  });
});
