import { createHash, randomUUID } from 'node:crypto';
import { prisma } from '@refx/database';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleAgentRequest, type AgentReply } from './minecraft-agent';
import type { McConsoleLine } from './minecraft-console';
import { answerConsole, loadConsole, type ConsoleStore } from './minecraft-console-store';
import { addCommand } from './minecraft-control-queue';
import { readMcState, type McStore } from './minecraft-control-state';
import type { LinkStore } from './minecraft-link-store';

/**
 * The live console between a pretend agent and a pretend admin's page, with a
 * real Redis (its scripts run there) and a real Postgres. Skipped with
 * VITEST_SKIP_INTEGRATION=1. Every key gets a prefix of its own.
 */

const RUN = process.env.VITEST_SKIP_INTEGRATION !== '1';
const GUILD = `test-console-${Date.now()}-${process.pid}`;
const KEY = 'test-key-not-a-secret';
const HASH = createHash('sha256').update(KEY).digest('hex');
const LINES = 'mc:console:lines';
const WATCHING = 'mc:console:watching';

const line = (n: number, over: Partial<McConsoleLine> = {}) => ({
  n,
  t: 1_798_000_000_000 + n,
  k: 'chat',
  s: `line ${n}`,
  ...over,
});
const lines = (from: number, count: number) =>
  Array.from({ length: count }, (_, i) => line(from + i));
const server = {
  state: 'running',
  stateSince: 1,
  tps: 20,
  mspt: 1,
  maxPlayers: 20,
  players: [],
  memoryGb: null,
  diskFreeGb: null,
  lastBackup: null,
};

