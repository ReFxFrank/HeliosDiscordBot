import { PermissionFlagsBits, PermissionsBitField } from 'discord.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@refx/database', () => ({
  prisma: {
    reminder: {
      findUnique: vi.fn(async () => ({
        id: 'r1',
        guildId: 'g1',
        channelId: 'c1',
        userId: 'u1',
        content: 'stretch',
      })),
      delete: vi.fn(async () => undefined),
    },
  },
}));

import { fireReminder } from './reminders';

const channelSend = vi.fn(async () => ({ id: 'm1' }));
const dmSend = vi.fn(async () => undefined);

function deps(memberPerms: bigint[] | null) {
  const channel = {
    isTextBased: () => true,
    isDMBased: () => false,
    isThread: () => false,
    permissionsFor: () => new PermissionsBitField(memberPerms ?? []),
    send: channelSend,
  };
  const member = memberPerms ? { isCommunicationDisabled: () => false } : null;
  const guild = {
    channels: { cache: new Map([['c1', channel]]), fetch: vi.fn() },
    members: {
      cache: new Map(member ? [['u1', member]] : []),
      fetch: vi.fn(async () => {
        throw new Error('Unknown Member');
      }),
    },
  };
  return {
    client: {
      guilds: { cache: new Map([['g1', guild]]) },
      users: { fetch: vi.fn(async () => ({ send: dmSend })) },
    },
    logger: { warn: vi.fn() },
  } as unknown as Parameters<typeof fireReminder>[1];
}

const { ViewChannel, SendMessages } = PermissionFlagsBits;

describe('fireReminder', () => {
  beforeEach(() => {
    channelSend.mockClear();
    dmSend.mockClear();
  });

  it('posts in the channel when the member can talk there', async () => {
    await fireReminder('r1', deps([ViewChannel, SendMessages]));
    expect(channelSend).toHaveBeenCalledOnce();
    expect(dmSend).not.toHaveBeenCalled();
  });

  it('DMs instead of posting in a channel the member can’t send in (#rules)', async () => {
    await fireReminder('r1', deps([ViewChannel]));
    expect(channelSend).not.toHaveBeenCalled();
    expect(dmSend).toHaveBeenCalledOnce();
  });

  it('DMs a member who has left the server', async () => {
    await fireReminder('r1', deps(null));
    expect(channelSend).not.toHaveBeenCalled();
    expect(dmSend).toHaveBeenCalledOnce();
  });
});
