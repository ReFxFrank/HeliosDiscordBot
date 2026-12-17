import { describe, expect, it } from 'vitest';
import {
  STREAM_ALERT_MAX_AGE_MS,
  STREAM_ALERT_PARTY_MAX_AGE_MS,
  streamAlertsOverlayState,
  twitchStreamAlertsSchema,
  type StreamAlertEvent,
  type StreamAlertsOverlaySettings,
  type TwitchStreamAlertsInput,
} from '@refx/shared';
import {
  EMPTY_STREAM_ALERTS_LANES,
  INITIAL_STREAM_ALERTS_POLL,
  enqueueStreamAlert,
  finishRaidParty,
  finishStreamAlert,
  nextStreamAlertsPlay,
  nextStreamAlertsPoll,
  parseStreamAlertsPoll,
  raidPartyDucked,
  receiveStreamAlertEvents,
  refreshStreamAlertsLanes,
  rememberStreamAlert,
  resolveStreamAlertEvent,
  streamAlertsReply,
  type PlayableStreamAlert,
  type StreamAlertsLanes,
} from './stream-alerts';

const NOW = 1_800_000_000_000;

function section(input: TwitchStreamAlertsInput = {}) {
  return twitchStreamAlertsSchema.parse({
    alerts: [
      { id: 'goal', name: 'Followers', trigger: { type: 'goal', target: 50 } },
      { id: 'follow', name: 'Follow', trigger: { type: 'event', event: 'follow' } },
      { id: 'bits', name: 'Bits', trigger: { type: 'event', event: 'bits', min: 100 } },
      { id: 'off', name: 'Off', enabled: false, trigger: { type: 'event', event: 'sub' } },
    ],
    raidParty: { enabled: true },
    ...input,
  });
}

function settingsOf(input: TwitchStreamAlertsInput = {}, moduleEnabled = true) {
  return streamAlertsOverlayState(section(input), moduleEnabled).settings;
}

const alertLine = (seq: number, alertId: string, extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    type: 'alert',
    seq,
    at: NOW - 1_000,
    id: `a${seq}`,
    source: 'live',
    alertId,
    trigger: alertId === 'goal' ? 'goal' : 'event',
    priority: alertId === 'goal' ? 2 : 1,
    vars: { name: 'FrogFan' },
    ...extra,
  });
const partyLine = (seq: number, extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    type: 'party',
    seq,
    at: NOW - 1_000,
    id: `p${seq}`,
    source: 'live',
    raider: { name: 'Raider', login: 'raider', avatar: null },
    viewers: 12,
    ...extra,
  });
const controlLine = (seq: number, action: string) =>
  JSON.stringify({ type: 'control', seq, at: NOW - 1_000, id: `c${seq}`, action });

describe('the overlay poll', () => {
  it('reads {after, version}', () => {
    expect(parseStreamAlertsPoll({ after: 12, version: 'abc123' })).toEqual({
      after: 12,
      version: 'abc123',
    });
    expect(parseStreamAlertsPoll({})).toEqual({ after: null, version: null });
    expect(parseStreamAlertsPoll({ after: null, version: null })).toEqual({
      after: null,
      version: null,
    });
    // A version that isn't one just means "send the settings".
    expect(parseStreamAlertsPoll({ after: 1, version: 'NOT A VERSION!' })).toEqual({
      after: 1,
      version: null,
    });
    expect(parseStreamAlertsPoll({ after: 1, version: 'x'.repeat(40) })?.version).toBeNull();
    expect(parseStreamAlertsPoll({ after: -1 })).toBeNull();
    expect(parseStreamAlertsPoll({ after: 1.5 })).toBeNull();
    expect(parseStreamAlertsPoll({ after: '3' })).toBeNull();
    expect(parseStreamAlertsPoll(null)).toBeNull();
    expect(parseStreamAlertsPoll([1])).toBeNull();
  });

  it('follows the reply’s number and keeps settings until new ones come', () => {
    const settings = settingsOf();
    const first = nextStreamAlertsPoll(INITIAL_STREAM_ALERTS_POLL, {
      seq: 5,
      alerts: [],
      version: 'v1',
      settings,
    });
    expect(first).toEqual({ after: 5, version: 'v1', settings });
    const second = nextStreamAlertsPoll(first, { seq: 7, alerts: [], version: 'v1' });
    expect(second).toEqual({ after: 7, version: 'v1', settings });
    // The list started again (Redis emptied): follow it down.
    expect(nextStreamAlertsPoll(second, { seq: 0, alerts: [], version: 'v1' }).after).toBe(0);
    // Junk keeps what it had.
    expect(nextStreamAlertsPoll(second, null)).toBe(second);
    expect(nextStreamAlertsPoll(second, { seq: 'x' }).after).toBe(7);
    // No settings yet: ask for them again.
    expect(nextStreamAlertsPoll(INITIAL_STREAM_ALERTS_POLL, { seq: 3, version: 'v1' })).toEqual({
      after: 3,
      version: null,
      settings: null,
    });
  });
});

