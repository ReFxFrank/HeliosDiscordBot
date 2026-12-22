import { beforeEach, describe, expect, it, vi } from 'vitest';
import { STREAM_ALERTS_NOT_OPEN_NOTE, readStreamAlertEvents } from '@refx/shared';

/**
 * The Stream Alerts page's actions: access first, a short throttle on tests,
 * Start and Stop, events the overlay can read, audit for Start and Stop, and
 * the "not open in OBS" note. Redis and the database are fakes.
 */

const GUILD = '1569957462147080303';

const findUnique = vi.hoisted(() => vi.fn());
const findFirst = vi.hoisted(() => vi.fn());
const assertCanManage = vi.hoisted(() => vi.fn(async () => undefined));
const writeAuditLog = vi.hoisted(() => vi.fn(async () => undefined));
const twitchAppGet = vi.hoisted(() => vi.fn());

vi.mock('@refx/database', () => ({
  prisma: {
    guildModuleConfig: { findUnique },
    twitchStream: { findFirst },
  },
}));
vi.mock('./auth-guards', () => ({
  requireSession: vi.fn(async () => ({ user: { id: 'manager' } })),
  assertCanManage,
}));
vi.mock('./audit', () => ({ writeAuditLog }));
vi.mock('./twitch-avatars', () => ({ twitchAppGet }));

/** A Redis stand-in: strings with NX, the push script's list, MGET, SMEMBERS and DEL. */
const strings = new Map<string, string>();
const ttls = new Map<string, unknown[]>();
let list: string[] = [];
let seq = 0;
const fake = {
  set: vi.fn(async (key: string, value: string, ...rest: unknown[]) => {
    if (rest.includes('NX') && strings.has(key)) return null;
    strings.set(key, value);
    ttls.set(key, rest);
    return 'OK';
  }),
  get: vi.fn(async (key: string) => strings.get(key) ?? null),
  mget: vi.fn(async (...keys: string[]) => keys.map((key) => strings.get(key) ?? null)),
  del: vi.fn(async (...keys: string[]) => {
    let n = 0;
    for (const key of keys) if (strings.delete(key)) n += 1;
    return n;
  }),
  smembers: vi.fn(async (key: string) => JSON.parse(strings.get(key) ?? '[]') as string[]),
  eval: vi.fn(async (_lua: string, _n: number, _listKey: string, _seqKey: string, body: string) => {
    seq += 1;
    list.push(JSON.stringify({ ...JSON.parse(body), seq }));
    return seq;
  }),
};
vi.mock('./redis', () => ({ getRedis: () => fake }));

const actions = await import('./stream-alert-actions');

const config = {
  channel: 'thesleepyfroggo',
  streamAlerts: {
    alerts: [
      {
        id: 'since',
        name: 'Subathon',
        trigger: {
          type: 'goal',
          metric: 'subs',
          scope: 'since',
          since: '2026-12-01T00:00:00Z',
          target: 100,
        },
      },
      { id: 'stream', name: 'Followers', trigger: { type: 'goal', target: 50 } },
      { id: 'total', name: 'All time', trigger: { type: 'goal', scope: 'total', target: 1000 } },
      { id: 'follow', name: 'Follow', trigger: { type: 'event', event: 'follow' } },
    ],
    raidParty: { enabled: true, durationSeconds: 40 },
  },
};

const events = () => readStreamAlertEvents(list, 0);

beforeEach(() => {
  vi.clearAllMocks();
  strings.clear();
  ttls.clear();
  list = [];
  seq = 0;
  findUnique.mockResolvedValue({ config, enabled: true });
  findFirst.mockResolvedValue(null);
  twitchAppGet.mockResolvedValue(null);
});

const openOverlay = () => strings.set(`twitchalerts:overlay:${GUILD}`, '1');

