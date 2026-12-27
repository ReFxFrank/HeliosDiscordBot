import { beforeEach, describe, expect, it, vi } from 'vitest';
import { twitchChatConfigSchema } from '@refx/shared';

/**
 * The viewer site's gates (which server /c/<channel> and a server id open, if
 * any), and the dashboard card's helpers: the public link and what the
 * broadcaster token allows.
 */

const fake = vi.hoisted(() => ({
  /** channel login → the server it belongs to. */
  owners: new Map<string, string>(),
  /** guild id → its public channel (null = no Hopps, Twitch chat off or no channel). */
  channels: new Map<string, unknown>(),
}));
const findFirst = vi.hoisted(() => vi.fn());
vi.mock('@refx/database', () => ({
  TWITCH_BROADCASTER_ID_PREFIX: 'broadcaster:',
  prisma: { twitchAccount: { findFirst } },
  twitchChannelLogin: (value: unknown) =>
    typeof value === 'string' && /^[a-z0-9_]{3,25}$/i.test(value) ? value.toLowerCase() : null,
  twitchChannelOwner: async (_db: unknown, login: string) => {
    const guildId = fake.owners.get(login);
    return guildId ? { guildId } : null;
  },
}));
vi.mock('./twitch-public-channel', () => ({
  loadPublicChannel: async (guildId: string) => fake.channels.get(guildId) ?? null,
}));

const { loadViewerSite, viewerSiteAccess, viewerSiteAccessFor, viewerSiteByChannel, viewerSiteUrl } =
  await import('./viewer-site');

const A = '111111111111111111';
const B = '222222222222222222';

function channelOf(guildId: string, extra: Record<string, unknown> = {}, rewards: Record<string, unknown>[] = [{}]) {
  const config = twitchChatConfigSchema.parse({
    channel: 'thesleepyfroggo',
    points: { enabled: true, name: 'Ribbits' },
    rewards: {
      viewerSite: true,
      rewards: rewards.map((reward) => ({ id: 'hug', title: 'Hug', command: 'hug', cost: 250, allowWeb: true, ...reward })),
    },
    ...extra,
  });
  return { guild: { id: guildId, name: 'Froggo', icon: null }, config, channel: config.channel };
}

beforeEach(() => {
  fake.owners = new Map([['thesleepyfroggo', A]]);
  fake.channels = new Map([
    [A, channelOf(A)],
    [B, channelOf(B)],
  ]);
});

