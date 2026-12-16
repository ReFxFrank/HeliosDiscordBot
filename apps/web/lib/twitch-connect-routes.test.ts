import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The Twitch connect + callback routes: the shared bot account is owner-only,
 * the streamer's broadcaster account stays per-server.
 */

const authMock = vi.fn();
vi.mock('../auth', () => ({ auth: authMock }));
vi.mock('./bot-presence', () => ({ isBotInGuild: async () => true }));
vi.mock('./rate-limit', () => ({ enforceMutationRateLimit: async () => undefined }));

let cookieValue = '';
vi.mock('next/headers', () => ({
  cookies: async () => ({ get: () => (cookieValue ? { value: cookieValue } : undefined) }),
}));

const saveTwitchAccount = vi.fn();
const twitchTokenRequest = vi.fn();
vi.mock('@refx/database', () => ({
  TWITCH_BOT_ACCOUNT_ID: 'bot',
  prisma: { guildModuleConfig: { findUnique: async () => null } },
  saveTwitchAccount,
  twitchTokenRequest,
}));
vi.mock('./audit', () => ({ writeAuditLog: async () => undefined }));
vi.mock('./redis', () => ({ publishConfigUpdate: async () => undefined }));

const connect = await import('../app/api/twitch/connect/route');
const callback = await import('../app/api/twitch/callback/route');

const OWNER = '111111111111111111';
const MOD = '222222222222222222';
const GUILD = '1569957462147080303';
const STATE = 'a'.repeat(48);

const signedIn = (id: string) =>
  authMock.mockResolvedValue({ user: { id }, guilds: [{ id: GUILD, name: 'g', icon: null }] });

beforeEach(() => {
  process.env.OWNER_IDS = OWNER;
  process.env.TWITCH_CLIENT_ID = 'client';
  process.env.TWITCH_CLIENT_SECRET = 'secret';
  process.env.AUTH_URL = 'https://dash.example';
  saveTwitchAccount.mockReset();
  twitchTokenRequest.mockReset();
  cookieValue = '';
});

describe('/api/twitch/connect', () => {
  it('turns a non-owner away from the bot account with a clear notice', async () => {
    signedIn(MOD);
    const res = await connect.GET(
      new Request(`https://dash.example/api/twitch/connect?guild=${GUILD}&role=bot`),
    );
    expect(res.headers.get('location')).toBe(
      `https://dash.example/servers/${GUILD}/twitch?twitch=bot-owner-only`,
    );
  });

  it('defaults a missing role to the bot account, so that is owner-only too', async () => {
    signedIn(MOD);
    const res = await connect.GET(
      new Request(`https://dash.example/api/twitch/connect?guild=${GUILD}`),
    );
    expect(res.headers.get('location')).toContain('twitch=bot-owner-only');
  });

  it('sends the owner on to Twitch for the bot account', async () => {
    signedIn(OWNER);
    const res = await connect.GET(
      new Request(`https://dash.example/api/twitch/connect?guild=${GUILD}&role=bot`),
    );
    expect(res.headers.get('location')).toMatch(/^https:\/\/id\.twitch\.tv\/oauth2\/authorize/);
  });

  it('lets a server manager connect the broadcaster account', async () => {
    signedIn(MOD);
    const res = await connect.GET(
      new Request(`https://dash.example/api/twitch/connect?guild=${GUILD}&role=broadcaster`),
    );
    expect(res.headers.get('location')).toMatch(/^https:\/\/id\.twitch\.tv\/oauth2\/authorize/);
  });
});

describe('/api/twitch/callback', () => {
  it('refuses a non-owner who edited the cookie to role=bot, before touching Twitch', async () => {
    signedIn(MOD);
    cookieValue = `${STATE}.${GUILD}.bot`;
    const res = await callback.GET(
      new Request(`https://dash.example/api/twitch/callback?state=${STATE}&code=x`),
    );
    expect(res.headers.get('location')).toBe(
      `https://dash.example/servers/${GUILD}/twitch?twitch=bot-owner-only`,
    );
    expect(twitchTokenRequest).not.toHaveBeenCalled();
    expect(saveTwitchAccount).not.toHaveBeenCalled();
  });

  it('never puts a tampered server id into the redirect', async () => {
    signedIn(MOD);
    cookieValue = `${STATE}.evil.com.bot`;
    const res = await callback.GET(
      new Request(`https://dash.example/api/twitch/callback?state=${STATE}&code=x`),
    );
    expect(res.headers.get('location')).toBe('https://dash.example/');
    expect(saveTwitchAccount).not.toHaveBeenCalled();
  });
});