describe('streamAlertTest', () => {
  it('checks access and sends the unsaved design with sample values', async () => {
    openOverlay();
    const result = await actions.streamAlertTest(
      GUILD,
      { text: { title: 'Thanks $(name)!' } },
      { type: 'event', event: 'bits' },
      { alertId: 'draft-1', vars: { name: 'LilyPad' } },
    );
    expect(result).toEqual({ ok: true });
    expect(assertCanManage).toHaveBeenCalledWith({ user: { id: 'manager' } }, GUILD);
    const [event] = events();
    expect(event).toMatchObject({
      type: 'alert',
      source: 'test',
      alertId: 'draft-1',
      trigger: 'event',
      event: 'bits',
      priority: 1,
      vars: { name: 'LilyPad', amount: 500, message: 'Ribbit ribbit!' },
    });
    expect(event?.type === 'alert' && event.design?.text.title).toBe('Thanks $(name)!');
  });

  it('says when the overlay isn’t open', async () => {
    const result = await actions.streamAlertTest(GUILD, {}, { type: 'goal' });
    expect(result).toEqual({ ok: true, note: STREAM_ALERTS_NOT_OPEN_NOTE });
  });

  it('allows one test at a time', async () => {
    await actions.streamAlertTest(GUILD, {}, { type: 'goal' });
    const second = await actions.streamAlertTest(GUILD, {}, { type: 'goal' });
    expect(second.ok).toBe(false);
    expect(second.error).toMatch(/One test at a time/);
    expect(events()).toHaveLength(1);
    expect(ttls.get(`twitchalerts:test:${GUILD}`)).toEqual(['PX', 1500, 'NX']);
  });

  it('refuses a bad design or trigger', async () => {
    const bad = await actions.streamAlertTest(
      GUILD,
      { text: { color: 'purple' } },
      { type: 'goal' },
    );
    expect(bad.ok).toBe(false);
    expect((await actions.streamAlertTest(GUILD, {}, { type: 'nope' } as never)).ok).toBe(false);
    expect((await actions.streamAlertTest(GUILD, {}, { type: 'event' })).ok).toBe(false);
    expect(list).toEqual([]);
  });

  it('stops before anything when access is refused', async () => {
    assertCanManage.mockRejectedValueOnce(new Error('Forbidden'));
    await expect(actions.streamAlertTest(GUILD, {}, { type: 'goal' })).rejects.toThrow('Forbidden');
    expect(fake.set).not.toHaveBeenCalled();
  });
});

describe('the raid party', () => {
  it('tests the edited party with the sample raider and marks it running', async () => {
    openOverlay();
    const result = await actions.raidPartyTest(GUILD, { durationSeconds: 20 });
    expect(result).toEqual({ ok: true });
    const [event] = events();
    expect(event).toMatchObject({
      type: 'party',
      source: 'test',
      raider: { name: 'FroggoFan' },
      viewers: 42,
    });
    expect(event?.type === 'party' && event.party?.durationSeconds).toBe(20);
    expect(strings.get(`twitchalerts:partyon:${GUILD}`)).toBe(event?.id);
    // 20 s + fades (1.5 s + 2 s, rounded up) + 10 s grace.
    expect(ttls.get(`twitchalerts:partyon:${GUILD}`)).toEqual(['EX', 34]);
  });

  it('refuses a strobe over 3 flashes a second', async () => {
    const result = await actions.raidPartyTest(GUILD, {
      lights: { strobe: { enabled: true, hz: 5 } },
    });
    expect(result.ok).toBe(false);
    expect(list).toEqual([]);
  });

  it('starts the saved party by hand, with the raider looked up, and audits it', async () => {
    twitchAppGet.mockResolvedValue({
      data: [
        {
          login: 'lilypad',
          display_name: 'LilyPad',
          profile_image_url: 'https://static-cdn.jtvnw.net/jtv_user_pictures/x-300x300.png',
        },
      ],
    });
    const result = await actions.raidPartyStart(GUILD, { raider: 'lilypad', viewers: 77 });
    expect(result).toEqual({ ok: true, note: STREAM_ALERTS_NOT_OPEN_NOTE });
    const [event] = events();
    expect(event).toMatchObject({
      type: 'party',
      source: 'manual',
      viewers: 77,
      raider: {
        name: 'LilyPad',
        login: 'lilypad',
        avatar: 'https://static-cdn.jtvnw.net/jtv_user_pictures/x-300x300.png',
      },
    });
    // A manual party plays the saved one: it doesn't carry its own.
    expect(event?.type === 'party' && event.party).toBeUndefined();
    expect(ttls.get(`twitchalerts:partyon:${GUILD}`)).toEqual(['EX', 40 + 4 + 10]);
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        guildId: GUILD,
        userId: 'manager',
        action: 'twitch.raid_party.start',
        after: { raider: 'LilyPad', viewers: 77 },
      }),
    );
  });

  it('starts with no raider named, and keeps an avatar off other hosts out', async () => {
    twitchAppGet.mockResolvedValue({
      data: [
        { login: 'odd', display_name: 'Odd', profile_image_url: 'https://evil.example/x.png' },
      ],
    });
    await actions.raidPartyStart(GUILD, {});
    strings.delete(`twitchalerts:test:${GUILD}`);
    await actions.raidPartyStart(GUILD, { raider: 'odd' });
    const [first, second] = events();
    expect(first?.type === 'party' && first.raider).toEqual({
      name: 'Someone',
      login: '',
      avatar: null,
    });
    expect(second?.type === 'party' && second.raider.avatar).toBeNull();
    expect(twitchAppGet).toHaveBeenCalledTimes(1);
  });

  it('refuses a bad viewer count', async () => {
    expect((await actions.raidPartyStart(GUILD, { viewers: -1 })).ok).toBe(false);
    expect((await actions.raidPartyStart(GUILD, { viewers: 1.5 })).ok).toBe(false);
    expect(list).toEqual([]);
  });

  it('stops the party, clears "running" and audits it', async () => {
    strings.set(`twitchalerts:partyon:${GUILD}`, 'p1');
    openOverlay();
    expect(await actions.raidPartyStop(GUILD)).toEqual({ ok: true });
    expect(events()).toMatchObject([{ type: 'control', action: 'stop-party' }]);
    expect(strings.has(`twitchalerts:partyon:${GUILD}`)).toBe(false);
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'twitch.raid_party.stop' }),
    );
  });

  it('says so when Redis is down', async () => {
    fake.set.mockRejectedValueOnce(new Error('down'));
    const result = await actions.raidPartyStop(GUILD);
    expect(result.ok).toBe(false);
    expect(writeAuditLog).not.toHaveBeenCalled();
  });
});