describe('which site an address opens', () => {
  it('opens the channel owner’s site, whatever case the address uses', async () => {
    expect((await viewerSiteByChannel('TheSleepyFroggo'))?.guild.id).toBe(A);
    expect((await loadViewerSite(A))?.guild.id).toBe(A);
  });

  it('is a 404 for an unknown channel, or a malformed one', async () => {
    expect(await viewerSiteByChannel('nobody_here')).toBeNull();
    expect(await viewerSiteByChannel('../etc')).toBeNull();
  });

  it('is a 404 once the owner’s settings name another channel', async () => {
    fake.channels.set(A, channelOf(A, { channel: 'otherfrog' }));
    expect(await viewerSiteByChannel('thesleepyfroggo')).toBeNull();
  });

  it('is a 404 with the site off, no reward on it, or Points off', async () => {
    fake.channels.set(A, channelOf(A, { rewards: { viewerSite: false, rewards: [] } }));
    expect(await viewerSiteByChannel('thesleepyfroggo')).toBeNull();
    fake.channels.set(A, channelOf(A, {}, [{ allowWeb: false }]));
    expect(await viewerSiteByChannel('thesleepyfroggo')).toBeNull();
    fake.channels.set(A, channelOf(A, {}, [{ enabled: false }]));
    expect(await viewerSiteByChannel('thesleepyfroggo')).toBeNull();
    fake.channels.set(A, channelOf(A, { points: { enabled: false } }, [{ cost: 0 }]));
    expect(await viewerSiteByChannel('thesleepyfroggo')).toBeNull();
    expect(await loadViewerSite(A)).toBeNull();
    // Twitch chat off, or no Hopps in the server.
    fake.channels.delete(A);
    expect(await viewerSiteByChannel('thesleepyfroggo')).toBeNull();
  });

  it('opens the TTS page only with TTS on the website on, and 404s the same way otherwise', async () => {
    const tts = { enabled: true, web: { enabled: true } };
    // TTS on the website, no reward on it: the TTS page opens, the catalogue doesn't.
    fake.channels.set(A, channelOf(A, { tts }, [{ allowWeb: false }]));
    expect((await viewerSiteByChannel('thesleepyfroggo', 'tts'))?.guild.id).toBe(A);
    expect(await viewerSiteByChannel('thesleepyfroggo')).toBeNull();
    expect((await loadViewerSite(A, 'any'))?.guild.id).toBe(A);
    // The website option off, TTS off, or the viewer site off: no TTS page.
    fake.channels.set(A, channelOf(A, { tts: { enabled: true, web: { enabled: false } } }));
    expect(await viewerSiteByChannel('thesleepyfroggo', 'tts')).toBeNull();
    expect((await viewerSiteByChannel('thesleepyfroggo'))?.guild.id).toBe(A);
    fake.channels.set(A, channelOf(A, { tts: { enabled: false, web: { enabled: true } } }));
    expect(await viewerSiteByChannel('thesleepyfroggo', 'tts')).toBeNull();
    const siteOff = channelOf(A, { tts });
    siteOff.config.rewards.viewerSite = false;
    fake.channels.set(A, siteOff);
    expect(await viewerSiteByChannel('thesleepyfroggo', 'tts')).toBeNull();
    expect(await loadViewerSite(A, 'tts')).toBeNull();
    expect(await loadViewerSite(A, 'any')).toBeNull();
  });

  it('opens the mods’ hub with the site switched on, even with no reward or mod tool, and 404s it with the site off', async () => {
    // Nothing on the web and no mod tool: the hub (and so its sign-in) still opens.
    fake.channels.set(A, channelOf(A, {}, [{ allowWeb: false }]));
    expect(await viewerSiteByChannel('thesleepyfroggo')).toBeNull();
    expect((await viewerSiteByChannel('thesleepyfroggo', 'mods'))?.guild.id).toBe(A);
    expect((await loadViewerSite(A, 'any'))?.guild.id).toBe(A);
    // The site switch off: a plain 404, and no sign-in either.
    fake.channels.set(A, channelOf(A, { rewards: { viewerSite: false, rewards: [] }, tts: { enabled: true } }));
    expect(await viewerSiteByChannel('thesleepyfroggo', 'mods')).toBeNull();
    expect(await loadViewerSite(A, 'mods')).toBeNull();
    expect(await loadViewerSite(A, 'any')).toBeNull();
    // Twitch chat off (no public channel): 404.
    fake.channels.delete(A);
    expect(await viewerSiteByChannel('thesleepyfroggo', 'mods')).toBeNull();
    // Only the channel's owner has one.
    expect(await loadViewerSite(B, 'mods')).toBeNull();
  });

  it('opens the frogs, and sign-in for them, on the frog box alone', async () => {
    // Rewards site off and Points off: the frogs (and their sign-in) still open.
    const alone = { rewards: { viewerSite: false, rewards: [] }, points: { enabled: false } };
    fake.channels.set(A, channelOf(A, { ...alone, frogBox: { enabled: true } }));
    expect((await viewerSiteByChannel('thesleepyfroggo', 'frogs'))?.guild.id).toBe(A);
    expect((await loadViewerSite(A, 'any'))?.guild.id).toBe(A);
    expect(await viewerSiteByChannel('thesleepyfroggo')).toBeNull();
    expect(await loadViewerSite(A, 'mods')).toBeNull();
    // The box off, or Twitch chat off: a plain 404, however open the rewards are.
    fake.channels.set(A, channelOf(A));
    expect(await viewerSiteByChannel('thesleepyfroggo', 'frogs')).toBeNull();
    fake.channels.delete(A);
    expect(await viewerSiteByChannel('thesleepyfroggo', 'frogs')).toBeNull();
    // Only the channel's owner has one.
    fake.channels.set(B, channelOf(B, { frogBox: { enabled: true } }));
    expect(await loadViewerSite(B, 'frogs')).toBeNull();
  });

  it('never opens a server that names the channel but doesn’t own it', async () => {
    // B's settings name the same channel, but A holds it: no site for B by id,
    // so sign-in, the state endpoint and Redeem all refuse it.
    expect(await loadViewerSite(B)).toBeNull();
    fake.owners.set('thesleepyfroggo', B);
    expect((await loadViewerSite(B))?.guild.id).toBe(B);
    expect(await loadViewerSite(A)).toBeNull();
    fake.owners.clear();
    expect(await loadViewerSite(B)).toBeNull();
  });
});