describe('the overlay reply', () => {
  const lines = [
    alertLine(1, 'goal'),
    alertLine(2, 'follow'),
    partyLine(3),
    alertLine(4, 'goal', { source: 'test', design: {} }),
    partyLine(5, { source: 'manual' }),
    controlLine(6, 'skip'),
  ];

  it('gives the events after `after`, the newest number and the settings when out of date', () => {
    const reply = streamAlertsReply({
      poll: { after: 1, version: null },
      rawSeq: '6',
      lines,
      section: section(),
      moduleEnabled: true,
      now: NOW,
    });
    expect(reply.seq).toBe(6);
    expect(reply.alerts.map((event) => event.seq)).toEqual([2, 3, 4, 5, 6]);
    expect(reply.settings?.enabled).toBe(true);
    expect(reply.settings?.alerts.map((alert) => alert.id)).toEqual(['goal', 'follow', 'bits']);
    expect(reply.version).toBe(streamAlertsOverlayState(section(), true).version);
  });

  it('sends settings only when the version changed', () => {
    const { version } = streamAlertsOverlayState(section(), true);
    const same = streamAlertsReply({
      poll: { after: 6, version },
      rawSeq: 6,
      lines,
      section: section(),
      moduleEnabled: true,
      now: NOW,
    });
    expect(same.settings).toBeUndefined();
    expect(same.version).toBe(version);
    // Switching the module off changes the version, so the overlay hears about it.
    const off = streamAlertsReply({
      poll: { after: 6, version },
      rawSeq: 6,
      lines,
      section: section(),
      moduleEnabled: false,
      now: NOW,
    });
    expect(off.version).not.toBe(version);
    expect(off.settings?.enabled).toBe(false);
  });

  it('gives no events when just opened, only the number', () => {
    const reply = streamAlertsReply({
      poll: { after: null, version: null },
      rawSeq: '6',
      lines,
      section: section(),
      moduleEnabled: true,
      now: NOW,
    });
    expect(reply.alerts).toEqual([]);
    expect(reply.seq).toBe(6);
  });

  it('lets only tests, manual parties and controls through when switched off', () => {
    for (const [input, moduleEnabled] of [
      [{ enabled: false }, true],
      [{}, false],
    ] as const) {
      const reply = streamAlertsReply({
        poll: { after: 0, version: null },
        rawSeq: 6,
        lines,
        section: section(input),
        moduleEnabled,
        now: NOW,
      });
      expect(reply.alerts.map((event) => event.seq)).toEqual([4, 5, 6]);
    }
  });

  it('drops live parties while the Raid Party is off, and alerts that were deleted or switched off', () => {
    const reply = streamAlertsReply({
      poll: { after: 0, version: null },
      rawSeq: 9,
      lines: [...lines, alertLine(7, 'off'), alertLine(8, 'gone')],
      section: section({ raidParty: { enabled: false } }),
      moduleEnabled: true,
      now: NOW,
    });
    expect(reply.alerts.map((event) => event.seq)).toEqual([1, 2, 4, 5, 6]);
  });

  it('skips stale events and keeps a test’s own design', () => {
    const reply = streamAlertsReply({
      poll: { after: 0, version: null },
      rawSeq: 3,
      lines: [
        alertLine(1, 'goal', { at: NOW - STREAM_ALERT_MAX_AGE_MS - 1 }),
        partyLine(2, { at: NOW - STREAM_ALERT_PARTY_MAX_AGE_MS - 1 }),
        alertLine(3, 'goal', { source: 'test', design: { text: { title: 'Hi $(name)' } } }),
        'not json',
      ],
      section: section(),
      moduleEnabled: true,
      now: NOW,
    });
    expect(reply.alerts).toHaveLength(1);
    const [only] = reply.alerts;
    expect(only?.type === 'alert' && only.design?.text.title).toBe('Hi $(name)');
  });

  it('never goes backwards when Redis lost the number', () => {
    const reply = streamAlertsReply({
      poll: { after: 0, version: null },
      rawSeq: null,
      lines: [alertLine(4, 'goal')],
      section: section(),
      moduleEnabled: true,
      now: NOW,
    });
    expect(reply.seq).toBe(4);
  });
});

// ── The player ──────────────────────────────────────────────────────────────

function ev(line: string): StreamAlertEvent {
  return JSON.parse(line) as StreamAlertEvent;
}

function playable(
  seq: number,
  priority: 0 | 1 | 2,
  settings: StreamAlertsOverlaySettings,
): PlayableStreamAlert {
  const alertId = priority === 2 ? 'goal' : priority === 0 ? 'follow' : 'bits';
  const item = resolveStreamAlertEvent(ev(alertLine(seq, alertId, { priority })), settings);
  if (!item || item.kind !== 'alert') throw new Error('not playable');
  return item;
}

