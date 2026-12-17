import { beforeEach, describe, expect, it, vi } from 'vitest';
import { streamAlertsOverlayState, twitchStreamAlertsSchema } from '@refx/shared';

/**
 * The Stream Alerts overlay's poll: the key is the only auth, a failed read
 * is a 503 (so the overlay never skips events), and the reply is filtered by
 * what's switched on, with settings only when the overlay's are out of date.
 */

const GUILD = '1569957462147080303';
const KEY = `${GUILD}-${'a'.repeat(32)}`;

const verifyOverlayLinkKey = vi.fn();
const findUnique = vi.fn();
vi.mock('@refx/database', () => ({
  verifyOverlayLinkKey,
  prisma: { guildModuleConfig: { findUnique } },
}));

/** A Redis stand-in for the one transaction the route runs. */
const calls: unknown[][] = [];
let execResult: unknown = null;
const multi = {
  set: vi.fn((...args: unknown[]) => {
    calls.push(['set', ...args]);
    return multi;
  }),
  get: vi.fn((...args: unknown[]) => {
    calls.push(['get', ...args]);
    return multi;
  }),
  lrange: vi.fn((...args: unknown[]) => {
    calls.push(['lrange', ...args]);
    return multi;
  }),
  exec: vi.fn(async () => {
    if (execResult instanceof Error) throw execResult;
    return execResult;
  }),
};
vi.mock('../../../../lib/redis', () => ({ getRedis: () => ({ multi: () => multi }) }));

const { POST } = await import('./route');

const config = {
  streamAlerts: {
    alerts: [{ id: 'goal', name: 'Followers', trigger: { type: 'goal', target: 50 } }],
    raidParty: { enabled: true },
  },
};
const section = twitchStreamAlertsSchema.parse(config.streamAlerts);

function line(seq: number, extra: Record<string, unknown> = {}): string {
  return JSON.stringify({
    type: 'alert',
    seq,
    at: Date.now() - 1_000,
    id: `a${seq}`,
    source: 'live',
    alertId: 'goal',
    trigger: 'goal',
    priority: 2,
    vars: { count: 50 },
    ...extra,
  });
}

function poll(body: unknown, headers: Record<string, string> = {}): Promise<Response> {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return POST(
    new Request(`http://localhost/api/stream-alerts/${KEY}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: text,
    }),
    { params: Promise.resolve({ key: KEY }) },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  calls.length = 0;
  verifyOverlayLinkKey.mockResolvedValue(GUILD);
  findUnique.mockResolvedValue({ config, enabled: true });
  execResult = [
    [null, 'OK'],
    [null, '3'],
    [null, [line(1), line(2), line(3, { source: 'test', design: {} })]],
  ];
});

describe('POST /api/stream-alerts/[key]', () => {
  it('needs a valid key for the alerts overlay', async () => {
    verifyOverlayLinkKey.mockResolvedValue(null);
    const res = await poll({ after: 0 });
    expect(res.status).toBe(404);
    expect(verifyOverlayLinkKey).toHaveBeenCalledWith(KEY, 'alerts');
    expect(multi.exec).not.toHaveBeenCalled();
  });

  it('refuses bodies that aren’t a poll or are too big', async () => {
    expect((await poll('not json')).status).toBe(400);
    expect((await poll({ after: -1 })).status).toBe(400);
    expect((await poll({ after: 0, pad: 'x'.repeat(2_000) })).status).toBe(400);
    expect((await poll({ after: 0 }, { 'content-length': '5000' })).status).toBe(400);
  });

  it('keeps the heartbeat, reads the list and replies with events and settings', async () => {
    const res = await poll({ after: 1, version: null });
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(calls).toEqual([
      ['set', `twitchalerts:overlay:${GUILD}`, '1', 'EX', 30],
      ['get', `twitchalerts:seq:${GUILD}`],
      ['lrange', `twitchalerts:events:${GUILD}`, -30, -1],
    ]);
    const body = await res.json();
    expect(body.seq).toBe(3);
    expect(body.alerts.map((event: { seq: number }) => event.seq)).toEqual([2, 3]);
    expect(body.version).toBe(streamAlertsOverlayState(section, true).version);
    expect(body.settings.alerts.map((alert: { id: string }) => alert.id)).toEqual(['goal']);
  });

  it('leaves the settings out when the overlay has the current version', async () => {
    const { version } = streamAlertsOverlayState(section, true);
    const body = await (await poll({ after: 3, version })).json();
    expect(body.settings).toBeUndefined();
    expect(body.version).toBe(version);
    expect(body.alerts).toEqual([]);
  });

  it('replays nothing when just opened', async () => {
    const body = await (await poll({ after: null, version: null })).json();
    expect(body.alerts).toEqual([]);
    expect(body.seq).toBe(3);
  });

  it('lets only tests through while the module is off', async () => {
    findUnique.mockResolvedValue({ config, enabled: false });
    const body = await (await poll({ after: 0 })).json();
    expect(body.alerts.map((event: { seq: number }) => event.seq)).toEqual([3]);
    expect(body.settings.enabled).toBe(false);
  });

  it('reads a broken config as switched off', async () => {
    findUnique.mockResolvedValue({ config: { streamAlerts: { alerts: 'nope' } }, enabled: true });
    const body = await (await poll({ after: 0 })).json();
    expect(body.alerts.map((event: { seq: number }) => event.seq)).toEqual([3]);
    expect(body.settings.enabled).toBe(false);
  });

  it('answers 503 when the database or Redis fails, so no event is skipped', async () => {
    findUnique.mockRejectedValueOnce(new Error('db down'));
    expect((await poll({ after: 0 })).status).toBe(503);

    execResult = new Error('redis down');
    expect((await poll({ after: 0 })).status).toBe(503);

    execResult = [
      [null, 'OK'],
      [new Error('WRONGTYPE'), null],
      [null, []],
    ];
    expect((await poll({ after: 0 })).status).toBe(503);

    execResult = null;
    expect((await poll({ after: 0 })).status).toBe(503);
  });
});
