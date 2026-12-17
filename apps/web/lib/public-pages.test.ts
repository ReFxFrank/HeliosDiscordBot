import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The homepage channel's short addresses: which server they show, when a
 * long address redirects to them, and when either is a 404.
 */

const owners = vi.hoisted(() => ({ map: new Map<string, string>(), fail: false, calls: 0 }));
vi.mock('@refx/database', () => ({
  prisma: {},
  twitchChannelOwner: async (_db: unknown, login: string) => {
    owners.calls += 1;
    if (owners.fail) throw new Error('database down');
    const guildId = owners.map.get(login);
    return guildId ? { guildId, via: 'first' } : null;
  },
}));

const {
  PUBLIC_HOME_TTL_MS,
  forgetPublicHome,
  linkHome,
  publicCanonical,
  publicRouteAction,
  resolveChannelRoute,
  resolveGuildRoute,
  resolvePublicHome,
  routeChannel,
  shortPathWithQuery,
} = await import('./public-pages');

const HOME = '1569957462147080303';
const OTHER = '222222222222222222';
const home = { channel: 'thesleepyfroggo', guildId: HOME };

/** What a page loader returns for a server: its guild and the channel its settings name. */
const shown = (guildId: string, channel: string) => ({ guild: { id: guildId }, channel });

beforeEach(() => {
  forgetPublicHome();
  owners.map = new Map([['thesleepyfroggo', HOME]]);
  owners.fail = false;
  owners.calls = 0;
  process.env.HOMEPAGE_CHANNEL = 'thesleepyfroggo';
});
afterEach(() => {
  delete process.env.HOMEPAGE_CHANNEL;
});

describe('publicRouteAction', () => {
  it('redirects the homepage channel’s long address and renders its short one', () => {
    const page = { guildId: HOME, channel: 'thesleepyfroggo' };
    expect(publicRouteAction('long', page, home)).toBe('redirect');
    expect(publicRouteAction('short', page, home)).toBe('render');
    expect(publicRouteAction('long', { ...page, channel: 'TheSleepyFroggo' }, home)).toBe('redirect');
  });

  it('leaves every other server’s long address alone', () => {
    expect(publicRouteAction('long', { guildId: OTHER, channel: 'frog_1' }, home)).toBe('render');
    expect(publicRouteAction('long', { guildId: HOME, channel: 'thesleepyfroggo' }, null)).toBe('render');
    // Another server that merely names the homepage channel: not the homepage's.
    expect(publicRouteAction('long', { guildId: OTHER, channel: 'thesleepyfroggo' }, home)).toBe('render');
    // The homepage's server now naming another channel: its pages are that channel's.
    expect(publicRouteAction('long', { guildId: HOME, channel: 'frog_1' }, home)).toBe('render');
  });

  it('404s a short address that isn’t the homepage’s, and anything with nothing to show', () => {
    expect(publicRouteAction('short', { guildId: HOME, channel: 'thesleepyfroggo' }, null)).toBe('not-found');
    expect(publicRouteAction('short', { guildId: HOME, channel: 'frog_1' }, home)).toBe('not-found');
    expect(publicRouteAction('short', { guildId: OTHER, channel: 'thesleepyfroggo' }, home)).toBe('not-found');
    expect(publicRouteAction('short', null, home)).toBe('not-found');
    expect(publicRouteAction('long', null, home)).toBe('not-found');
  });
});

describe('resolvePublicHome', () => {
  it('finds the server the homepage channel belongs to, and remembers it for a while', async () => {
    const lookup = vi.fn(async () => HOME);
    expect(await resolvePublicHome('thesleepyfroggo', lookup, 1_000)).toEqual(home);
    expect(await resolvePublicHome('thesleepyfroggo', lookup, 1_000 + PUBLIC_HOME_TTL_MS - 1)).toEqual(home);
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(await resolvePublicHome('thesleepyfroggo', lookup, 1_000 + PUBLIC_HOME_TTL_MS)).toEqual(home);
    expect(lookup).toHaveBeenCalledTimes(2);
  });

  it('is null without a homepage channel or a server holding it', async () => {
    expect(await resolvePublicHome(null, async () => HOME)).toBeNull();
    expect(await resolvePublicHome('nobodyhere', async () => null)).toBeNull();
  });

  it('throws on a failed lookup and doesn’t remember it', async () => {
    await expect(
      resolvePublicHome('thesleepyfroggo', async () => {
        throw new Error('down');
      }, 1_000),
    ).rejects.toThrow('down');
    expect(await resolvePublicHome('thesleepyfroggo', async () => HOME, 1_001)).toEqual(home);
  });
});

describe('linkHome', () => {
  it('hands out the homepage channel only to the server it belongs to', async () => {
    expect(await linkHome(HOME)).toBe('thesleepyfroggo');
    expect(await linkHome(OTHER)).toBeNull();
  });

  it('is null with no homepage channel, and never throws', async () => {
    delete process.env.HOMEPAGE_CHANNEL;
    expect(await linkHome(HOME)).toBeNull();
    process.env.HOMEPAGE_CHANNEL = 'thesleepyfroggo';
    owners.fail = true;
    expect(await linkHome(HOME)).toBeNull();
  });
});

