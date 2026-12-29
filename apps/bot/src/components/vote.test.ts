import { PermissionFlagsBits, PermissionsBitField } from 'discord.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  create: vi.fn(async (_args: { data: Record<string, unknown> }) => ({ id: 'v1' })),
  update: vi.fn(async () => undefined),
  delete: vi.fn(async () => undefined),
}));
vi.mock('@refx/database', () => ({ prisma: { poll: db } }));

import vote from './vote';

const MOD_ROLE = 'mod-role';
const { ViewChannel, SendMessages, ModerateMembers } = PermissionFlagsBits;

function submit(
  opts: {
    roles?: string[];
    perms?: bigint[];
    games?: string;
    duration?: string;
    posts?: boolean;
  } = {},
) {
  const send = vi.fn(async (_message: unknown) => {
    if (opts.posts === false) throw new Error('Missing Permissions');
    return { id: 'm1' };
  });
  const reply = vi.fn(
    async (_message: { embeds: { data: { description: string } }[] }) => undefined,
  );
  const editReply = vi.fn(async () => undefined);
  const schedule = vi.fn(async (..._args: unknown[]) => undefined);
  const typed: Record<string, string> = {
    question: 'What next?',
    games: opts.games ?? 'Stardew Valley\nMinecraft',
    duration: opts.duration ?? '2h',
  };
  const interaction = {
    isModalSubmit: () => true,
    inCachedGuild: () => true,
    guildId: 'g1',
    user: { id: 'u1' },
    member: {
      permissions: new PermissionsBitField(opts.perms ?? []),
      roles: { cache: new Map((opts.roles ?? [MOD_ROLE]).map((id) => [id, {}])) },
      isCommunicationDisabled: () => false,
    },
    channel: {
      id: 'c1',
      isThread: () => false,
      permissionsFor: () => new PermissionsBitField([ViewChannel, SendMessages]),
      send,
    },
    fields: { getTextInputValue: (id: string) => typed[id] ?? '' },
    reply,
    deferReply: vi.fn(async () => undefined),
    editReply,
  };
  const ctx = {
    config: {
      getConfig: async (_guild: string, module: string) =>
        module === 'MODERATION'
          ? { modRoleIds: [MOD_ROLE], adminRoleIds: [] }
          : { color: '#a1b563', defaultDurationHours: 0 },
    },
    jobs: { schedule },
    logger: { warn: vi.fn() },
  };
  const run = () =>
    vote.handle(
      interaction as unknown as Parameters<typeof vote.handle>[0],
      { module: 'vote', action: 'create', args: [] },
      ctx as unknown as Parameters<typeof vote.handle>[2],
    );
  return { run, send, reply, editReply, schedule };
}

describe('the /vote start box', () => {
  beforeEach(() => vi.clearAllMocks());

  it('posts the vote and sets its closing time', async () => {
    const { run, send, schedule } = submit();
    await run();
    expect(db.create.mock.calls[0]![0].data).toMatchObject({
      kind: 'vote',
      options: ['Stardew Valley', 'Minecraft'],
      color: '#a1b563',
      createdBy: 'u1',
    });
    expect(send).toHaveBeenCalledOnce();
    expect(schedule).toHaveBeenCalledWith(
      'pollEnd',
      'pollEnd',
      { pollId: 'v1' },
      { delayMs: expect.closeTo(2 * 3_600_000, -4), jobId: 'poll-v1' },
    );
  });

  it('refuses someone without the mod role, even though the box reached them', async () => {
    const { run, send, reply } = submit({ roles: [] });
    await run();
    expect(reply.mock.calls[0]![0].embeds[0]!.data.description).toContain('Only the streamer');
    expect(db.create).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
  });

  it('lets someone with Discord’s own moderation permission in', async () => {
    const { run, send } = submit({ roles: [], perms: [ModerateMembers] });
    await run();
    expect(send).toHaveBeenCalledOnce();
  });

  it('stays open without a timer when no time is given', async () => {
    const { run, schedule } = submit({ duration: ' ' });
    await run();
    expect(db.create.mock.calls[0]![0].data.endsAt).toBeNull();
    expect(schedule).not.toHaveBeenCalled();
  });

  it.each([
    ['one game', { games: 'Minecraft' }],
    ['a time it can’t read', { duration: 'later' }],
    ['more than 14 days', { duration: '15d' }],
  ])('refuses %s, and gives the typed list back', async (_name, typed) => {
    const { run, reply } = submit(typed);
    await run();
    expect(reply.mock.calls[0]![0].embeds[0]!.data.description).toContain('Minecraft');
    expect(db.create).not.toHaveBeenCalled();
  });

  it('leaves no vote behind when it can’t post the message', async () => {
    const { run, schedule } = submit({ posts: false });
    await run();
    expect(db.delete).toHaveBeenCalledWith({ where: { id: 'v1' } });
    expect(schedule).not.toHaveBeenCalled();
  });
});