describe('resolving an event', () => {
  const settings = settingsOf();

  it('takes the saved design, or a test’s own', () => {
    const live = resolveStreamAlertEvent(ev(alertLine(1, 'goal')), settings);
    expect(live?.kind === 'alert' && live.design).toEqual(
      settings.alerts.find((alert) => alert.id === 'goal')?.design,
    );
    expect(live?.kind === 'alert' && live.inline).toBe(false);
    const testEvent = {
      ...ev(alertLine(2, 'unsaved', { source: 'test' })),
      design: settings.alerts[0]?.design,
    } as StreamAlertEvent;
    const test = resolveStreamAlertEvent(testEvent, settings);
    expect(test?.kind === 'alert' && test.inline).toBe(true);
  });

  it('skips a live alert that’s gone, and a party while the Raid Party is off', () => {
    expect(resolveStreamAlertEvent(ev(alertLine(1, 'gone')), settings)).toBeNull();
    expect(resolveStreamAlertEvent(ev(alertLine(1, 'off')), settings)).toBeNull();
    const noParty = settingsOf({ raidParty: { enabled: false } });
    expect(resolveStreamAlertEvent(ev(partyLine(2)), noParty)).toBeNull();
    // A manual party plays the saved one even then.
    const manual = resolveStreamAlertEvent(ev(partyLine(3, { source: 'manual' })), noParty);
    expect(manual?.kind === 'party' && manual.party).toEqual(noParty.raidParty);
    expect(resolveStreamAlertEvent(ev(controlLine(4, 'skip')), settings)).toBeNull();
  });
});

describe('the alert queue', () => {
  const settings = settingsOf();

  it('plays by priority, then in arrival order', () => {
    let queue: PlayableStreamAlert[] = [];
    queue = enqueueStreamAlert(queue, playable(1, 0, settings));
    queue = enqueueStreamAlert(queue, playable(2, 1, settings));
    queue = enqueueStreamAlert(queue, playable(3, 2, settings));
    queue = enqueueStreamAlert(queue, playable(4, 1, settings));
    queue = enqueueStreamAlert(queue, playable(5, 2, settings));
    expect(queue.map((alert) => alert.seq)).toEqual([3, 5, 2, 4, 1]);
    // The same id twice is kept once.
    expect(enqueueStreamAlert(queue, playable(3, 2, settings))).toHaveLength(5);
  });

  it('drops the oldest of the least important on overflow', () => {
    let queue: PlayableStreamAlert[] = [];
    queue = enqueueStreamAlert(queue, playable(1, 2, settings), 3);
    queue = enqueueStreamAlert(queue, playable(2, 0, settings), 3);
    queue = enqueueStreamAlert(queue, playable(3, 0, settings), 3);
    queue = enqueueStreamAlert(queue, playable(4, 1, settings), 3);
    expect(queue.map((alert) => alert.seq)).toEqual([1, 4, 3]);
    queue = enqueueStreamAlert(queue, playable(5, 2, settings), 3);
    expect(queue.map((alert) => alert.seq)).toEqual([1, 5, 4]);
    // A newer follow can't push out anything more important.
    queue = enqueueStreamAlert(queue, playable(6, 0, settings), 3);
    expect(queue.map((alert) => alert.seq)).toEqual([1, 5, 4]);
  });

  it('remembers at most the newest ids', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 5; i += 1) rememberStreamAlert(seen, `id${i}`, 3);
    expect([...seen]).toEqual(['id2', 'id3', 'id4']);
  });
});

