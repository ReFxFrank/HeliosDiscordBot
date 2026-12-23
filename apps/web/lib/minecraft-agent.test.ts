import { createHash } from 'node:crypto';
import type { PrismaClient } from '@refx/database';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  agentKeyHashes,
  handleAgentRequest,
  isAgentKey,
  parseAgentSync,
  type AgentEndpointDeps,
} from './minecraft-agent';

/**
 * The agent's endpoint without a database: its key, and how much of a request
 * may be wrong before it's refused. What it does with the commands is tested
 * in minecraft-control-queue.test.ts.
 */

const KEY = 'test-key-not-a-secret';
const hash = (key: string) => createHash('sha256').update(key).digest('hex');
const BOOT = '11111111-1111-4111-8111-111111111111';
const COMMAND = '3f2b8c1e-5d4a-4b6f-9c0d-1e2f3a4b5c6d';

const server = {
  state: 'running',
  stateSince: 1_798_000_000_000,
  tps: 20,
  mspt: 1.1,
  maxPlayers: 20,
  players: [{ uuid: '069a79f4-44e9-4726-a5be-fca90e38aaf5', name: 'FrankBarbs' }],
  memoryGb: 14.2,
  diskFreeGb: 706,
  lastBackup: { at: 1_798_000_000_000, ok: true, sizeMb: 2900 },
};
const sync = (over: object = {}) => ({
  v: 1,
  agent: { version: '1.0.0', bootId: BOOT, seq: 1 },
  capabilities: ['announce', 'kick'],
  server,
  job: null,
  results: [],
  ...over,
});

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'info').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('the key', () => {
  const fits = (key: string | null, raw: string | undefined) =>
    isAgentKey(key === null ? null : `Bearer ${key}`, agentKeyHashes(raw));

  it('fits its own hash and nothing else', () => {
    expect(fits(KEY, hash(KEY))).toBe(true);
    expect(fits('other', hash(KEY))).toBe(false);
    expect(fits(null, hash(KEY))).toBe(false);
    expect(fits('', hash(KEY))).toBe(false);
    expect(isAgentKey(`Basic ${KEY}`, agentKeyHashes(hash(KEY)))).toBe(false);
    // The hash itself, which people may see, opens nothing.
    expect(fits(hash(KEY), hash(KEY))).toBe(false);
  });

  it('is unset without a whole hash', () => {
    for (const raw of [undefined, '', ' , ', 'abc', hash(KEY).slice(1), `${hash(KEY)}0`]) {
      expect(agentKeyHashes(raw), String(raw)).toEqual([]);
      expect(fits(KEY, raw)).toBe(false);
    }
  });

  it('may be one of two, with spaces, capitals, a trailing comma or a damaged one beside it', () => {
    for (const raw of [
      `${hash('new')},${hash(KEY)}`,
      `${hash(KEY)},${hash('new')}`,
      ` ${hash(KEY).toUpperCase()} ,`,
      `zz${hash('x').slice(2)},${hash(KEY)}`,
    ]) {
      expect(fits(KEY, raw), raw).toBe(true);
      expect(fits('other', raw), raw).toBe(false);
    }
  });
});

describe('reading a request part by part', () => {
  it('reads a whole one, extra fields ignored', () => {
    const read = parseAgentSync(sync({ future: true, server: { ...server, weather: 'rain' } }));
    expect(read?.report?.server.players).toEqual(server.players);
    expect(read?.report?.server).not.toHaveProperty('weather');
    expect(read?.report?.capabilities).toEqual(['announce', 'kick']);
    expect(read?.faults).toEqual([]);
  });

  it('refuses only a broken envelope', () => {
    for (const bad of [
      null,
      [],
      'hi',
      {},
      sync({ v: 2 }),
      sync({ agent: { version: '1', bootId: 'x', seq: 1 } }),
      sync({ agent: { version: '1', bootId: BOOT, seq: 1.5 } }),
      sync({ agent: undefined }),
    ]) {
      expect(parseAgentSync(bad), JSON.stringify(bad)).toBeNull();
    }
  });

  it('keeps the results when the server, the job or the list of abilities is bad', () => {
    const results = [{ id: COMMAND, status: 'done', message: 'Kicked.' }];
    for (const bad of [
      { server: { ...server, state: 'on fire' } },
      { server: { ...server, players: [{ uuid: 'x', name: 'y' }] } },
      { server: null },
      { job: { commandId: COMMAND, action: 'dance', step: 'countdown' } },
      { job: undefined },
      { capabilities: 'all' },
    ]) {
      const read = parseAgentSync(sync({ ...bad, results }));
      expect(read?.report, JSON.stringify(bad)).toBeNull();
      expect(read?.faults.length).toBeGreaterThan(0);
      expect(read?.results).toEqual(results);
    }
  });

  it('leaves unknown numbers unknown', () => {
    const read = parseAgentSync(
      sync({
        server: {
          ...server,
          tps: null,
          mspt: null,
          memoryGb: null,
          diskFreeGb: null,
          lastBackup: null,
        },
        job: { commandId: null, action: 'backup', step: 'backing_up' },
        capabilities: ['announce', 'fly'],
      }),
    );
    expect(read?.report?.server).toMatchObject({ tps: null, memoryGb: null, lastBackup: null });
    expect(read?.report?.job).toEqual({
      commandId: null,
      action: 'backup',
      step: 'backing_up',
      endsInMs: null,
    });
    expect(read?.report?.capabilities).toEqual(['announce']);
  });

  it('takes a job without its time and a failed backup without a size', () => {
    const job = { commandId: COMMAND, action: 'restart', step: 'saving' };
    for (const given of [job, { ...job, endsInMs: null }]) {
      expect(parseAgentSync(sync({ job: given }))?.report?.job).toEqual({ ...job, endsInMs: null });
    }
    for (const sizeMb of [0, null, undefined]) {
      const lastBackup = { at: 1_798_000_000_000, ok: false, sizeMb };
      const read = parseAgentSync(sync({ server: { ...server, lastBackup } }));
      expect(read?.report?.server.lastBackup).toEqual({ ...lastBackup, sizeMb: sizeMb ?? null });
    }
  });

  it('knows which command is under way even when the rest of the report is no use', () => {
    const job = { commandId: COMMAND, action: 'restart', step: 'countdown', endsInMs: 5 };
    const read = parseAgentSync(sync({ job, server: null }));
    expect(read).toMatchObject({ report: null, jobId: COMMAND });
    expect(parseAgentSync(sync())?.jobId).toBeNull();
    expect(parseAgentSync(sync({ job: { ...job, commandId: null } }))?.jobId).toBeNull();
    expect(parseAgentSync(sync({ job: { ...job, step: 'dancing' } }))?.jobId).toBeNull();
  });

  it('drops one bad result among good ones, and only the message when only that is bad', () => {
    const good = { id: COMMAND, status: 'running', message: null };
    const read = parseAgentSync(
      sync({
        results: [
          good,
          { id: 'nope', status: 'done' },
          { id: COMMAND, status: 'exploded' },
          null,
          { id: COMMAND, status: 'done', message: 'x'.repeat(201) },
          { id: COMMAND, status: 'done', message: 'nul\u0000' },
          { id: COMMAND, status: 'done', message: 'half \ud83d' },
          { id: COMMAND, status: 'done', message: 42 },
          { id: COMMAND, status: 'done' },
          { id: COMMAND, status: 'done', message: ' Told @Moss. ' },
        ],
      }),
    );
    expect(read?.results).toEqual([
      good,
      ...Array.from({ length: 5 }, () => ({ id: COMMAND, status: 'done', message: null })),
      { id: COMMAND, status: 'done', message: 'Told @Moss.' },
    ]);
  });

  it('takes 20 results at most', () => {
    const many = Array.from({ length: 25 }, () => ({ id: COMMAND, status: 'running' }));
    expect(parseAgentSync(sync({ results: many }))?.results).toHaveLength(20);
    expect(parseAgentSync(sync({ results: 'none' }))?.results).toEqual([]);
  });
});