describe('resolveGuildRoute (commands, emotes, leaderboard)', () => {
  const pages = new Map([
    [HOME, shown(HOME, 'thesleepyfroggo')],
    [OTHER, shown(OTHER, 'frog_1')],
  ]);
  const load = vi.fn(async (guildId: string) => pages.get(guildId) ?? null);

  it('shows the homepage channel’s server on the short address', async () => {
    const result = await resolveGuildRoute({ kind: 'short' }, load);
    expect(result).toEqual({ data: pages.get(HOME), action: 'render' });
    expect(load).toHaveBeenLastCalledWith(HOME);
  });

  it('redirects that server’s long address and serves the others as before', async () => {
    expect((await resolveGuildRoute({ kind: 'long', guildId: HOME }, load))?.action).toBe('redirect');
    expect(await resolveGuildRoute({ kind: 'long', guildId: OTHER }, load)).toEqual({
      data: pages.get(OTHER),
      action: 'render',
    });
    expect(await resolveGuildRoute({ kind: 'long', guildId: '333333333333333333' }, load)).toBeNull();
  });

  it('404s the short address without a homepage channel, an owner, or its page', async () => {
    delete process.env.HOMEPAGE_CHANNEL;
    expect(await resolveGuildRoute({ kind: 'short' }, load)).toBeNull();
    // Long addresses then never redirect.
    expect((await resolveGuildRoute({ kind: 'long', guildId: HOME }, load))?.action).toBe('render');

    process.env.HOMEPAGE_CHANNEL = 'nobodyhere';
    expect(await resolveGuildRoute({ kind: 'short' }, load)).toBeNull();

    process.env.HOMEPAGE_CHANNEL = 'thesleepyfroggo';
    forgetPublicHome();
    expect(await resolveGuildRoute({ kind: 'short' }, async () => null)).toBeNull();
    // The owner's settings name another channel now.
    expect(await resolveGuildRoute({ kind: 'short' }, async () => shown(HOME, 'frog_1'))).toBeNull();
  });

  it('a failed owner lookup errors the short address but only skips the redirect on a long one', async () => {
    owners.fail = true;
    await expect(resolveGuildRoute({ kind: 'short' }, load)).rejects.toThrow('database down');
    expect((await resolveGuildRoute({ kind: 'long', guildId: HOME }, load))?.action).toBe('render');
  });
});

describe('resolveChannelRoute (the viewer site)', () => {
  const sites = new Map([
    ['thesleepyfroggo', shown(HOME, 'thesleepyfroggo')],
    ['frog_1', shown(OTHER, 'frog_1')],
  ]);
  const load = vi.fn(async (channel: string) => sites.get(channel) ?? null);

  it('shows the homepage channel’s site on the short address, with no owner lookup of its own', async () => {
    expect(await resolveChannelRoute({ kind: 'short' }, load)).toEqual({
      data: sites.get('thesleepyfroggo'),
      action: 'render',
    });
    expect(load).toHaveBeenLastCalledWith('thesleepyfroggo');
    expect(owners.calls).toBe(0);
  });

  it('redirects /c/<homepage channel> and serves every other channel as before', async () => {
    expect((await resolveChannelRoute({ kind: 'long', channel: 'thesleepyfroggo' }, load))?.action).toBe(
      'redirect',
    );
    expect((await resolveChannelRoute({ kind: 'long', channel: 'frog_1' }, load))?.action).toBe('render');
    expect(await resolveChannelRoute({ kind: 'long', channel: 'closed' }, load)).toBeNull();
  });

  it('404s the short address without a homepage channel or an open site', async () => {
    delete process.env.HOMEPAGE_CHANNEL;
    expect(await resolveChannelRoute({ kind: 'short' }, load)).toBeNull();
    expect((await resolveChannelRoute({ kind: 'long', channel: 'thesleepyfroggo' }, load))?.action).toBe(
      'render',
    );
    process.env.HOMEPAGE_CHANNEL = 'thesleepyfroggo';
    expect(await resolveChannelRoute({ kind: 'short' }, async () => null)).toBeNull();
  });

  it('names the channel a route is for', () => {
    expect(routeChannel({ kind: 'long', channel: 'frog_1' })).toBe('frog_1');
    expect(routeChannel({ kind: 'short' })).toBe('thesleepyfroggo');
    delete process.env.HOMEPAGE_CHANNEL;
    expect(routeChannel({ kind: 'short' })).toBeNull();
  });
});

describe('shortPathWithQuery', () => {
  it('keeps the query string of the old address', () => {
    expect(shortPathWithQuery('commands')).toBe('/commands');
    expect(shortPathWithQuery('leaderboard', { sort: 'watch' })).toBe('/leaderboard?sort=watch');
    expect(shortPathWithQuery('rewards', { signin: 'expired', x: ['1', '2'], gone: undefined })).toBe(
      '/rewards?signin=expired&x=1&x=2',
    );
    expect(shortPathWithQuery('me', {})).toBe('/rewards/me');
    expect(shortPathWithQuery('tts', { q: 'a b&c' })).toBe('/tts?q=a+b%26c');
    // /c/<homepage channel>/mods → /mods, a sign-in's note kept.
    expect(shortPathWithQuery('mods', { signin: 'cancelled' })).toBe('/mods?signin=cancelled');
  });
});

describe('publicCanonical', () => {
  it('is the full address when the site’s origin is known', () => {
    expect(publicCanonical('/commands', 'https://thesleepyfroggo.com')).toEqual({
      alternates: { canonical: 'https://thesleepyfroggo.com/commands' },
    });
    expect(publicCanonical('/commands', null)).toEqual({});
  });
});
