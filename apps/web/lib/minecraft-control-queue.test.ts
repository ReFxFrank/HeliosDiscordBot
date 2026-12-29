import { randomUUID } from 'node:crypto';
import { prisma } from '@refx/database';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseAgentSync, runAgentSync } from './minecraft-agent';
import type { McAction, McArgs } from './minecraft-control';
import { addCommand, readHistory, type NewCommand } from './minecraft-control-queue';
import { runMcAction } from './minecraft-control-run';
import { linkOf, readMcState, type McStore } from './minecraft-control-state';
import { loadMcView } from './minecraft-control-view';

/**
 * How a command moves (section 3 and 6 of the server control spec), against a
 * real Postgres: a pretend agent calls, a clock is moved by hand, and Redis is
 * a Map. Skipped with VITEST_SKIP_INTEGRATION=1.
 */

vi.mock('./minecraft-stats', () => ({
  getMinecraftView: async () => ({ status: 'online', source: 'feed' }),
}));

const RUN = process.env.VITEST_SKIP_INTEGRATION !== '1';
const suite = RUN ? describe : describe.skip;
const GUILD = `test-mc-${Date.now()}-${process.pid}`;
const SECOND = 1_000;
const MINUTE = 60_000;

let clock = Date.now();
const now = () => clock;

class MapStore implements McStore {
  map = new Map<string, string>();
  down = false;
  async mget(...keys: string[]) {
    if (this.down) throw new Error('down');
    return keys.map((key) => this.map.get(key) ?? null);
  }
  async set(key: string, value: string) {
    if (this.down) throw new Error('down');
    this.map.set(key, value);
    return 'OK';
  }
}
let store = new MapStore();

const UUID = '069a79f4-44e9-4726-a5be-fca90e38aaf5';
const server = {
  state: 'running',
  stateSince: 1_000,
  tps: 20,
  mspt: 1,
  maxPlayers: 20,
  players: [{ uuid: UUID, name: 'Moss' }],
  memoryGb: 1,
  diskFreeGb: 1,
  lastBackup: null,
};

/** The game server's side: one boot, a rising seq. */
class PretendAgent {
  bootId: string = randomUUID();
  seq = 0;
  async sync(over: Record<string, unknown> = {}, seq = ++this.seq) {
    const read = parseAgentSync({
      v: 1,
      agent: { version: 'test', bootId: this.bootId, seq },
      capabilities: ['announce', 'kick', 'backup', 'restart', 'stop', 'start', 'cancel'],
      server,
      job: null,
      results: [],
      ...over,
    });
    if (!read) throw new Error('bad envelope');
    return runAgentSync(read, { db: prisma, store, guildId: GUILD, now });
  }
}
let agent = new PretendAgent();

const ask = (action: McAction, over: Partial<NewCommand> = {}, values: McArgs = {}) =>
  addCommand(
    prisma,
    {
      id: randomUUID(),
      guildId: GUILD,
      userId: 'frank',
      userName: 'Frank',
      admin: true,
      action,
      values,
      agentBusy: false,
      ...over,
    },
    now,
  );
const add = async (action: McAction, over: Partial<NewCommand> = {}, values: McArgs = {}) => {
  const added = await ask(action, over, values);
  if (!added.ok) throw new Error(`refused: ${added.reason}`);
  return added.row.id;
};
const row = (id: string) => prisma.minecraftCommand.findUniqueOrThrow({ where: { id } });
const status = async (id: string) => (await row(id)).status;
const result = (id: string, state: string, message?: string) => ({
  results: [{ id, status: state, message }],
});
const restart = { delayMinutes: 10, playersOk: true, stateSince: 1_000 };

