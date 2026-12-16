import type { Interaction } from 'discord.js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const barred = vi.hoisted(() => ({ users: new Set<string>(), guilds: new Set<string>() }));
vi.mock('../services/blacklist', () => ({
  isBlacklisted: vi.fn(
    async (guildId: string | null, userId: string) =>
      barred.users.has(userId) || (guildId !== null && barred.guilds.has(guildId)),
  ),
}));

import { dispatchInteraction } from './dispatch';
import type { BotContext } from './context';
import type { ComponentHandler } from './component';

const OWNER = '111111111111111111'; // OWNER_IDS in vitest.setup.ts

function button(userId: string, guildId = 'g1') {
  return {
    isMessageComponent: () => true,
    isModalSubmit: () => false,
    customId: 'poll:vote:p1:0',
    user: { id: userId },
    inGuild: () => true,
    guildId,
    locale: 'en-US',
    reply: vi.fn(async () => undefined),
  };
}

const ctx = { logger: { error: vi.fn() } } as unknown as BotContext;

describe('dispatchInteraction (components and modals)', () => {
  let handler: ReturnType<typeof vi.fn>;
  let handlers: Map<string, ComponentHandler>;

  beforeEach(() => {
    barred.users.clear();
    barred.guilds.clear();
    handler = vi.fn();
    handlers = new Map([['poll', handler as unknown as ComponentHandler]]);
  });

  it('routes a normal click to its handler', async () => {
    const i = button('222');
    await dispatchInteraction(i as unknown as Interaction, ctx, new Map(), handlers);
    expect(handler).toHaveBeenCalledOnce();
  });

  it('blocks a blacklisted user from buttons, like slash commands', async () => {
    barred.users.add('222');
    const i = button('222');
    await dispatchInteraction(i as unknown as Interaction, ctx, new Map(), handlers);
    expect(handler).not.toHaveBeenCalled();
    expect(i.reply).toHaveBeenCalledWith(
      expect.objectContaining({ content: 'You or this server are blocked from using this bot.' }),
    );
  });

  it('blocks everyone in a blacklisted guild', async () => {
    barred.guilds.add('g1');
    const i = button('333');
    await dispatchInteraction(i as unknown as Interaction, ctx, new Map(), handlers);
    expect(handler).not.toHaveBeenCalled();
  });

  it('never blocks the bot owner', async () => {
    barred.users.add(OWNER);
    barred.guilds.add('g1');
    const i = button(OWNER);
    await dispatchInteraction(i as unknown as Interaction, ctx, new Map(), handlers);
    expect(handler).toHaveBeenCalledOnce();
  });
});
