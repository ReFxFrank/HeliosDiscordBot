import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { McSnapshot } from './minecraft-control';

/**
 * The Minecraft server page's action, called directly the way a script would:
 * who gets through, in which order things are checked, and what is written
 * down. The queue itself is tested with a database in
 * minecraft-control-queue.test.ts.
 */

const HOME = '1569957462147080303';
const NOW = 1_798_000_000_000;
const ID = '3f2b8c1e-5d4a-4b6f-9c0d-1e2f3a4b5c6d';
const RESTART_ID = '7a1d0c55-0f3e-4c1b-8a77-2f1c9b3e4d5a';
const UUID = '069a79f4-44e9-4726-a5be-fca90e38aaf5';

const fake = vi.hoisted(() => ({
  userId: '42' as string | null,
  name: 'Frank' as string | null,
  guilds: ['1569957462147080303'] as string[],
  owner: false,
  limited: false,
  session: 'up' as 'up' | 'hangs',
  redis: 'up' as 'up' | 'hangs',
  snapshot: null as unknown,
  refusals: 0,
}));
const { RateLimitError } = vi.hoisted(() => ({
  RateLimitError: class RateLimitError extends Error {},
}));
vi.mock('./rate-limit', () => ({ RateLimitError }));
vi.mock('./auth-guards', () => ({
  requireSession: async () => {
    if (fake.session === 'hangs') await new Promise(() => undefined);
    if (!fake.userId) throw new Error('Unauthorized');
    return { user: { id: fake.userId, name: fake.name } };
  },
  assertCanManage: async (_session: unknown, guildId: string) => {
    if (!fake.guilds.includes(guildId))
      throw new Error('Forbidden: you do not have Manage Server.');
    if (fake.limited) throw new RateLimitError('slow down');
  },
  isOwner: () => fake.owner,
}));
vi.mock('./redis', () => ({
  getRedis: () => ({
    mget: () =>
      fake.redis === 'hangs'
        ? new Promise(() => undefined)
        : Promise.resolve([fake.snapshot ? JSON.stringify(fake.snapshot) : null, null]),
    set: async () => 'OK',
  }),
}));
vi.mock('@refx/database', () => ({
  prisma: {
    $transaction: (work: (tx: unknown) => unknown) =>
      work({
        $executeRaw: async () => 1,
        dashboardAuditLog: { count: async () => fake.refusals },
      }),
  },
}));
const audit = vi.hoisted(() => vi.fn(async (_entry: Record<string, unknown>) => undefined));
vi.mock('./audit', () => ({ writeAuditLog: audit }));
const queue = vi.hoisted(() => ({
  addCommand: vi.fn(async (_db: unknown, ask: { id: string }) => ({
    ok: true,
    created: true,
    row: { id: ask.id, status: 'queued' },
  })),
  findPress: vi.fn(async (): Promise<unknown> => null),
}));
vi.mock('./minecraft-control-queue', () => queue);

const { minecraftAction } = await import('./minecraft-control-actions');

const snapshot = (over: Partial<McSnapshot> = {}, server: object = {}): McSnapshot => ({
  at: NOW - 1_000,
  capabilities: [
    'announce',
    'kick',
    'mute',
    'unmute',
    'backup',
    'ban',
    'unban',
    'restart',
    'stop',
    'cancel',
    'start',
    'event_start',
    'event_stop',
    'event_auto',
    'console',
  ],
  job: null,
  events: null,
  ...over,
  server: {
    state: 'running',
    stateSince: 1_000,
    tps: 20,
    mspt: 1,
    maxPlayers: 20,
    players: [{ uuid: UUID, name: 'Moss' }],
    memoryGb: null,
    diskFreeGb: null,
    lastBackup: null,
    ...server,
  } as McSnapshot['server'],
});
const countdown = {
  commandId: RESTART_ID,
  action: 'restart',
  step: 'countdown',
  endsInMs: 9_000,
} as const;
const power = { delayMinutes: 5, playersOk: true, stateSince: 1_000 };

