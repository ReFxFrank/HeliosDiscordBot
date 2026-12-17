import { beforeEach, describe, expect, it, vi } from 'vitest';
import { twitchChatConfigSchema } from '@refx/shared';

/**
 * The dashboard's Frog Deck actions: Manage Server on every press (and the
 * dashboard's mutation limit, answered kindly), only saved buttons by id,
 * the editor's Test checked with the same rules, and the status poll for
 * manageable servers only.
 */

const GUILD = '1569957462147080303';
const config = twitchChatConfigSchema.parse({
  deck: {
    buttons: [
      {
        id: 'deck-end',
        label: 'End Stream',
        icon: 'power',
        color: 'pink',
        action: { type: 'stream', mode: 'stop' },
      },
    ],
  },
});

const fake = vi.hoisted(() => ({
  manageable: ['1569957462147080303'] as string[],
  canManage: 'yes' as 'yes' | 'limited' | 'no' | 'nobot' | 'broken',
  signedIn: true,
  config: null as unknown,
}));

const { RateLimitError } = vi.hoisted(() => ({
  RateLimitError: class RateLimitError extends Error {},
}));
vi.mock('./rate-limit', () => ({ RateLimitError }));
const assertCanManage = vi.hoisted(() =>
  vi.fn(async () => {
    if (fake.canManage === 'limited') throw new RateLimitError('slow');
    if (fake.canManage === 'no')
      throw new Error('Forbidden: you do not have Manage Server on this guild.');
    if (fake.canManage === 'nobot')
      throw new Error('Forbidden: the bot isn’t in this server. Invite it first.');
    if (fake.canManage === 'broken') throw new Error('redis down');
  }),
);
vi.mock('./auth-guards', () => ({
  requireSession: vi.fn(async () => {
    if (!fake.signedIn) throw new Error('Unauthorized');
    return { user: { id: '42' } };
  }),
  assertCanManage,
  getManageableGuilds: () => fake.manageable.map((id) => ({ id })),
}));
const runDeckPress = vi.hoisted(() =>
  vi.fn(async (..._args: unknown[]) => ({ ok: true, message: 'Sent to OBS.' })),
);
vi.mock('./frog-deck-press', () => ({
  runDeckPress,
  loadDeckConfig: async () => fake.config,
  prismaDeckDeps: { readStatus: async () => ({ vts: 'connected' }) },
}));

const { deckPress, deckStatus, deckTest } = await import('./frog-deck-actions');

beforeEach(() => {
  fake.manageable = [GUILD];
  fake.canManage = 'yes';
  fake.signedIn = true;
  fake.config = config;
  vi.clearAllMocks();
});

describe('deckPress', () => {
  it('checks Manage Server, then presses the saved button as this user', async () => {
    expect(await deckPress(GUILD, 'deck-end', { confirm: true })).toEqual({
      ok: true,
      message: 'Sent to OBS.',
    });
    expect(assertCanManage).toHaveBeenCalledWith({ user: { id: '42' } }, GUILD);
    expect(runDeckPress).toHaveBeenCalledWith(
      expect.objectContaining({
        action: { type: 'stream', mode: 'stop' },
        buttonId: 'deck-end',
        confirm: true,
        who: { kind: 'dashboard', userId: '42' },
      }),
      expect.anything(),
    );
  });

  it('refuses unsaved buttons', async () => {
    expect(await deckPress(GUILD, 'deck-new', {})).toMatchObject({ ok: false, reason: 'gone' });
    expect(runDeckPress).not.toHaveBeenCalled();
  });

  it('answers the mutation limit and every refusal with its own reason, never a throw', async () => {
    fake.canManage = 'limited';
    expect(await deckPress(GUILD, 'deck-end', {})).toMatchObject({
      ok: false,
      reason: 'rate_limited',
    });
    fake.canManage = 'no';
    expect(await deckPress(GUILD, 'deck-end', {})).toEqual({
      ok: false,
      reason: 'forbidden',
      message: 'You need Manage Server on this server to use the deck.',
    });
    expect(await deckTest(GUILD, { type: 'scene', scene: 'BRB' })).toMatchObject({
      reason: 'forbidden',
    });
    fake.canManage = 'nobot';
    expect(await deckPress(GUILD, 'deck-end', {})).toMatchObject({
      ok: false,
      reason: 'unavailable',
      message: expect.stringMatching(/bot isn’t in this server/),
    });
    fake.canManage = 'broken';
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await deckPress(GUILD, 'deck-end', {})).toMatchObject({ ok: false, reason: 'error' });
    error.mockRestore();
    fake.canManage = 'yes';
    fake.signedIn = false;
    expect(await deckPress(GUILD, 'deck-end', {})).toMatchObject({ ok: false, reason: 'signin' });
    expect(runDeckPress).not.toHaveBeenCalled();
  });
});

describe('deckTest', () => {
  it('checks the action with the saved rules first', async () => {
    expect(await deckTest(GUILD, { type: 'scene', scene: '' })).toMatchObject({
      ok: false,
      reason: 'invalid',
    });
    expect(await deckTest(GUILD, { type: 'CallVendorRequest' })).toMatchObject({
      ok: false,
      reason: 'invalid',
    });
    expect(runDeckPress).not.toHaveBeenCalled();
    expect(await deckTest(GUILD, { type: 'scene', scene: 'BRB' })).toMatchObject({ ok: true });
    expect(runDeckPress).toHaveBeenCalledWith(
      expect.objectContaining({
        action: { type: 'scene', scene: 'BRB' },
        label: 'Test',
        buttonId: null,
      }),
      expect.anything(),
    );
  });
});

describe('deckStatus', () => {
  it('only answers for servers this user manages', async () => {
    expect(await deckStatus(GUILD)).toEqual({ status: { vts: 'connected' } });
    expect(await deckStatus('1111111111111111111')).toEqual({ status: null });
  });
});