describe('the viewer site link', () => {
  it('is built from DASHBOARD_URL, else AUTH_URL, else the request host', () => {
    expect(viewerSiteUrl('thesleepyfroggo', 'x', { DASHBOARD_URL: 'https://thesleepyfroggo.com/' })).toBe(
      'https://thesleepyfroggo.com/c/thesleepyfroggo',
    );
    expect(viewerSiteUrl('thesleepyfroggo', 'x', { AUTH_URL: 'https://thesleepyfroggo.com/path' })).toBe(
      'https://thesleepyfroggo.com/c/thesleepyfroggo',
    );
    expect(viewerSiteUrl('frog_1', 'localhost:3000', {})).toBe('https://localhost:3000/c/frog_1');
    expect(viewerSiteUrl('frog', null, {})).toBeNull();
    expect(viewerSiteUrl('frog', null, { DASHBOARD_URL: 'not a url' })).toBeNull();
  });

  it('is the short address for the homepage channel (HOMEPAGE_CHANNEL)', () => {
    const env = { DASHBOARD_URL: 'https://thesleepyfroggo.com', HOMEPAGE_CHANNEL: 'thesleepyfroggo' };
    expect(viewerSiteUrl('thesleepyfroggo', null, env)).toBe('https://thesleepyfroggo.com/rewards');
    expect(viewerSiteUrl('thesleepyfroggo', null, env, 'tts')).toBe('https://thesleepyfroggo.com/tts');
    expect(viewerSiteUrl('frog_1', null, env)).toBe('https://thesleepyfroggo.com/c/frog_1');
  });
});

describe('what the broadcaster token allows on the site', () => {
  it('needs mods, VIPs and bans readable', () => {
    expect(viewerSiteAccessFor(null)).toBe('missing');
    expect(viewerSiteAccessFor(['moderation:read', 'channel:read:vips'])).toBe('ok');
    expect(
      viewerSiteAccessFor([
        'moderation:read',
        'channel:manage:moderators',
        'channel:manage:vips',
        'moderator:manage:banned_users',
      ]),
    ).toBe('ok');
    // Mods, VIPs and bans readable, but AutoMod can't be asked without moderation:read.
    expect(
      viewerSiteAccessFor(['channel:manage:moderators', 'channel:manage:vips', 'moderator:manage:banned_users']),
    ).toBe('reconnect');
    // Connected before the site's scopes were asked for.
    expect(viewerSiteAccessFor(['channel:manage:redemptions'])).toBe('reconnect');
    expect(viewerSiteAccessFor(['moderation:read'])).toBe('reconnect');
  });

  it('looks only at the broadcaster bound to this server', async () => {
    findFirst.mockResolvedValueOnce({ scopes: ['moderation:read', 'channel:read:vips'] });
    expect(await viewerSiteAccess('g1', 'TheSleepyFroggo')).toBe('ok');
    expect(findFirst).toHaveBeenCalledWith({
      where: {
        id: { startsWith: 'broadcaster:' },
        guildId: 'g1',
        login: { equals: 'TheSleepyFroggo', mode: 'insensitive' },
      },
      select: { scopes: true },
    });
    findFirst.mockResolvedValueOnce(null);
    expect(await viewerSiteAccess('g1', 'thesleepyfroggo')).toBe('missing');
    expect(await viewerSiteAccess('g1', null)).toBe('missing');
  });
});