const env = { ...process.env };
beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  Object.assign(fake, {
    userId: '42',
    name: 'Frank',
    guilds: [HOME],
    owner: false,
    limited: false,
    session: 'up',
    redis: 'up',
    snapshot: snapshot(),
    refusals: 0,
  });
  process.env.HOMEPAGE_GUILD_ID = HOME;
  delete process.env.MC_ADMIN_IDS;
  vi.clearAllMocks();
  queue.findPress.mockResolvedValue(null);
});
afterEach(() => {
  vi.useRealTimers();
  process.env = { ...env };
});

const refusedAudits = () =>
  audit.mock.calls.filter(([entry]) => String(entry.action).endsWith('.refused'));

const CONSOLE_AND_EVENTS = [
  { action: 'event_start', id: ID, event: 'random', minutes: 0 },
  { action: 'event_stop', id: ID, event: 'all' },
  { action: 'event_auto', id: ID, on: true },
  { action: 'console', id: ID, command: 'list' },
];

describe('who gets through', () => {
  it('nobody without a session, without this server, or when there is no home server', async () => {
    const press = () => minecraftAction({ action: 'backup', id: ID });
    // Also for the admins' own actions, and also with an admin's id.
    process.env.MC_ADMIN_IDS = '42';
    for (const request of [{ action: 'backup', id: ID }, ...CONSOLE_AND_EVENTS]) {
      fake.userId = null;
      expect(await minecraftAction(request), request.action).toMatchObject({
        ok: false,
        reason: 'signin',
      });
      fake.userId = '42';
      fake.guilds = ['999999999999999999'];
      expect(await minecraftAction(request), request.action).toMatchObject({
        ok: false,
        reason: 'forbidden',
      });
    }
    fake.guilds = [HOME];
    fake.limited = true;
    expect(await press()).toMatchObject({ ok: false, reason: 'rate_limited' });
    fake.limited = false;
    delete process.env.HOMEPAGE_GUILD_ID;
    expect(await press()).toMatchObject({ ok: false, reason: 'forbidden' });
    expect(queue.addCommand).not.toHaveBeenCalled();
    // Strangers must not be able to fill the audit log.
    expect(audit).not.toHaveBeenCalled();
  });

  it('managers do the everyday things', async () => {
    for (const request of [
      { action: 'announce', id: ID, text: 'Hi' },
      { action: 'kick', id: ID, uuid: UUID, reason: '' },
      { action: 'mute', id: ID, uuid: UUID, minutes: 5 },
      { action: 'unmute', id: ID, uuid: UUID },
      { action: 'backup', id: ID },
    ]) {
      expect(await minecraftAction(request), request.action).toMatchObject({ ok: true });
    }
    expect(queue.addCommand).toHaveBeenCalledTimes(5);
  });

  it('a manager calling an admin action directly is refused every time', async () => {
    const requests = [
      { action: 'ban', id: ID, uuid: UUID, reason: 'x' },
      { action: 'unban', id: ID, name: 'Moss' },
      { action: 'restart', id: ID, ...power },
      { action: 'stop', id: ID, ...power },
      { action: 'cancel', id: ID, commandId: RESTART_ID },
      { action: 'start', id: ID },
      ...CONSOLE_AND_EVENTS,
    ];
    for (const request of requests) {
      expect(await minecraftAction(request), request.action).toMatchObject({
        ok: false,
        reason: 'forbidden',
      });
    }
    expect(queue.addCommand).not.toHaveBeenCalled();
    expect(refusedAudits()).toHaveLength(10);
    expect(audit.mock.calls[2]?.[0]).toMatchObject({
      guildId: HOME,
      userId: '42',
      action: 'minecraft.restart.refused',
      after: { ...power, commandId: ID, reason: 'forbidden' },
    });
  });

  it('owners and the ids in MC_ADMIN_IDS may', async () => {
    const restart = () => minecraftAction({ action: 'restart', id: ID, ...power });
    process.env.MC_ADMIN_IDS = '7, 420 ,';
    expect(await restart()).toMatchObject({ ok: false });
    process.env.MC_ADMIN_IDS = '7, 42 ,';
    expect(await restart()).toMatchObject({ ok: true });
    delete process.env.MC_ADMIN_IDS;
    fake.owner = true;
    expect(await restart()).toMatchObject({ ok: true });
    // Being one of them isn't enough without Manage Server.
    fake.guilds = [];
    expect(await restart()).toMatchObject({ ok: false, reason: 'forbidden' });
  });
});