describe('streamAlertsControl', () => {
  it('pushes skip and clear without the test throttle', async () => {
    openOverlay();
    expect(await actions.streamAlertsControl(GUILD, 'skip')).toEqual({ ok: true });
    expect(await actions.streamAlertsControl(GUILD, 'clear')).toEqual({ ok: true });
    expect(events().map((event) => event.type === 'control' && event.action)).toEqual([
      'skip',
      'clear',
    ]);
    expect((await actions.streamAlertsControl(GUILD, 'stop-party' as never)).ok).toBe(false);
  });

  it('counts a double tap on Skip once, so the next alert still plays', async () => {
    openOverlay();
    expect(await actions.streamAlertsControl(GUILD, 'skip')).toEqual({ ok: true });
    expect(await actions.streamAlertsControl(GUILD, 'skip')).toEqual({ ok: true });
    expect(events()).toHaveLength(1);
    expect(ttls.get(`twitchalerts:skip:${GUILD}`)).toEqual(['PX', 1000, 'NX']);
    // A moment later it is a new press.
    strings.delete(`twitchalerts:skip:${GUILD}`);
    await actions.streamAlertsControl(GUILD, 'skip');
    expect(events()).toHaveLength(2);
  });
});

describe('resetGoalProgress', () => {
  it('forgets the goal’s fired milestones and a "Since" count', async () => {
    const since = Date.parse('2026-12-01T00:00:00Z');
    const mark = `twitchalerts:fired:${GUILD}:since:since:${since}:100`;
    strings.set(mark, '1');
    strings.set(`twitchalerts:firedset:${GUILD}:since`, JSON.stringify([mark]));
    strings.set(`twitchalerts:fired:${GUILD}:stream:stream:s1:50`, '1');
    strings.set(`twitchalerts:n:${GUILD}:subs:since:${since}`, '80');
    expect(await actions.resetGoalProgress(GUILD, 'since')).toEqual({ ok: true });
    expect(fake.smembers).toHaveBeenCalledWith(`twitchalerts:firedset:${GUILD}:since`);
    expect(strings.has(mark)).toBe(false);
    expect(strings.has(`twitchalerts:firedset:${GUILD}:since`)).toBe(false);
    expect(strings.has(`twitchalerts:n:${GUILD}:subs:since:${since}`)).toBe(false);
    // Another goal's marks stay.
    expect(strings.has(`twitchalerts:fired:${GUILD}:stream:stream:s1:50`)).toBe(true);
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'twitch.stream_alerts.reset_goal' }),
    );
  });

  it('keeps a "Since" count another goal shares', async () => {
    const shared = {
      ...config,
      streamAlerts: {
        ...config.streamAlerts,
        alerts: [
          ...config.streamAlerts.alerts,
          {
            id: 'since2',
            name: 'Subathon 2',
            trigger: {
              type: 'goal',
              metric: 'subs',
              scope: 'since',
              since: '2026-12-01T00:00:00Z',
              target: 200,
            },
          },
        ],
      },
    };
    findUnique.mockResolvedValue({ config: shared, enabled: true });
    const since = Date.parse('2026-12-01T00:00:00Z');
    strings.set(`twitchalerts:n:${GUILD}:subs:since:${since}`, '80');
    expect(await actions.resetGoalProgress(GUILD, 'since')).toEqual({ ok: true });
    expect(strings.get(`twitchalerts:n:${GUILD}:subs:since:${since}`)).toBe('80');
  });

  it('resets only "Since" goals, one reset at a time', async () => {
    const stream = await actions.resetGoalProgress(GUILD, 'stream');
    expect(stream.ok).toBe(false);
    expect(stream.error).toMatch(/Since/);
    expect((await actions.resetGoalProgress(GUILD, 'total')).ok).toBe(false);
    expect((await actions.resetGoalProgress(GUILD, 'since')).ok).toBe(true);
    const again = await actions.resetGoalProgress(GUILD, 'since');
    expect(again.ok).toBe(false);
    expect(again.error).toMatch(/Wait a moment/);
  });

  it('only resets saved goals', async () => {
    expect((await actions.resetGoalProgress(GUILD, 'follow')).ok).toBe(false);
    expect((await actions.resetGoalProgress(GUILD, 'missing')).ok).toBe(false);
    expect((await actions.resetGoalProgress(GUILD, 'bad id!')).ok).toBe(false);
  });
});