describe.runIf(RUN)('the console between the agent and the page (integration)', () => {
  let redis: Redis;
  let boot: string = randomUUID();
  let seq = 0;

  const store = (over: object = {}) =>
    ({
      mget: (...keys: string[]) => redis.mget(...keys),
      set: (key: string, value: string, mode?: 'EX', seconds?: number) =>
        mode && seconds ? redis.set(key, value, mode, seconds) : redis.set(key, value),
      eval: (script: string, count: number, ...args: (string | number)[]) =>
        redis.eval(script, count, ...args),
      ...over,
    }) as unknown as McStore & LinkStore & ConsoleStore;

  /** One request of the pretend agent. */
  const sync = async (over: object = {}, using = store()) => {
    const answer = await handleAgentRequest(
      new Request('https://thesleepyfroggo.com/api/mc-agent/v1/sync', {
        method: 'POST',
        headers: { authorization: `Bearer ${KEY}` },
        body: JSON.stringify({
          v: 1,
          agent: { version: '1.2.0', bootId: boot, seq: ++seq },
          capabilities: ['announce', 'console'],
          server,
          job: null,
          results: [],
          ...over,
        }),
      }),
      {
        db: prisma,
        store: () => using,
        keyHashes: HASH,
        guildId: GUILD,
        now: Date.now,
        countWrongKey: async () => undefined,
      },
    );
    return { status: answer.status, reply: (await answer.json()) as AgentReply };
  };
  const send = async (some: unknown[], more: object = {}) =>
    (await sync({ log: { after: 0, more: false, gap: false, lines: some, ...more } })).reply;
  const look = (after = 0, userId = 'frank') =>
    loadConsole({ db: prisma, store: store(), guildId: GUILD, userId, after });
  const numbers = async (after = 0) => (await look(after)).lines.map(({ n }) => n);

  beforeAll(async () => {
    redis = new Redis(process.env.REDIS_URL ?? '', { keyPrefix: `${GUILD}:` });
    await prisma.guild.create({ data: { id: GUILD } });
  });
  beforeEach(async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
    await redis.del(LINES, WATCHING, 'mc:snapshot', 'mc:lastSeen', 'mc:watching');
    await prisma.minecraftCommand.deleteMany({ where: { guildId: GUILD } });
    boot = randomUUID();
    seq = 0;
  });
  afterAll(async () => {
    const left = await redis.keys(`${GUILD}:*`);
    if (left.length > 0) await redis.del(...left.map((key) => key.slice(GUILD.length + 1)));
    await redis.quit();
    await prisma.guild.deleteMany({ where: { id: GUILD } });
    await prisma.$disconnect();
  });

  it('asks for nothing and stores nothing while nobody looks', async () => {
    const { reply } = await sync({ log: { after: 0, lines: lines(1, 3) } });
    expect(reply).not.toHaveProperty('console');
    expect(reply.nextMs).toBe(10_000);
    expect(await redis.exists(LINES)).toBe(0);
  });

  it('a look asks for the lines from the first one on, every second', async () => {
    expect(await look()).toEqual({ lines: [], last: 0, gap: false, commands: [] });
    const { reply } = await sync();
    expect(reply.console).toEqual({ after: 0 });
    expect(reply.nextMs).toBe(1_000);
    expect((await send(lines(1, 3))).console).toEqual({ after: 3 });
    expect(await look()).toMatchObject({ lines: lines(1, 3), last: 3, gap: false });
    expect(await look(2)).toMatchObject({ lines: [line(3)], last: 3, gap: false });
    expect(await look(3)).toMatchObject({ lines: [], last: 3, gap: false });
  });

  it('ends within 15 seconds after the last look, and the lines go after 10 minutes', async () => {
    await look();
    expect(await redis.ttl(WATCHING)).toBeGreaterThan(13);
    expect(await redis.ttl(WATCHING)).toBeLessThanOrEqual(15);
    // 5 seconds are left of the look, so it was 10 seconds ago.
    await redis.expire(WATCHING, 5);
    await send(lines(1, 2));
    expect(await redis.ttl(LINES)).toBeGreaterThan(585);
    expect(await redis.ttl(LINES)).toBeLessThanOrEqual(590);
    await redis.del(WATCHING); // its time is up
    expect(await send(lines(3, 2))).not.toHaveProperty('console');
    expect(await redis.zcard(LINES)).toBe(2);
    // Opened again: it goes on where it stopped, and nothing is lost.
    await look(2);
    expect(await redis.ttl(LINES)).toBeGreaterThan(595);
    expect((await sync()).reply.console).toEqual({ after: 2 });
    expect((await send(lines(3, 2))).console).toEqual({ after: 4 });
    expect(await numbers(2)).toEqual([3, 4]);
  });

  it('lines twice, in the wrong order, and after a lost answer', async () => {
    await look();
    await send([line(3), line(1), line(2), line(2)]);
    expect(await numbers()).toEqual([1, 2, 3]);
    // The answer got lost: the same again, with more behind it.
    expect((await send(lines(1, 5))).console).toEqual({ after: 5 });
    // An older request that took its time.
    expect((await send(lines(2, 2))).console).toEqual({ after: 5 });
    expect(await numbers()).toEqual([1, 2, 3, 4, 5]);
  });

  it('two syncs at once don’t mix', async () => {
    await look();
    const parts = Array.from({ length: 8 }, (_, i) => lines(1, (i + 1) * 5));
    await Promise.all(parts.map((part) => answerConsole(part as McConsoleLine[], store())));
    expect(await numbers()).toEqual(Array.from({ length: 40 }, (_, i) => i + 1));
  });

  it('more: part after part, 500 kept', async () => {
    await look();
    for (let part = 0; part < 6; part++) {
      const reply = await send(lines(part * 100 + 1, 100), { more: part < 5 });
      expect(reply.console).toEqual({ after: (part + 1) * 100 });
      expect(reply.nextMs).toBe(1_000);
    }
    const all = await numbers();
    expect(all).toHaveLength(500);
    expect([all[0], all.at(-1)]).toEqual([101, 600]);
    // A page that had line 50 missed some, one that had line 101 didn't.
    expect((await look(50)).gap).toBe(true);
    expect((await look(101)).gap).toBe(false);
  });

  it('gap: marked on the first line of that part, also when it’s sent twice', async () => {
    await look();
    await send(lines(1, 2));
    await send(lines(50, 2), { gap: true });
    await send(lines(50, 3), { gap: true });
    const { lines: got, gap } = await look();
    expect(got.map(({ n, gap: mark }) => [n, mark ?? false])).toEqual([
      [1, false],
      [2, false],
      [50, true],
      [51, false],
      [52, false],
    ]);
    expect(gap).toBe(false);
  });

  it('a restart of the helper: the same lines again with the same numbers', async () => {
    await look();
    await send(lines(1, 4));
    boot = randomUUID();
    seq = 0;
    expect((await sync()).reply.console).toEqual({ after: 4 });
    expect((await send(lines(1, 6))).console).toEqual({ after: 6 });
    expect(await numbers()).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('0 lines, and 100 lines of 500 characters', async () => {
    await look();
    expect((await send([])).console).toEqual({ after: 0 });
    const long = lines(1, 100).map((one) => ({ ...one, s: 'x'.repeat(500) }));
    expect((await send(long)).console).toEqual({ after: 100 });
    expect((await look()).lines).toEqual(long);
  });

  it('a bad line among good ones, and what players write comes back as it is', async () => {
    await look();
    const texts = ['<script>alert(1)</script>', '<img src=x onerror=alert(1)>', 'javascript:x'];
    await send([
      ...texts.map((s, i) => line(i + 1, { s })),
      { n: 4, t: 1, k: 'chat', s: 'a\u0000b' },
      { n: 'five' },
      line(6),
    ]);
    const got = (await look()).lines;
    expect(got.map(({ s }) => s)).toEqual([...texts, 'line 6']);
  });

  it('a bad log or events part beside good results', async () => {
    await look();
    const add = () =>
      addCommand(prisma, {
        id: randomUUID(),
        guildId: GUILD,
        userId: 'frank',
        userName: 'Frank',
        admin: true,
        action: 'announce',
        values: { text: 'Hi' },
        agentBusy: false,
      });
    for (const bad of [{ log: 'x' }, { log: { lines: 7 } }, { events: { auto: 'x' } }]) {
      const added = await add();
      if (!added.ok) throw new Error('refused');
      const { id } = added.row;
      const { status, reply } = await sync({ ...bad, results: [{ id, status: 'done' }] });
      expect(status).toBe(200);
      expect(reply.ackResults).toEqual([{ id, status: 'done' }]);
      expect(reply.console).toEqual({ after: 0 });
      expect((await prisma.minecraftCommand.findUnique({ where: { id } }))?.status).toBe('done');
      expect((await readMcState(store())).snapshot?.server.state).toBe('running');
    }
  });

  it('answers normally, without a made-up number, when only this step fails', async () => {
    await look();
    await send(lines(1, 2));
    for (const over of [
      {
        eval: async () => {
          throw new Error('LOADING, the line was: SECRET');
        },
      },
      { eval: () => new Promise(() => undefined) },
      { eval: async () => 'nonsense' },
    ]) {
      const { status, reply } = await sync({ log: { lines: [line(3)] } }, store(over));
      expect(status).toBe(200);
      expect(reply).not.toHaveProperty('console');
      expect(reply.nextMs).toBe(10_000);
    }
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('SECRET');
    expect((await send(lines(3, 1))).console).toEqual({ after: 3 });
    const down = store({
      mget: async () => {
        throw new Error('down');
      },
    });
    expect((await sync({}, down)).status).toBe(503);
  });

  it('two admins at once: the same lines, and each only their own commands', async () => {
    const typed = async (userId: string, command: string) => {
      const added = await addCommand(prisma, {
        id: randomUUID(),
        guildId: GUILD,
        userId,
        userName: userId,
        admin: true,
        action: 'console',
        values: { command },
        agentBusy: false,
      });
      if (!added.ok) throw new Error('refused');
      return added.row.id;
    };
    const stop = await typed('frank', 'stop');
    const list = await typed('alex', 'list');
    await look(0, 'frank');
    await look(0, 'alex');
    const message =
      'Use the Restart or Stop button for that: it warns the players and saves first.';
    const { reply } = await sync();
    expect(reply.commands).toMatchObject([
      { id: stop, action: 'console', args: { command: 'stop' }, by: { discordId: 'frank' } },
      { id: list, action: 'console', args: { command: 'list' } },
    ]);
    await sync({
      results: [
        { id: stop, status: 'refused', message },
        { id: list, status: 'done', message: 'There are 0 players online.' },
      ],
      log: { lines: lines(1, 2) },
    });
    const [frank, alex] = [await look(0, 'frank'), await look(1, 'alex')];
    expect(frank.commands).toEqual([{ id: stop, status: 'refused', message }]);
    expect(alex.commands).toEqual([
      { id: list, status: 'done', message: 'There are 0 players online.' },
    ]);
    expect(frank.lines).toEqual(lines(1, 2));
    expect(alex.lines).toEqual([line(2)]);
    for (let i = 0; i < 12; i++) await typed('frank', `list ${i}`);
    expect((await look()).commands).toHaveLength(10);
  });

  it('@a, quotes, backslashes, emoji and JSON reach the agent unchanged', async () => {
    const command = String.raw`tellraw @a {"text":"it's \"fine\" \\ 🐸","color":"gold"}`;
    await addCommand(prisma, {
      id: randomUUID(),
      guildId: GUILD,
      userId: 'frank',
      userName: 'Frank',
      admin: true,
      action: 'console',
      values: { command },
      agentBusy: false,
    });
    expect((await sync()).reply.commands).toMatchObject([{ args: { command } }]);
  });

  it('the old helper: no new parts, and everything else as before', async () => {
    await look();
    const { status, reply } = await sync({
      agent: { version: '1.1.0', bootId: boot, seq: ++seq },
      capabilities: ['announce', 'restart'],
    });
    expect(status).toBe(200);
    expect(reply.commands).toEqual([]);
    expect((await readMcState(store())).snapshot).toMatchObject({
      capabilities: ['announce', 'restart'],
      events: null,
    });
  });
});