describe('what is checked before anything is queued', () => {
  beforeEach(() => {
    fake.owner = true;
  });
  const reason = async (request: object) => {
    const result = await minecraftAction({ id: ID, ...request });
    return result.ok ? 'ok' : result.reason;
  };

  it('bad values, which are not written down', async () => {
    expect(await reason({ action: 'announce', text: 'hi @a' })).toBe('invalid');
    expect(await reason({ action: 'announce', text: 'hi', guildId: HOME })).toBe('invalid');
    expect(await reason({ action: 'console', text: 'op me' })).toBe('invalid');
    expect(await reason({ action: 'console', command: 'op\nme' })).toBe('invalid');
    expect(await reason({ action: 'rcon', command: 'op me' })).toBe('invalid');
    for (const junk of [null, undefined, 'x', 7, []]) {
      expect(await minecraftAction(junk)).toMatchObject({ ok: false, reason: 'invalid' });
    }
    expect(audit).not.toHaveBeenCalled();
  });

  it('a game server that isn’t there', async () => {
    fake.snapshot = null;
    expect(await reason({ action: 'backup' })).toBe('offline');
    fake.snapshot = snapshot({ at: NOW - 30_001 });
    expect(await reason({ action: 'backup' })).toBe('offline');
    fake.snapshot = snapshot({ at: NOW - 30_000 });
    expect(await reason({ action: 'backup' })).toBe('ok');
    fake.redis = 'hangs';
    const waiting = reason({ action: 'backup' });
    await vi.advanceTimersByTimeAsync(1_600);
    expect(await waiting).toBe('offline');
  });

  it('something the agent can’t do', async () => {
    fake.snapshot = snapshot({ capabilities: ['announce'] });
    expect(await reason({ action: 'mute', uuid: UUID, minutes: 5 })).toBe('unsupported');
    expect(await reason({ action: 'announce', text: 'hi' })).toBe('ok');
  });

  it('a player who left, and the name always comes from the server', async () => {
    expect(await reason({ action: 'kick', uuid: UUID, reason: '' })).toBe('ok');
    expect(queue.addCommand.mock.calls[0]?.[1]).toMatchObject({
      playerName: 'Moss',
      values: { uuid: UUID, reason: '' },
    });
    expect(await reason({ action: 'kick', uuid: UUID, reason: '', name: 'Other' })).toBe('invalid');
    fake.snapshot = snapshot({}, { players: [] });
    for (const request of [
      { action: 'kick', uuid: UUID, reason: '' },
      { action: 'mute', uuid: UUID, minutes: 5 },
      { action: 'unmute', uuid: UUID },
      { action: 'ban', uuid: UUID, reason: 'x' },
    ]) {
      expect(await reason(request), request.action).toBe('player_gone');
    }
  });

  it('an old dialog after a restart', async () => {
    fake.snapshot = snapshot({}, { stateSince: 2_000 });
    expect(await minecraftAction({ action: 'restart', id: ID, ...power })).toEqual({
      ok: false,
      reason: 'changed',
      message: 'The server has changed since you opened this. Look again first.',
    });
  });

  it('start only when it’s off, restart and stop only when it isn’t', async () => {
    expect(await reason({ action: 'start' })).toBe('not_now');
    fake.snapshot = snapshot({}, { state: 'stopped' });
    expect(await reason({ action: 'start' })).toBe('ok');
    expect(await reason({ action: 'stop', ...power })).toBe('not_now');
  });

  it('a cancel for an older restart, or one that comes too late', async () => {
    const cancel = { action: 'cancel', commandId: RESTART_ID };
    expect(await reason(cancel)).toBe('not_now');
    fake.snapshot = snapshot({ job: { ...countdown, commandId: ID } });
    expect(await reason(cancel)).toBe('not_now');
    fake.snapshot = snapshot({ job: { ...countdown, step: 'saving' } });
    expect(await reason(cancel)).toBe('not_now');
    fake.snapshot = snapshot({ job: countdown });
    expect(await reason(cancel)).toBe('ok');
  });

  it('answers a retry as done, even when the player it kicked is gone', async () => {
    fake.snapshot = snapshot({}, { players: [] });
    queue.findPress.mockResolvedValue({
      ok: true,
      created: false,
      row: { id: ID, status: 'done' },
    });
    expect(await minecraftAction({ action: 'kick', id: ID, uuid: UUID, reason: '' })).toEqual({
      ok: true,
      id: ID,
      status: 'done',
    });
    expect(queue.addCommand).not.toHaveBeenCalled();
    expect(audit).not.toHaveBeenCalled();
  });
});

