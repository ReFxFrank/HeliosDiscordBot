import { beforeEach, describe, expect, it, vi } from 'vitest';

const authMock = vi.fn();
vi.mock('../auth', () => ({ auth: authMock }));

const isBotInGuild = vi.fn();
vi.mock('./bot-presence', () => ({ isBotInGuild }));

const enforceMutationRateLimit = vi.fn(async () => undefined);
vi.mock('./rate-limit', () => ({ enforceMutationRateLimit }));

class NotFound extends Error {}
class Redirect extends Error {}
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new NotFound('NEXT_NOT_FOUND');
  },
  redirect: (to: string) => {
    throw new Redirect(to);
  },
}));

const {
  TwitchBotOwnerOnlyError,
  assertCanManage,
  assertCanManageTwitchAccount,
  guardGuildAccess,
} = await import('./auth-guards');

const OWNER = '111111111111111111'; // OWNER_IDS in vitest.setup.ts
const MOD = '222222222222222222';
const GUILD = '1569957462147080303';
const EMPTY_SERVER = '1400000000000000000';

const session = (id: string, guilds = [GUILD, EMPTY_SERVER]) =>
  ({
    user: { id },
    guilds: guilds.map((g) => ({ id: g, name: g, icon: null })),
    expires: '',
  }) as never;

beforeEach(() => {
  process.env.OWNER_IDS = OWNER;
  isBotInGuild.mockReset();
  isBotInGuild.mockImplementation(async (id: string) => id === GUILD);
  enforceMutationRateLimit.mockClear();
});

describe('assertCanManage', () => {
  it('passes for a managed guild the bot is in', async () => {
    await expect(assertCanManage(session(MOD), GUILD)).resolves.toBeUndefined();
    expect(enforceMutationRateLimit).toHaveBeenCalledWith(MOD);
  });

  it('refuses a managed guild the bot isn’t in (e.g. an empty server someone just made)', async () => {
    await expect(assertCanManage(session(MOD), EMPTY_SERVER)).rejects.toThrow(/isn’t in this server/);
  });

  it('refuses a guild the user can’t manage without asking Discord', async () => {
    await expect(assertCanManage(session(MOD, [EMPTY_SERVER]), GUILD)).rejects.toThrow(
      /Manage Server/,
    );
    expect(isBotInGuild).not.toHaveBeenCalled();
  });
});

describe('assertCanManageTwitchAccount', () => {
  it('lets a server manager connect their own broadcaster account', async () => {
    await expect(
      assertCanManageTwitchAccount(session(MOD), GUILD, 'broadcaster'),
    ).resolves.toBeUndefined();
  });

  it('keeps the shared bot account owner-only', async () => {
    await expect(assertCanManageTwitchAccount(session(MOD), GUILD, 'bot')).rejects.toBeInstanceOf(
      TwitchBotOwnerOnlyError,
    );
    await expect(assertCanManageTwitchAccount(session(OWNER), GUILD, 'bot')).resolves.toBeUndefined();
  });

  it('still needs the bot in the guild, even for the owner', async () => {
    await expect(
      assertCanManageTwitchAccount(session(OWNER), EMPTY_SERVER, 'bot'),
    ).rejects.toThrow(/isn’t in this server/);
  });
});

describe('guardGuildAccess', () => {
  it('returns the session for an installed, managed guild', async () => {
    authMock.mockResolvedValue(session(MOD));
    const result = await guardGuildAccess(GUILD);
    expect(result.guilds.map((g) => g.id)).toContain(GUILD);
  });

  it('404s a managed guild the bot isn’t in instead of rendering its dashboard', async () => {
    authMock.mockResolvedValue(session(MOD));
    await expect(guardGuildAccess(EMPTY_SERVER)).rejects.toBeInstanceOf(NotFound);
  });

  it('sends signed-out users and non-managers back to /servers', async () => {
    authMock.mockResolvedValue(null);
    await expect(guardGuildAccess(GUILD)).rejects.toBeInstanceOf(Redirect);
    authMock.mockResolvedValue(session(MOD, [EMPTY_SERVER]));
    await expect(guardGuildAccess(GUILD)).rejects.toBeInstanceOf(Redirect);
  });
});
