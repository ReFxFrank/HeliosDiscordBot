import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AuditLogEvent,
  type ChatInputCommandInteraction,
  type Client,
  type GuildAuditLogsEntry,
} from 'discord.js';
import { prisma } from '@refx/database';
import { QUEUE_NAMES, QUEUE_PREFIX, type TempActionExpireJob } from '@refx/jobs';
import { Queue } from 'bullmq';

// Own Redis database, set before the bot's Redis module reads the URL: other
// test files run workers on the same queue and would take these jobs.
vi.hoisted(() => {
  const url = new URL(process.env.REDIS_URL ?? 'redis://localhost:6379');
  url.pathname = '/9';
  process.env.REDIS_URL = url.href;
});

import type { BotContext } from '../../framework/context';
import ban from '../../commands/moderation/ban';
import unban from '../../commands/moderation/unban';
import { closeTempBansReplacedByHand } from '../../events/guildAuditLogEntryCreate';
import { createModerationCase } from '../../lib/cases';
import { logger } from '../../logger';
import { JobService, tempBanJobId } from '../../services/jobs';
import { bullConnection, closeRedis } from '../../services/redis';
import { handleTempActionExpire } from './tempActionExpire';

const RUN = process.env.VITEST_SKIP_INTEGRATION !== '1';
const suite = RUN ? describe : describe.skip;

const USER = '200000000000000001';
const MOD = '200000000000000002';
const HOUR = 3_600_000;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

let run = 0;

/**
 * A pretend Discord (just the set of banned users) with the real commands,
 * database, queue and worker on top, so each test asks the only question that
 * matters: is this person still banned?
 */
function makeWorld() {
  const guildId = `test-guild-tempban-${Date.now()}-${run++}`;
  const banned = new Set<string>();
  const rest = {
    delete: vi.fn(async (route: string) => {
      banned.delete(route.split('/').at(-1)!);
    }),
    put: vi.fn(async (route: string) => {
      banned.add(route.split('/').at(-1)!);
    }),
  };
  const client = {
    user: { id: 'bot' },
    rest,
    guilds: { cache: new Map([[guildId, {}]]) },
  } as unknown as Client;
  const jobs = new JobService(client, logger);
  jobs.registerHandler(QUEUE_NAMES.tempActionExpire, handleTempActionExpire);
  const ctx = {
    client,
    logger,
    prisma,
    jobs,
    config: {
      isEnabled: async () => false,
      getConfig: async () => ({ immuneRoleIds: [], dmOnAction: false, modLogChannelId: null }),
    },
  } as unknown as BotContext;

  const guild = {
    id: guildId,
    ownerId: 'owner',
    name: 'Test',
    members: {
      fetch: async () => Promise.reject(new Error('Unknown Member')),
      ban: async (id: string) => void banned.add(id),
    },
    bans: { remove: async (id: string) => void banned.delete(id) },
  };
  const editReply = vi.fn(async () => undefined);
  const interaction = (options: Record<string, string>): ChatInputCommandInteraction =>
    ({
      inCachedGuild: () => true,
      guildId,
      guild,
      user: { id: MOD, tag: 'mod' },
      member: {},
      options: {
        getUser: () => ({ id: USER, tag: 'target', send: async () => undefined }),
        getString: (name: string) => options[name] ?? null,
        getInteger: () => null,
      },
      reply: async () => undefined,
      deferReply: async () => undefined,
      editReply,
    }) as unknown as ChatInputCommandInteraction;

  return {
    guildId,
    banned,
    rest,
    jobs,
    editReply,
    jobCtx: { client, prisma, logger, jobs },
    ban: (duration?: string) => ban.execute(interaction(duration ? { duration } : {}), ctx),
    unban: () => unban.execute(interaction({ user_id: USER }), ctx),
    cases: () =>
      prisma.moderationCase.findMany({ where: { guildId }, orderBy: { caseNumber: 'asc' } }),
    /** A row as the old code left it: nothing older was closed. */
    oldRow: async (type: 'BAN' | 'TEMPBAN', expiresInMs?: number) => {
      banned.add(USER);
      const row = await createModerationCase({
        guildId,
        type,
        targetId: USER,
        moderatorId: MOD,
        expiresAt: expiresInMs === undefined ? null : new Date(Date.now() + expiresInMs),
      });
      await prisma.moderationCase.updateMany({ where: { guildId }, data: { active: true } });
      return row;
    },
  };
}