describe('the lanes', () => {
  const settings = settingsOf();
  const receive = (lanes: StreamAlertsLanes, lines: string[], seen = new Set<string>()) =>
    receiveStreamAlertEvents(lanes, lines.map(ev), settings, seen);

  it('plays one alert at a time, each only once', () => {
    const seen = new Set<string>();
    const first = receive(
      EMPTY_STREAM_ALERTS_LANES,
      [alertLine(1, 'follow'), alertLine(2, 'goal')],
      seen,
    );
    const step = nextStreamAlertsPlay(first.lanes);
    expect(step.alert?.seq).toBe(2);
    expect(nextStreamAlertsPlay(step.lanes).alert).toBeNull();
    // Polled again: nothing new.
    const again = receive(step.lanes, [alertLine(1, 'follow'), alertLine(2, 'goal')], seen);
    expect(again.lanes.queue.map((alert) => alert.seq)).toEqual([1]);
    const done = nextStreamAlertsPlay(finishStreamAlert(again.lanes, 'a2'));
    expect(done.alert?.seq).toBe(1);
  });

  it('holds alerts during a party that waits, and shows them on one that doesn’t', () => {
    const waiting = receive(EMPTY_STREAM_ALERTS_LANES, [partyLine(1), alertLine(2, 'goal')]);
    const step = nextStreamAlertsPlay(waiting.lanes);
    expect(step.party?.seq).toBe(1);
    expect(step.alert).toBeNull();
    expect(raidPartyDucked(step.lanes)).toBe(false);
    const after = nextStreamAlertsPlay(finishRaidParty(step.lanes, 'p1'));
    expect(after.alert?.seq).toBe(2);

    const showSettings = settingsOf({ raidParty: { enabled: true, alertsDuringParty: 'show' } });
    const shown = receiveStreamAlertEvents(
      EMPTY_STREAM_ALERTS_LANES,
      [partyLine(1), alertLine(2, 'goal')].map(ev),
      showSettings,
      new Set(),
    );
    const both = nextStreamAlertsPlay(shown.lanes);
    expect(both.party?.seq).toBe(1);
    expect(both.alert?.seq).toBe(2);
    expect(raidPartyDucked(both.lanes)).toBe(true);
  });

  it('lets one live party wait, and a test party replace the running one', () => {
    const running = nextStreamAlertsPlay(receive(EMPTY_STREAM_ALERTS_LANES, [partyLine(1)]).lanes);
    const more = receive(running.lanes, [partyLine(2), partyLine(3)]);
    expect(more.lanes.party?.seq).toBe(1);
    expect(more.lanes.partyNext?.seq).toBe(2);
    expect(more.signals.replaceParty).toBe(false);

    const test = receive(more.lanes, [partyLine(4, { source: 'test' })]);
    expect(test.signals.replaceParty).toBe(true);
    expect(test.lanes.party).toBeNull();
    expect(nextStreamAlertsPlay(test.lanes).party?.seq).toBe(4);
  });

  it('skips, clears and stops', () => {
    const playing = nextStreamAlertsPlay(
      receive(EMPTY_STREAM_ALERTS_LANES, [
        partyLine(1, { source: 'manual' }),
        alertLine(2, 'goal'),
        alertLine(3, 'follow'),
      ]).lanes,
    ).lanes;
    expect(playing.party?.seq).toBe(1);
    const withNext = receive(playing, [partyLine(4)]).lanes;
    expect(withNext.partyNext?.seq).toBe(4);

    const skip = receive(withNext, [controlLine(5, 'skip')]);
    // Nothing on screen in the alert lane (held by the party): no skip.
    expect(skip.signals.skipAlert).toBe(false);
    const clear = receive(withNext, [controlLine(6, 'clear')]);
    expect(clear.lanes.queue).toEqual([]);
    const stop = receive(withNext, [controlLine(7, 'stop-party')]);
    expect(stop.signals.stopParty).toBe(true);
    expect(stop.lanes.partyNext).toBeNull();

    const alertUp = nextStreamAlertsPlay(
      receive(EMPTY_STREAM_ALERTS_LANES, [alertLine(8, 'goal')]).lanes,
    );
    expect(receive(alertUp.lanes, [controlLine(9, 'skip')]).signals.skipAlert).toBe(true);
    // A stop with no party is nothing to do.
    expect(receive(alertUp.lanes, [controlLine(10, 'stop-party')]).signals.stopParty).toBe(false);
  });

  it('brings waiting alerts up to date with new settings', () => {
    const testEvent = {
      ...ev(alertLine(3, 'unsaved', { source: 'test' })),
      design: settings.alerts[0]?.design,
    } as StreamAlertEvent;
    const lanes = receiveStreamAlertEvents(
      EMPTY_STREAM_ALERTS_LANES,
      [ev(alertLine(1, 'goal')), ev(alertLine(2, 'follow')), testEvent, ev(partyLine(4))],
      settings,
      new Set(),
    ).lanes;
    expect(lanes.queue.map((alert) => alert.seq)).toEqual([1, 2, 3]);
    expect(lanes.partyNext?.seq).toBe(4);

    const changed = settingsOf({
      alerts: [
        {
          id: 'goal',
          name: 'Followers',
          trigger: { type: 'goal', target: 50 },
          design: { text: { title: 'New title' } },
        },
      ],
      raidParty: { enabled: false },
    });
    const refreshed = refreshStreamAlertsLanes(lanes, changed);
    // The follow alert was deleted; the test keeps its own design.
    expect(refreshed.queue.map((alert) => alert.seq)).toEqual([1, 3]);
    expect(refreshed.queue[0]?.design.text.title).toBe('New title');
    expect(refreshed.partyNext).toBeNull();

    const allOff = refreshStreamAlertsLanes(lanes, settingsOf({}, false));
    expect(allOff.queue.map((alert) => alert.seq)).toEqual([3]);
  });
});
