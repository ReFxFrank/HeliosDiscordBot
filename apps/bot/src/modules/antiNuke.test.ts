import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Guild } from 'discord.js';
import { antiNukeConfigSchema } from '@refx/shared';
import type { BotContext } from '../framework/context';
import { recordProxiedAction, resetAntiNukeState, tallyAction } from './antiNuke';

beforeEach(() => resetAntiNukeState());

describe('tallyAction', () => {
  it('counts inside the rolling window and trips at the threshold', () => {
    expect(tallyAction('k', 1_000, 60, 3)).toEqual({ count: 1, tripped: false });
    expect(tallyAction('k', 2_000, 60, 3)).toEqual({ count: 2, tripped: false });
    expect(tallyAction('k', 3_000, 60, 3)).toEqual({ count: 3, tripped: true });
  });

  it('forgets actions older than the window', () => {
    tallyAction('k', 0, 10, 2);
    expect(tallyAction('k', 11_000, 10, 2)).toEqual({ count: 1, tripped: false });
  });
});

describe('recordProxiedAction', () => {
  const alertSend = vi.fn(async () => undefined);
  const alertChannel = {
    id: 'alerts',
    isTextBased: () => true,
    isDMBased: () => false,
    send: alertSend,
  };
  const guild = {
    id: 'g1',
    ownerId: 'owner',
    // The moderator isn't fetchable, so the sanction is "alert only" and no
    // database write happens in this unit test.
    members: { fetch: vi.fn(async () => null), me: null },
    channels: { cache: new Map([['alerts', alertChannel]]), fetch: vi.fn() },
  } as unknown as Guild;

  function ctxWith(enabled: boolean, overrides: Record<string, unknown> = {}): BotContext {
    const antiNuke = antiNukeConfigSchema.parse({
      enabled: true,
      banKickThreshold: 3,
      windowSeconds: 60,
      action: 'kick',
      alertChannelId: 'alerts',
      ...overrides,
    });
    return {
      client: { user: { id: 'bot' } },
      logger: { warn: vi.fn() },
      config: {
        isEnabled: vi.fn(async () => enabled),
        getConfig: vi.fn(async () => ({ antiNuke })),
      },
    } as unknown as BotContext;
  }

  it('lets everything through when automod is off', async () => {
    const ctx = ctxWith(false);
    for (let i = 0; i < 10; i++) {
      expect(await recordProxiedAction(guild, 'mod', 'banKick', ctx)).toBe(true);
    }
  });

  it('treats a moderator mass-banning through the bot like a native mass-ban', async () => {
    alertSend.mockClear();
    const ctx = ctxWith(true);
    expect(await recordProxiedAction(guild, 'mod', 'banKick', ctx)).toBe(true);
    expect(await recordProxiedAction(guild, 'mod', 'banKick', ctx)).toBe(true);
    expect(alertSend).not.toHaveBeenCalled();
    // Third in the window reaches the threshold: like a native third ban it
    // still happens, and the moderator is sanctioned and staff alerted.
    expect(await recordProxiedAction(guild, 'mod', 'banKick', ctx)).toBe(true);
    expect(alertSend).toHaveBeenCalledTimes(1);
    // After that, refused for the rest of the window, without a second alert.
    expect(await recordProxiedAction(guild, 'mod', 'banKick', ctx)).toBe(false);
    expect(await recordProxiedAction(guild, 'mod', 'banKick', ctx)).toBe(false);
    expect(alertSend).toHaveBeenCalledTimes(1);
    // Another moderator has their own count.
    expect(await recordProxiedAction(guild, 'other', 'banKick', ctx)).toBe(true);
  });

  it('never counts the server owner or exempt users', async () => {
    const ctx = ctxWith(true, { exemptUserIds: ['trusted'] });
    for (let i = 0; i < 5; i++) {
      expect(await recordProxiedAction(guild, 'owner', 'banKick', ctx)).toBe(true);
      expect(await recordProxiedAction(guild, 'trusted', 'banKick', ctx)).toBe(true);
    }
  });
});
