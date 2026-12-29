import { QUEUE_NAMES } from '@refx/jobs';
import { prisma, type Prisma } from '@refx/database';
import type { Client } from 'discord.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { handlePollEnd } from '../jobs/handlers/pollEnd';
import { logger } from '../logger';
import { JobService, pollJobId } from '../services/jobs';
import { closeRedis } from '../services/redis';
import { castVote, endPoll } from './polls';

/**
 * Voting and closing, on a real Postgres and Redis (skipped with
 * VITEST_SKIP_INTEGRATION=1). Discord itself is a stand-in.
 */
const RUN = process.env.VITEST_SKIP_INTEGRATION !== '1';
const GUILD = `test-votes-${Date.now()}-${process.pid}`;

const edit = vi.fn(async (_message: { components: unknown[] }) => undefined);
const reply = vi.fn(async (_message: unknown) => undefined);
const channel = {
  isTextBased: () => true,
  isDMBased: () => false,
  messages: { fetch: async () => ({ edit, reply }) },
};
const client = {
  guilds: { cache: new Map([[GUILD, { channels: { cache: new Map([['c1', channel]]) } }]]) },
} as unknown as Client;
const deps = { client, logger };

const start = (data: Partial<Prisma.PollUncheckedCreateInput> = {}) =>
  prisma.poll.create({
    data: {
      guildId: GUILD,
      channelId: 'c1',
      messageId: 'm1',
      kind: 'vote',
      question: 'What next?',
      options: ['Stardew Valley', 'Minecraft'],
      createdBy: 'froggo',
      ...data,
    },
  });
const vote = (pollId: string, userId: string, optionIndex: number, guildId = GUILD) =>
  castVote({ pollId, guildId, userId, optionIndex });

describe.runIf(RUN)('voting and closing (integration)', () => {
  beforeAll(async () => {
    await prisma.guild.create({ data: { id: GUILD, name: 'Votes' } });
  });
  beforeEach(async () => {
    vi.clearAllMocks();
    await prisma.poll.deleteMany({ where: { guildId: GUILD } });
  });
  afterAll(async () => {
    await prisma.guild.delete({ where: { id: GUILD } });
    await prisma.$disconnect();
    await closeRedis();
  });

  it('keeps one vote per person, the last one they tapped', async () => {
    const { id } = await start();
    await vote(id, 'a', 0);
    await Promise.all([vote(id, 'a', 1), vote(id, 'b', 1), vote(id, 'a', 1)]);
    const votes = await prisma.pollVote.findMany({ where: { pollId: id } });
    expect(votes.map((row) => [row.userId, row.optionIndex]).sort()).toEqual([
      ['a', 1],
      ['b', 1],
    ]);
  });

  it('takes no vote once closed, past its time, for another server or a game that isn’t there', async () => {
    const closed = await start({ ended: true });
    const late = await start({ endsAt: new Date(Date.now() - 1000) });
    const open = await start();
    expect(await vote(closed.id, 'a', 0)).toBeNull();
    expect(await vote(late.id, 'a', 0)).toBeNull();
    expect(await vote(open.id, 'a', 0, 'other-server')).toBeNull();
    expect(await vote(open.id, 'a', 2)).toBeNull();
    expect(
      await prisma.pollVote.count({
        where: { poll: { guildId: GUILD, id: { in: [closed.id, late.id, open.id] } } },
      }),
    ).toBe(0);
  });

  it('posts the winner once, even when closed twice at the same moment', async () => {
    const { id } = await start();
    await vote(id, 'a', 1);
    const results = await Promise.all([endPoll(id, deps), endPoll(id, deps)]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(reply).toHaveBeenCalledOnce();
    expect(JSON.stringify(reply.mock.calls[0]![0])).toContain('**Minecraft** wins');
    expect(reply.mock.calls[0]![0]).toMatchObject({ allowedMentions: { parse: [] } });
    expect(edit.mock.calls[0]![0].components).toEqual([]);
  });

  it('counts every vote it accepted while closing', async () => {
    const { id } = await start();
    const voters = Array.from({ length: 30 }, (_, i) => `v${i}`);
    const [accepted, closed] = await Promise.all([
      Promise.all(voters.map((user) => vote(id, user, 0))),
      endPoll(id, deps),
    ]);
    expect(closed!.votes).toHaveLength(accepted.filter(Boolean).length);
  });

  it('leaves a plain /poll without a winner message', async () => {
    const { id } = await start({ kind: 'poll' });
    await endPoll(id, deps);
    expect(edit).toHaveBeenCalledOnce();
    expect(reply).not.toHaveBeenCalled();
  });

  it('after a restart, closes a vote whose time ran out and keeps the timer of one still open', async () => {
    const late = await start({ endsAt: new Date(Date.now() - 1000) });
    const later = await start({ endsAt: new Date(Date.now() + 3_600_000) });

    // Nothing is queued for either: as if Redis had lost the timers.
    const jobs = new JobService(client, logger);
    const closed = new Promise<string>((resolve) => {
      jobs.registerHandler<{ pollId: string }>(QUEUE_NAMES.pollEnd, async (data, ctx) => {
        await handlePollEnd(data, ctx);
        resolve(data.pollId);
      });
    });
    jobs.startWorkers();
    await jobs.reconcilePolls();

    expect(await closed).toBe(late.id);
    expect(await prisma.poll.findUnique({ where: { id: late.id } })).toMatchObject({ ended: true });
    expect(await prisma.poll.findUnique({ where: { id: later.id } })).toMatchObject({
      ended: false,
    });
    await jobs.cancel(QUEUE_NAMES.pollEnd, pollJobId(later.id));
    await jobs.close();
  });
});