describe('streamAlertsStatus', () => {
  it('reads the heartbeat, the running party and each goal’s count', async () => {
    openOverlay();
    strings.set(`twitchalerts:partyon:${GUILD}`, 'p1');
    findFirst.mockResolvedValue({ streamId: 's1' });
    const since = Date.parse('2026-12-01T00:00:00Z');
    strings.set(`twitchalerts:n:${GUILD}:subs:since:${since}`, '80');
    strings.set(`twitchalerts:n:${GUILD}:followers:stream:s1`, '23');
    strings.set(`twitchalerts:total:${GUILD}:followers`, '1234');
    expect(await actions.streamAlertsStatus(GUILD)).toEqual({
      overlayOpen: true,
      partyRunning: true,
      live: true,
      goals: [
        { alertId: 'since', window: `since:${since}`, count: 80 },
        { alertId: 'stream', window: 'stream:s1', count: 23 },
        { alertId: 'total', window: 'total', count: 1234 },
      ],
    });
  });

  it('reads the same counters the bot counts into for sub goals with their own options', async () => {
    findUnique.mockResolvedValue({
      config: {
        ...config,
        streamAlerts: {
          alerts: [
            {
              id: 'points',
              name: 'Points',
              trigger: { type: 'goal', metric: 'subs', subUnit: 'points', target: 100 },
            },
            {
              id: 'pointsTotal',
              name: 'Points total',
              trigger: {
                type: 'goal',
                metric: 'subs',
                scope: 'total',
                subUnit: 'points',
                target: 500,
              },
            },
            {
              id: 'noResubs',
              name: 'New subs',
              trigger: { type: 'goal', metric: 'subs', countResubs: false, target: 10 },
            },
          ],
        },
      },
      enabled: true,
    });
    findFirst.mockResolvedValue({ streamId: 's1' });
    strings.set(`twitchalerts:n:${GUILD}:subs:stream:s1~r1g1p`, '12');
    strings.set(`twitchalerts:total:${GUILD}:subs:points`, '321');
    strings.set(`twitchalerts:n:${GUILD}:subs:stream:s1~r0g1c`, '4');
    strings.set(`twitchalerts:n:${GUILD}:subs:stream:s1`, '99');
    const status = await actions.streamAlertsStatus(GUILD);
    expect(status.goals).toEqual([
      { alertId: 'points', window: 'stream:s1', count: 12 },
      { alertId: 'pointsTotal', window: 'total', count: 321 },
      { alertId: 'noResubs', window: 'stream:s1', count: 4 },
    ]);
  });

  it('counts nothing for a "This stream" goal while offline, and survives Redis failing', async () => {
    fake.mget.mockRejectedValueOnce(new Error('down'));
    const status = await actions.streamAlertsStatus(GUILD);
    expect(status.overlayOpen).toBe(false);
    expect(status.live).toBe(false);
    expect(status.goals.find((goal) => goal.alertId === 'stream')).toEqual({
      alertId: 'stream',
      window: null,
      count: null,
    });
  });
});