suite('temp-ban expiry (integration)', () => {
  let world: ReturnType<typeof makeWorld>;
  let queue: Queue<TempActionExpireJob>;

  beforeEach(async () => {
    world = makeWorld();
    queue = new Queue(QUEUE_NAMES.tempActionExpire, {
      connection: bullConnection,
      prefix: QUEUE_PREFIX,
    });
    await queue.obliterate({ force: true });
  });
  afterEach(async () => {
    await world.jobs.close();
    await queue.close();
    await prisma.guild.deleteMany({ where: { id: world.guildId } });
  });
  afterAll(async () => {
    await closeRedis();
    await prisma.$disconnect();
  });

  it('lifts a normal temp-ban on time and records it once', async () => {
    world.jobs.startWorkers();
    await world.ban('1s');
    expect(world.banned.has(USER)).toBe(true);
    await vi.waitFor(() => expect(world.banned.has(USER)).toBe(false), { timeout: 5_000 });
    await vi.waitFor(async () =>
      expect((await world.cases()).map((c) => [c.type, c.active])).toEqual([
        ['TEMPBAN', false],
        ['UNBAN', true],
      ]),
    );
  });

  it('keeps a permanent ban that followed a temp-ban', async () => {
    world.jobs.startWorkers();
    await world.ban('2s');
    await world.ban();
    await sleep(3_000);
    expect(world.banned.has(USER)).toBe(true);
  });

  it('keeps a longer temp-ban that followed a shorter one', async () => {
    world.jobs.startWorkers();
    await world.ban('2s');
    await world.ban('1h');
    await sleep(3_000);
    expect(world.banned.has(USER)).toBe(true);
    const timer = await queue.getJob(tempBanJobId(world.guildId, USER));
    expect(timer?.opts.delay).toBeGreaterThan(HOUR - 10_000);
  });

  it('ignores the first timer if it still fires after a longer temp-ban', async () => {
    const first = await world.oldRow('TEMPBAN', -1_000);
    await world.oldRow('TEMPBAN', HOUR);
    await handleTempActionExpire(
      { type: 'UNBAN', guildId: world.guildId, userId: USER, caseId: first.id },
      world.jobCtx,
    );
    expect(world.banned.has(USER)).toBe(true);
    // ...and the longer one is still going to end on time.
    const timer = await queue.getJob(tempBanJobId(world.guildId, USER));
    expect(timer?.opts.delay).toBeGreaterThan(HOUR - 10_000);
  });

  it('keeps a longer temp-ban after a restart once the shorter one has run out', async () => {
    // Both rows are still active, as they are in databases from before the fix.
    await world.oldRow('TEMPBAN', -60_000);
    const longer = await world.oldRow('TEMPBAN', HOUR);
    world.jobs.startWorkers();
    await sleep(500); // connected and waiting, so an overdue job starts at once
    await world.jobs.reconcile();
    await sleep(1_000);
    expect(world.banned.has(USER)).toBe(true);
    const timer = await queue.getJob(tempBanJobId(world.guildId, USER));
    expect(timer?.data.caseId).toBe(longer.id);
  });

  it('keeps a permanent ban after a restart, with an old row and an old timer left over', async () => {
    const temp = await world.oldRow('TEMPBAN', -60_000);
    await world.oldRow('BAN');
    world.jobs.startWorkers();
    await world.jobs.reconcile();
    await world.jobs.scheduleTempAction(
      { type: 'UNBAN', guildId: world.guildId, userId: USER, caseId: temp.id },
      0,
      tempBanJobId(world.guildId, USER),
    );
    await sleep(1_000);
    expect(world.banned.has(USER)).toBe(true);
  });

  it('still lifts a temp-ban that ran out while the bot was offline', async () => {
    await world.oldRow('TEMPBAN', -60_000);
    world.jobs.startWorkers();
    await world.jobs.reconcile();
    await vi.waitFor(() => expect(world.banned.has(USER)).toBe(false), { timeout: 5_000 });
  });

  it('checks again on a retry, so a ban made in between stays', async () => {
    const temp = await world.oldRow('TEMPBAN', -1_000);
    const job: TempActionExpireJob = {
      type: 'UNBAN',
      guildId: world.guildId,
      userId: USER,
      caseId: temp.id,
    };
    world.rest.delete.mockRejectedValueOnce(new Error('503'));
    await expect(handleTempActionExpire(job, world.jobCtx)).rejects.toThrow('503');
    await world.ban();
    await handleTempActionExpire(job, world.jobCtx);
    expect(world.banned.has(USER)).toBe(true);
  });

  it('does not touch the ban again when the same expiry runs twice', async () => {
    const temp = await world.oldRow('TEMPBAN', -1_000);
    const job: TempActionExpireJob = {
      type: 'UNBAN',
      guildId: world.guildId,
      userId: USER,
      caseId: temp.id,
    };
    await Promise.all([
      handleTempActionExpire(job, world.jobCtx),
      handleTempActionExpire(job, world.jobCtx),
    ]);
    world.banned.add(USER); // banned by hand afterwards
    await handleTempActionExpire(job, world.jobCtx);
    expect(world.banned.has(USER)).toBe(true);
    expect((await world.cases()).filter((c) => c.type === 'UNBAN')).toHaveLength(1);
  });

  it.each([undefined, '1h'])(
    'puts back a ban made while the old one was being lifted (duration: %s)',
    async (duration) => {
      const temp = await world.oldRow('TEMPBAN', -1_000);
      world.rest.delete.mockImplementationOnce(async () => {
        await world.ban(duration);
        world.banned.delete(USER); // our delete reaches Discord last
      });
      await handleTempActionExpire(
        { type: 'UNBAN', guildId: world.guildId, userId: USER, caseId: temp.id },
        world.jobCtx,
      );
      expect(world.banned.has(USER)).toBe(true);
      const newest = (await world.cases()).at(-1);
      expect(newest).toMatchObject({ type: duration ? 'TEMPBAN' : 'BAN', active: true });
    },
  );

  it('arms the new timer even while the old one is running', async () => {
    await world.oldRow('TEMPBAN', -1_000);
    let release = (): void => undefined;
    const started = new Promise<void>((resolve) => {
      world.rest.delete.mockImplementationOnce(async () => {
        resolve();
        await new Promise<void>((r) => (release = r));
      });
    });
    world.jobs.startWorkers();
    await world.jobs.reconcile();
    await started;
    await world.ban('1h');
    release();
    await vi.waitFor(async () => expect(await queue.getActiveCount()).toBe(0), { timeout: 5_000 });
    expect(await queue.getDelayedCount()).toBe(1);
  });

  it.each([undefined, '1h'])(
    '/ban answers without waiting for Redis (duration: %s)',
    async (duration) => {
      // With Redis down, queue calls neither finish nor fail until it is back.
      const stuck = () => new Promise<never>(() => undefined);
      const schedule = vi.spyOn(world.jobs, 'scheduleTempAction').mockImplementation(stuck);
      vi.spyOn(world.jobs, 'cancelTempAction').mockImplementation(stuck);
      void world.ban(duration);
      await vi.waitFor(() => expect(world.editReply).toHaveBeenCalledTimes(1), { timeout: 2_000 });
      expect(world.banned.has(USER)).toBe(true);
      // A temp-ban still asks for its timer; it is set once Redis is back.
      expect(schedule).toHaveBeenCalledTimes(duration ? 1 : 0);
    },
  );

  it('/unban ends the temp-ban, so a later ban by hand is left alone', async () => {
    world.jobs.startWorkers();
    await world.ban('2s');
    await world.unban();
    world.banned.add(USER);
    await sleep(3_000);
    expect(world.banned.has(USER)).toBe(true);
  });

  // Every automatic ban (warn escalation, automod, raid, anti-nuke) records its
  // case this way, without touching timers.
  it('keeps an automatic ban that followed a temp-ban', async () => {
    world.jobs.startWorkers();
    await world.ban('2s');
    await createModerationCase({
      guildId: world.guildId,
      type: 'BAN',
      targetId: USER,
      moderatorId: 'bot',
    });
    await sleep(3_000);
    expect(world.banned.has(USER)).toBe(true);
  });

  it('leaves other people and other case types alone', async () => {
    await world.ban('1h');
    for (const [type, targetId] of [
      ['WARN', USER],
      ['NOTE', USER],
      ['BAN', 'someone-else'],
    ] as const) {
      await createModerationCase({ guildId: world.guildId, type, targetId, moderatorId: MOD });
    }
    expect((await world.cases())[0]).toMatchObject({ type: 'TEMPBAN', active: true });
  });

  describe('bans and unbans made outside the bot', () => {
    const entry = (action: AuditLogEvent, executorId: string, atMs: number): GuildAuditLogsEntry =>
      ({
        action,
        executorId,
        targetId: USER,
        createdAt: new Date(atMs),
      }) as unknown as GuildAuditLogsEntry;

    it.each([AuditLogEvent.MemberBanAdd, AuditLogEvent.MemberBanRemove])(
      'end our earlier temp-ban (audit action %s)',
      async (action) => {
        const temp = await world.oldRow('TEMPBAN', -1_000);
        await closeTempBansReplacedByHand(
          entry(action, MOD, Date.now() + 1_000),
          world.guildId,
          'bot',
        );
        await handleTempActionExpire(
          { type: 'UNBAN', guildId: world.guildId, userId: USER, caseId: temp.id },
          world.jobCtx,
        );
        expect(world.banned.has(USER)).toBe(true);
      },
    );

    it.each([
      ['our own entry', AuditLogEvent.MemberBanAdd, 'bot', 1_000],
      ['an entry from before the temp-ban', AuditLogEvent.MemberBanRemove, MOD, -60_000],
      ['an unrelated entry', AuditLogEvent.MemberKick, MOD, 1_000],
    ])('%s changes nothing', async (_name, action, executor, offset) => {
      await world.oldRow('TEMPBAN', HOUR);
      await closeTempBansReplacedByHand(
        entry(action, executor, Date.now() + offset),
        world.guildId,
        'bot',
      );
      expect((await world.cases())[0]!.active).toBe(true);
    });
  });
});