suite('Minecraft commands (integration)', () => {
  beforeAll(async () => {
    await prisma.guild.create({ data: { id: GUILD } });
  });
  beforeEach(async () => {
    await prisma.minecraftCommand.deleteMany({ where: { guildId: GUILD } });
    store = new MapStore();
    agent = new PretendAgent();
    clock = Date.now();
  });
  afterAll(async () => {
    await prisma.dashboardAuditLog.deleteMany({ where: { guildId: GUILD } });
    await prisma.guild.deleteMany({ where: { id: GUILD } });
    await prisma.$disconnect();
  });

  describe('from queued to done', () => {
    it('is saved as sent before it goes out, sent again until taken, then finished', async () => {
      const id = await add('kick', { playerName: 'Moss' }, { uuid: UUID, reason: 'Break' });
      clock += 18 * SECOND;
      const first = await agent.sync();
      expect(first.commands).toEqual([
        {
          id,
          action: 'kick',
          args: { uuid: UUID, name: 'Moss', reason: 'Break' },
          ttlMs: 42_000,
          by: { discordId: 'frank', name: 'Frank' },
        },
      ]);
      expect(first.nextMs).toBe(2_000);
      expect(await status(id)).toBe('sent');
      const { sentAt } = await row(id);

      // The answer got lost: it goes out again, with less time left.
      clock += 2 * SECOND;
      expect((await agent.sync()).commands).toMatchObject([{ id, ttlMs: 40_000 }]);
      expect((await row(id)).sentAt).toEqual(sentAt);

      const last = await agent.sync(result(id, 'done', 'Kicked Moss.'));
      expect(last.ackResults).toEqual([{ id, status: 'done' }]);
      expect(last.commands).toEqual([]);
      expect(last.nextMs).toBe(10_000);
      expect(await row(id)).toMatchObject({ status: 'done', message: 'Kicked Moss.' });
      expect((await row(id)).finishedAt).not.toBeNull();
    });

    it('acknowledges each result with its own status, twice over and out of order', async () => {
      const id = await add('backup');
      await agent.sync();
      const both = {
        results: [
          { id, status: 'running' },
          { id, status: 'done', message: 'Saved.' },
        ],
      };
      expect((await agent.sync(both)).ackResults).toEqual([
        { id, status: 'running' },
        { id, status: 'done' },
      ]);
      // `running` is said again after `done` was saved: acknowledged, and changes nothing.
      for (let i = 0; i < 2; i++) {
        const again = await agent.sync(result(id, 'running'));
        expect(again.ackResults).toEqual([{ id, status: 'running' }]);
        expect(await row(id)).toMatchObject({ status: 'done', message: 'Saved.' });
      }
      await agent.sync(result(id, 'failed', 'Too late.'));
      expect(await row(id)).toMatchObject({ status: 'done', message: 'Saved.' });
    });

    it('acknowledges an id it never heard of', async () => {
      const id = randomUUID();
      expect((await agent.sync(result(id, 'done'))).ackResults).toEqual([{ id, status: 'done' }]);
      expect(await prisma.minecraftCommand.count({ where: { guildId: GUILD } })).toBe(0);
    });
  });

  describe('timeouts', () => {
    it('never delivered in 60 seconds: expired, and not sent any more', async () => {
      const id = await add('announce', {}, { text: 'Hi' });
      clock += 60 * SECOND;
      expect((await readHistory(prisma, GUILD, clock))[0]?.status).toBe('queued');
      clock += 1;
      expect((await agent.sync()).commands).toEqual([]);
      expect(await status(id)).toBe('expired');
    });

    it('delivered and then silence: unknown, 60 seconds after it was sent', async () => {
      const id = await add('announce', {}, { text: 'Hi' });
      clock += 50 * SECOND;
      expect((await agent.sync()).commands).toHaveLength(1);
      clock += 11 * SECOND;
      // Its time is up, so it isn't sent again, but an answer may still be on its way.
      expect((await agent.sync()).commands).toEqual([]);
      expect(await status(id)).toBe('sent');
      clock += 50 * SECOND;
      await agent.sync();
      expect(await status(id)).toBe('unknown');
    });

    it('a late result replaces expired and unknown, a late running too', async () => {
      for (const sent of [false, true]) {
        const id = await add('announce', {}, { text: `Hi ${sent}` });
        if (sent) await agent.sync();
        clock += 61 * SECOND;
        await readHistory(prisma, GUILD, clock);
        expect(await status(id)).toBe(sent ? 'unknown' : 'expired');
        await agent.sync(result(id, 'running'));
        expect(await row(id)).toMatchObject({ status: 'running', finishedAt: null });
        await agent.sync(result(id, 'done'));
        expect(await status(id)).toBe('done');
      }
    });

    it('results count before the timeouts do', async () => {
      const id = await add('announce', {}, { text: 'Hi' });
      await agent.sync();
      clock += 5 * MINUTE;
      await agent.sync(result(id, 'done'));
      expect(await status(id)).toBe('done');
    });

    it('a 10-minute countdown and the restart after it stay running while the agent talks', async () => {
      const id = await add('restart', {}, restart);
      await agent.sync();
      await agent.sync(result(id, 'running'));
      const job = { commandId: id, action: 'restart', step: 'countdown', endsInMs: 600_000 };
      for (let minute = 0; minute < 20; minute++) {
        clock += MINUTE;
        await agent.sync({ job });
        expect(await status(id)).toBe('running');
      }
      clock += 15 * MINUTE;
      await readHistory(prisma, GUILD, clock);
      expect(await status(id)).toBe('running');
      clock += 1;
      await readHistory(prisma, GUILD, clock);
      expect(await status(id)).toBe('unknown');
    });

    it('stays running on the job alone, when the rest of the report is no use', async () => {
      const id = await add('restart', {}, restart);
      await agent.sync(result(id, 'running'));
      const job = { commandId: id, action: 'restart', step: 'starting' };
      for (let i = 0; i < 4; i++) {
        clock += 5 * MINUTE;
        await agent.sync({ job, server: null });
      }
      expect(await status(id)).toBe('running');
    });

    it('an agent restart in the middle: a new boot counts from 1 and finishes the job', async () => {
      const id = await add('backup');
      agent.seq = 500;
      await agent.sync();
      await agent.sync(result(id, 'running'));
      agent = new PretendAgent();
      const reply = await agent.sync(result(id, 'unknown', 'The agent restarted.'));
      expect(agent.seq).toBe(1);
      expect(reply.ackResults).toEqual([{ id, status: 'unknown' }]);
      expect(await row(id)).toMatchObject({ status: 'unknown', message: 'The agent restarted.' });
      await agent.sync(result(id, 'done'));
      expect(await status(id)).toBe('done');
    });
  });

  describe('what the snapshot is good for', () => {
    it('an old request again: results count, the snapshot and commands don’t', async () => {
      await agent.sync({}, 5);
      const { snapshot } = await readMcState(store);
      const id = await add('announce', {}, { text: 'Hi' });
      clock += 3 * SECOND;
      const replay = await agent.sync({ server: { ...server, tps: 3 }, ...result(id, 'done') }, 5);
      expect(replay.commands).toEqual([]);
      expect(await status(id)).toBe('done');
      expect((await readMcState(store)).snapshot).toEqual(snapshot);
      const next = await add('announce', {}, { text: 'Again' });
      expect((await agent.sync({}, 4)).commands).toEqual([]);
      expect((await agent.sync({}, 6)).commands).toMatchObject([{ id: next }]);
    });

    it('a bad report: results and commands still work, the old snapshot keeps its time', async () => {
      await agent.sync();
      const before = await readMcState(store);
      const id = await add('announce', {}, { text: 'Hi' });
      clock += 5 * SECOND;
      const reply = await agent.sync({ server: { state: 'melted' } });
      expect(reply.commands).toMatchObject([{ id }]);
      const after = await readMcState(store);
      expect(after.snapshot).toEqual(before.snapshot);
      expect(after.lastSeenAt).toBe(clock);
      expect(linkOf(after, clock)).toBe('live');
      clock += 26 * SECOND;
      await agent.sync({ job: 'what' });
      expect(linkOf(await readMcState(store), clock)).toBe('garbled');
    });

    it('asks to be called more often while somebody is looking', async () => {
      expect((await agent.sync()).nextMs).toBe(10_000);
      const view = await loadMcView({ db: prisma, store, guildId: GUILD, admin: true, now });
      expect(view).toMatchObject({ link: 'live', publicStatus: null });
      expect((await agent.sync()).nextMs).toBe(2_000);
    });

    it('says when there is no contact, never was, or Redis is down', async () => {
      const link = async () => loadMcView({ db: prisma, store, guildId: GUILD, admin: true, now });
      expect(await link()).toMatchObject({ link: 'never', snapshot: null, history: [] });
      await agent.sync();
      clock += 30 * SECOND;
      expect((await link()).link).toBe('live');
      clock += 1;
      expect(await link()).toMatchObject({ link: 'offline', publicStatus: 'online' });
      store.down = true;
      expect(await link()).toMatchObject({ link: 'unreadable', snapshot: null, history: [] });
    });

    it('changes nothing when Redis doesn’t answer', async () => {
      const id = await add('announce', {}, { text: 'Hi' });
      store.down = true;
      await expect(agent.sync(result(id, 'done'))).rejects.toThrow('Redis');
      expect(await status(id)).toBe('queued');
    });
  });

  describe('adding one', () => {
    it('two people pressing at once: one gets through', async () => {
      const presses = await Promise.all([
        ask('restart', { userId: 'a' }, restart),
        ask('stop', { userId: 'b' }, restart),
        ask('backup', { userId: 'c' }),
      ]);
      expect(presses.filter((press) => press.ok)).toHaveLength(1);
      expect(presses.filter((press) => !press.ok && press.reason === 'busy')).toHaveLength(2);
    });

    it('the same id twice is one command, and with anything else in it none', async () => {
      const id = randomUUID();
      const kick = { id, playerName: 'Moss' };
      const values = { uuid: UUID, reason: 'Break' };
      const both = await Promise.all([ask('kick', kick, values), ask('kick', kick, values)]);
      expect(both.map((press) => press.ok && press.created).sort()).toEqual([false, true]);
      for (const other of [
        ask('kick', kick, { ...values, reason: 'Other' }),
        ask('kick', { ...kick, userId: 'moss' }, values),
        ask('ban', kick, values),
      ]) {
        expect(await other).toMatchObject({ ok: false, reason: 'id_used' });
      }
      expect(await prisma.minecraftCommand.count({ where: { guildId: GUILD } })).toBe(1);
    });

    it('expired, unknown and finished ones never block, the agent’s own work does', async () => {
      const first = await add('backup');
      expect(await ask('restart', {}, restart)).toMatchObject({ reason: 'busy' });
      clock += 61 * SECOND;
      const second = await add('restart', {}, restart);
      expect(await status(first)).toBe('expired');
      await agent.sync();
      clock += 61 * SECOND;
      const third = await add('restart', {}, restart);
      expect(await status(second)).toBe('unknown');
      await agent.sync(result(third, 'done'));
      expect(await ask('stop', { agentBusy: true }, restart)).toMatchObject({ reason: 'busy' });
      // Short actions don't wait for it.
      expect(await ask('announce', { agentBusy: true }, { text: 'Soon' })).toMatchObject({
        ok: true,
      });
      expect(await ask('cancel', { agentBusy: true }, { commandId: third })).toMatchObject({
        ok: true,
      });
    });

    it('three restarts or stops in 30 minutes, refused and expired ones not counted', async () => {
      const finish = async (action: McAction, state: string) => {
        const id = await add(action, {}, restart);
        await agent.sync();
        await agent.sync(result(id, state));
      };
      await finish('restart', 'refused');
      await add('restart', {}, restart);
      clock += 61 * SECOND; // never delivered
      await finish('restart', 'done');
      await finish('stop', 'failed');
      await finish('restart', 'done');
      expect(await ask('restart', { userId: 'someone else' }, restart)).toMatchObject({
        reason: 'limit',
      });
      expect(await ask('stop', {}, restart)).toMatchObject({ reason: 'limit' });
      // It must always be possible to switch it back on.
      expect(await ask('start')).toMatchObject({ ok: true });
      clock += 30 * MINUTE;
      expect(await ask('restart', {}, restart)).toMatchObject({ ok: true });
    });

    it('20 actions a person in 10 minutes, but always start and cancel', async () => {
      for (let i = 0; i < 20; i++) await add('announce', {}, { text: `Hi ${i}` });
      expect(await ask('announce', {}, { text: 'One more' })).toMatchObject({ reason: 'limit' });
      expect(await ask('cancel', {}, { commandId: randomUUID() })).toMatchObject({ ok: true });
      expect(await ask('start')).toMatchObject({ ok: true });
      expect(await ask('announce', { userId: 'moss' }, { text: 'Hi' })).toMatchObject({ ok: true });
      clock += 10 * MINUTE;
      expect(await ask('announce', {}, { text: 'Later' })).toMatchObject({ ok: true });
    });

    it('60 console commands in 10 minutes, counted by themselves', async () => {
      for (let i = 0; i < 20; i++) await add('event_stop', {}, { event: 'all' });
      expect(await ask('event_auto', {}, { on: true })).toMatchObject({ reason: 'limit' });
      for (let i = 0; i < 60; i++) await add('console', {}, { command: `list ${i}` });
      expect(await ask('console', {}, { command: 'list' })).toMatchObject({ reason: 'limit' });
      expect(await ask('console', { userId: 'moss' }, { command: 'list' })).toMatchObject({
        ok: true,
      });
      // And the other way round: typing uses up nothing of the 20.
      for (let i = 0; i < 30; i++) {
        await add('console', { userId: 'fern' }, { command: `list ${i}` });
      }
      expect(await ask('announce', { userId: 'fern' }, { text: 'Hi' })).toMatchObject({ ok: true });
      clock += 10 * MINUTE;
      expect(await ask('console', {}, { command: 'list' })).toMatchObject({ ok: true });
    });

    it('events and the console are not the one long action, and don’t wait for it', async () => {
      await add('backup');
      const busy = { agentBusy: true };
      expect(await ask('console', busy, { command: 'list' })).toMatchObject({ ok: true });
      expect(await ask('event_start', busy, { event: 'xp', minutes: 0 })).toMatchObject({
        ok: true,
      });
      await prisma.minecraftCommand.deleteMany({ where: { guildId: GUILD, action: 'backup' } });
      expect(await ask('restart', {}, restart)).toMatchObject({ ok: true });
    });

    it('one backup an hour, for admins one every 10 minutes', async () => {
      const backup = async (admin: boolean) => {
        const press = await ask('backup', { admin, userId: admin ? 'frank' : 'moss' });
        if (press.ok) await agent.sync(result(press.row.id, 'done'));
        return press.ok ? 'ok' : press.reason;
      };
      expect(await backup(false)).toBe('ok');
      clock += 9 * MINUTE;
      expect(await backup(true)).toBe('limit');
      clock += MINUTE;
      expect(await backup(false)).toBe('limit');
      expect(await backup(true)).toBe('ok');
      clock += 59 * MINUTE;
      expect(await backup(false)).toBe('limit');
      clock += MINUTE;
      expect(await backup(false)).toBe('ok');
    });

    it('refused and expired backups don’t count toward that hour, the others do', async () => {
      const moss = { admin: false, userId: 'moss' };
      const refused = await add('backup', moss);
      await agent.sync(result(refused, 'refused', 'The world generator is running.'));
      await add('backup', moss);
      clock += 61 * SECOND; // never delivered
      const failed = await add('backup', moss);
      await agent.sync(result(failed, 'failed'));
      expect(await ask('backup', moss)).toMatchObject({ ok: false, reason: 'limit' });
    });

    it('writes down 10 refusals a person, however many come at once', async () => {
      const press = (userId: string) =>
        runMcAction(
          { action: 'start', id: randomUUID() },
          { userId, name: 'Moss', admin: false },
          { db: prisma, store, guildId: GUILD, now },
        );
      const answers = await Promise.all(Array.from({ length: 30 }, () => press('moss')));
      expect(answers.every((answer) => !answer.ok && answer.reason === 'forbidden')).toBe(true);
      await press('someone else');
      const written = (userId: string) =>
        prisma.dashboardAuditLog.count({ where: { guildId: GUILD, userId } });
      expect(await written('moss')).toBe(10);
      expect(await written('someone else')).toBe(1);
    });

    it('console commands never reach the history, and push nothing out of it', async () => {
      const kept = await add('announce', {}, { text: 'Still here' });
      for (let i = 0; i < 25; i++) {
        clock += 1;
        const id = await add('console', {}, { command: `say secret ${i}` });
        await agent.sync(result(id, 'done', `secret answer ${i}`));
      }
      const history = await readHistory(prisma, GUILD, clock);
      expect(history.map((item) => item.id)).toEqual([kept]);
      for (const admin of [true, false]) {
        const view = await loadMcView({ db: prisma, store, guildId: GUILD, admin, now });
        expect(JSON.stringify(view)).not.toContain('secret');
      }
    });

    it('forgets commands after 90 days and shows the last 20', async () => {
      const old = await add('announce', {}, { text: 'Old' });
      clock += 90 * 24 * 60 * MINUTE + 1;
      for (let i = 0; i < 21; i++) await add('announce', { userId: `u${i}` }, { text: `${i}` });
      expect(await prisma.minecraftCommand.findUnique({ where: { id: old } })).toBeNull();
      const history = await readHistory(prisma, GUILD, clock);
      expect(history).toHaveLength(20);
    });
  });
});