describe('events and the console', () => {
  const events = {
    auto: true,
    nextInMs: null,
    minPlayers: 2,
    running: [],
    list: [{ id: 'xp', name: 'Double XP', kind: 'bonus', minutes: 8, about: '' }],
  };
  beforeEach(() => {
    process.env.MC_ADMIN_IDS = '42';
    fake.snapshot = snapshot({ events });
  });
  const reason = async (request: object) => {
    const result = await minecraftAction({ id: ID, ...request });
    return result.ok ? 'ok' : result.reason;
  };

  it('an admin may, with nobody online and in the middle of a backup', async () => {
    const job = { commandId: null, action: 'backup', step: 'backing_up', endsInMs: null } as const;
    fake.snapshot = snapshot({ events, job }, { players: [] });
    expect(await reason({ action: 'event_start', event: 'xp', minutes: 30 })).toBe('ok');
    expect(await reason({ action: 'event_start', event: 'random', minutes: 0 })).toBe('ok');
    expect(await reason({ action: 'event_stop', event: 'all' })).toBe('ok');
    expect(await reason({ action: 'event_auto', on: false })).toBe('ok');
    expect(await reason({ action: 'console', command: 'list' })).toBe('ok');
  });

  it('an event that isn’t in the game’s list', async () => {
    expect(await reason({ action: 'event_start', event: 'flood', minutes: 0 })).toBe('not_now');
    fake.snapshot = snapshot();
    expect(await reason({ action: 'event_start', event: 'xp', minutes: 0 })).toBe('not_now');
  });

  it('the old helper, which knows none of it', async () => {
    fake.snapshot = snapshot({ capabilities: ['announce', 'restart'] });
    expect(await reason({ action: 'event_start', event: 'random', minutes: 0 })).toBe(
      'unsupported',
    );
    expect(await reason({ action: 'event_stop', event: 'all' })).toBe('unsupported');
    expect(await reason({ action: 'event_auto', on: true })).toBe('unsupported');
    expect(await reason({ action: 'console', command: 'list' })).toBe('unsupported');
    expect(await reason({ action: 'announce', text: 'hi' })).toBe('ok');
  });

  it('a command goes into the queue and the audit log exactly as typed', async () => {
    const command = String.raw`/tellraw @a {"text":"Hi \\ \"pond\" 🐸","color":"gold"}`;
    expect(await reason({ action: 'console', command: `  ${command} ` })).toBe('ok');
    expect(queue.addCommand.mock.calls[0]?.[1]).toMatchObject({ values: { command } });
    expect(audit).toHaveBeenCalledWith({
      guildId: HOME,
      userId: '42',
      action: 'minecraft.console',
      after: { command, commandId: ID },
    });
  });

  it('says in words what is wrong with a command', async () => {
    const message = async (command: string) => {
      const result = await minecraftAction({ action: 'console', id: ID, command });
      return result.ok ? null : result.message;
    };
    const bad = ['a\nb', 'a §c', 'a\u202e', '\ud83d x', '//', 'x'.repeat(1001), '€'.repeat(434)];
    const words = await Promise.all(bad.map(message));
    expect(new Set(words).size).toBe(bad.length);
    expect(words).not.toContain('Something in that isn’t right.');
    expect(words[0]).toBe('One command at a time.');
    expect(queue.addCommand).not.toHaveBeenCalled();
  });

  it('nothing is sent to a server that is off or on its way', async () => {
    for (const state of ['stopped', 'stopping', 'starting']) {
      fake.snapshot = snapshot({ events: null }, { state });
      expect(await minecraftAction({ action: 'console', id: ID, command: 'list' })).toEqual({
        ok: false,
        reason: 'not_now',
        message: 'The server is not running.',
      });
    }
    fake.snapshot = snapshot({}, { state: 'unknown' });
    expect(await reason({ action: 'console', command: 'list' })).toBe('ok');
  });
});

