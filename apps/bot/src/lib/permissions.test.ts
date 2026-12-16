import { describe, expect, it } from 'vitest';
import {
  PermissionFlagsBits,
  PermissionsBitField,
  type ChatInputCommandInteraction,
  type GuildMember,
} from 'discord.js';
import { atLeast, canManageChannel, Cooldown, isBotOwner, RequireGuild } from './permissions';

describe('atLeast', () => {
  it('ranks levels correctly', () => {
    expect(atLeast('owner', 'mod')).toBe(true);
    expect(atLeast('admin', 'mod')).toBe(true);
    expect(atLeast('mod', 'mod')).toBe(true);
    expect(atLeast('member', 'mod')).toBe(false);
    expect(atLeast('mod', 'admin')).toBe(false);
  });
});

describe('isBotOwner', () => {
  it('matches the OWNER_IDS from the test env', () => {
    expect(isBotOwner('111111111111111111')).toBe(true);
    expect(isBotOwner('999999999999999999')).toBe(false);
  });
});

describe('RequireGuild', () => {
  it('denies outside a guild and allows inside', async () => {
    const outside = { inGuild: () => false } as unknown as ChatInputCommandInteraction;
    const inside = { inGuild: () => true } as unknown as ChatInputCommandInteraction;
    // ctx is unused by RequireGuild.
    const ctx = {} as never;
    expect((await RequireGuild(outside, ctx)).ok).toBe(false);
    expect((await RequireGuild(inside, ctx)).ok).toBe(true);
  });
});

describe('Cooldown', () => {
  it('blocks a second invocation within the window', async () => {
    const cooldown = Cooldown(60);
    const interaction = {
      commandName: 'ping',
      user: { id: 'user-1' },
    } as unknown as ChatInputCommandInteraction;
    const ctx = {} as never;

    expect((await cooldown(interaction, ctx)).ok).toBe(true);
    const second = await cooldown(interaction, ctx);
    expect(second.ok).toBe(false);
    expect(second.message).toMatch(/try again/i);
  });

  it('tracks cooldowns per user', async () => {
    const cooldown = Cooldown(60);
    const a = { commandName: 'ping', user: { id: 'a' } } as unknown as ChatInputCommandInteraction;
    const b = { commandName: 'ping', user: { id: 'b' } } as unknown as ChatInputCommandInteraction;
    const ctx = {} as never;

    expect((await cooldown(a, ctx)).ok).toBe(true);
    expect((await cooldown(b, ctx)).ok).toBe(true); // different user, not blocked
  });
});

describe('canManageChannel', () => {
  // Permissions resolved for the TARGET channel (overwrites included).
  const channelWhere = (allowed: boolean) => ({
    permissionsFor: () => new PermissionsBitField(allowed ? PermissionFlagsBits.ManageChannels : 0n),
  });
  const member = {} as GuildMember;

  it('checks the target channel, not the one the command was run in', () => {
    expect(canManageChannel(channelWhere(true), member)).toBe(true);
    expect(canManageChannel(channelWhere(false), member)).toBe(false);
  });

  it('denies when Discord can’t resolve permissions there', () => {
    expect(canManageChannel({ permissionsFor: () => null }, member)).toBe(false);
  });
});