describe('the endpoint', () => {
  const countWrongKey = vi.fn(async () => undefined);
  /** A database that isn't there. */
  const db = {
    $transaction: async () => {
      throw new Error('no database');
    },
  } as unknown as PrismaClient;
  const deps = (over: Partial<AgentEndpointDeps> = {}): AgentEndpointDeps => ({
    db,
    store: () =>
      ({
        mget: async () => [],
        set: async () => 'OK',
      }) as unknown as ReturnType<AgentEndpointDeps['store']>,
    keyHashes: hash(KEY),
    guildId: '1569957462147080303',
    now: () => 1_798_000_000_000,
    countWrongKey,
    ...over,
  });
  const call = (body: string | null, key: string | null = KEY, headers = {}) =>
    new Request('https://thesleepyfroggo.com/api/mc-agent/v1/sync', {
      method: 'POST',
      body,
      headers: { ...(key === null ? {} : { authorization: `Bearer ${key}` }), ...headers },
    });
  beforeEach(() => countWrongKey.mockClear());

  it('is the same empty 404 without the right key', async () => {
    for (const [key, keyHashes, counted] of [
      ['wrong', hash(KEY), 1],
      [null, hash(KEY), 1],
      [KEY, undefined, 0],
      [KEY, 'damaged', 0],
    ] as const) {
      countWrongKey.mockClear();
      const answer = await handleAgentRequest(call('{}', key), deps({ keyHashes }));
      expect(answer.status).toBe(404);
      expect(await answer.text()).toBe('');
      expect(answer.headers.get('cache-control')).toBe('no-store');
      expect(countWrongKey).toHaveBeenCalledTimes(counted);
    }
  });

  it('never counts the right key, and never keeps it waiting', async () => {
    const answer = await handleAgentRequest(call('nonsense'), deps());
    expect(answer.status).toBe(400);
    expect(countWrongKey).not.toHaveBeenCalled();
  });

  it('refuses a body that is too big, broken or not whole', async () => {
    const status = async (request: Request) => (await handleAgentRequest(request, deps())).status;
    expect(await status(call('x'.repeat(65_537)))).toBe(413);
    expect(await status(call(''))).toBe(400);
    expect(await status(call('{"v":1'))).toBe(400);
    expect(await status(call(JSON.stringify(sync({ v: 2 }))))).toBe(400);
    const whole = JSON.stringify(sync());
    expect(await status(call(whole, KEY, { 'content-length': String(whole.length + 9) }))).toBe(
      400,
    );
  });

  it('asks to come back in 10 seconds when a store doesn’t answer', async () => {
    for (const over of [{}, { guildId: null }]) {
      const answer = await handleAgentRequest(call(JSON.stringify(sync())), deps(over));
      expect(answer.status).toBe(503);
      expect(answer.headers.get('retry-after')).toBe('10');
      expect(answer.headers.get('cache-control')).toBe('no-store');
    }
  });

  it('never writes the key or the body to the log', async () => {
    await handleAgentRequest(
      call(JSON.stringify(sync({ server: { ...server, state: 'secret-looking' } }))),
      deps(),
    );
    const logged = JSON.stringify(
      [console.warn, console.error, console.info].flatMap((fn) => vi.mocked(fn).mock.calls),
    );
    expect(logged).toContain('server.state');
    expect(logged).not.toContain(KEY);
    expect(logged).not.toContain('secret-looking');
    expect(logged).not.toContain('FrankBarbs');
  });
});