describe('what is written down', () => {
  it('each queued command with its values, and at most 10 refusals in 10 minutes', async () => {
    await minecraftAction({ action: 'kick', id: ID, uuid: UUID, reason: 'Break time' });
    expect(audit).toHaveBeenCalledWith({
      guildId: HOME,
      userId: '42',
      action: 'minecraft.kick',
      after: { uuid: UUID, name: 'Moss', reason: 'Break time', commandId: ID },
    });
    audit.mockClear();
    fake.refusals = 9;
    await minecraftAction({ action: 'start', id: ID });
    expect(audit).toHaveBeenCalledTimes(1);
    fake.refusals = 10;
    await minecraftAction({ action: 'start', id: ID });
    expect(audit).toHaveBeenCalledTimes(1);
  });

  it('a queued command stays queued when the audit log can’t be written, and nothing throws', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    audit.mockRejectedValueOnce(new Error('disk full'));
    expect(await minecraftAction({ action: 'backup', id: ID })).toMatchObject({ ok: true });
    queue.addCommand.mockRejectedValueOnce(new Error('database gone'));
    expect(await minecraftAction({ action: 'backup', id: ID })).toMatchObject({
      ok: false,
      reason: 'error',
    });
    quiet.mockRestore();
  });

  it('always answers, also when Redis or the database never does', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const press = async (ms: number) => {
      const answer = minecraftAction({ action: 'backup', id: ID });
      await vi.advanceTimersByTimeAsync(ms);
      return answer;
    };
    const never = () => new Promise<never>(() => undefined);
    fake.session = 'hangs';
    expect(await press(5_000)).toMatchObject({ ok: false, reason: 'error' });
    fake.session = 'up';
    queue.findPress.mockImplementationOnce(never);
    expect(await press(15_000)).toMatchObject({ ok: false, reason: 'error' });
    // Queued, only the audit log is stuck: that's still a success.
    fake.snapshot = snapshot({ at: Date.now() });
    audit.mockImplementationOnce(never);
    expect(await press(3_000)).toMatchObject({ ok: true });
    quiet.mockRestore();
  });

  it('the name goes along cleaned', async () => {
    fake.name = '§c@everyone\nMoss';
    await minecraftAction({ action: 'backup', id: ID });
    expect(queue.addCommand.mock.calls[0]?.[1]).toMatchObject({ userName: 'ceveryoneMoss' });
  });
});
