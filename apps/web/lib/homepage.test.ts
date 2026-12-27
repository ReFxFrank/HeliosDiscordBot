import { afterEach, describe, expect, it, vi } from 'vitest';
import { twitchChatConfigSchema } from '@refx/shared';
import { resetTwitchAvatarCache } from './twitch-avatars';
import { resetChannelInfoCache } from './twitch-channel-info';
import {
  MIN_CLIPS,
  channelExtras,
  homepageChannel,
  pondPages,
  resolveHomepage,
  siteOrigin,
  type HomepageDb,
  type HomepageView,
} from './homepage';
import { NO_CARDS } from './homepage-cards';
import { readFileSync } from 'node:fs';
import {
  HOMEPAGE_APPLE_ICON,
  HOMEPAGE_CARD,
  HOMEPAGE_FAVICON,
  homepageDescription,
  homepageMetadata,
  twitterHandle,
} from './homepage-metadata';
import { FROG_SVG } from './homepage-frog';

const GUILD = '1569957462147080303';

function db(rows: {
  owner?: string | null;
  config?: unknown;
  enabled?: boolean;
  fail?: boolean;
}): HomepageDb {
  return {
    ownerOf: vi.fn(async () => {
      if (rows.fail) throw new Error('database down');
      return rows.owner === undefined ? GUILD : rows.owner;
    }),
    settings: vi.fn(async () =>
      rows.config === undefined ? null : { config: rows.config, enabled: rows.enabled ?? true },
    ),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('homepageChannel', () => {
  it('reads HOMEPAGE_CHANNEL like the Twitch settings read a channel', () => {
    expect(homepageChannel({ HOMEPAGE_CHANNEL: 'TheSleepyFroggo' })).toBe('thesleepyfroggo');
    expect(homepageChannel({ HOMEPAGE_CHANNEL: 'https://www.twitch.tv/thesleepyfroggo/' })).toBe(
      'thesleepyfroggo',
    );
    expect(homepageChannel({ HOMEPAGE_CHANNEL: '@thesleepyfroggo' })).toBe('thesleepyfroggo');
  });

  it('is null (so "/" keeps opening the dashboard) when unset or not a login', () => {
    expect(homepageChannel({})).toBeNull();
    expect(homepageChannel({ HOMEPAGE_CHANNEL: '' })).toBeNull();
    expect(homepageChannel({ HOMEPAGE_CHANNEL: 'no spaces allowed' })).toBeNull();
    expect(homepageChannel({ HOMEPAGE_CHANNEL: 'ab' })).toBeNull();
  });

  it('takes the canonical origin from DASHBOARD_URL, then AUTH_URL', () => {
    expect(siteOrigin({ DASHBOARD_URL: 'https://thesleepyfroggo.com/servers' })).toBe(
      'https://thesleepyfroggo.com',
    );
    expect(siteOrigin({ AUTH_URL: 'http://localhost:3000' })).toBe('http://localhost:3000');
    expect(siteOrigin({ DASHBOARD_URL: 'not a url' })).toBeNull();
    expect(siteOrigin({})).toBeNull();
  });
});

describe('resolveHomepage', () => {
  it('finds the server holding the channel and its homepage settings', async () => {
    const source = await resolveHomepage(
      'thesleepyfroggo',
      db({ config: { channel: 'thesleepyfroggo', homepage: { tagline: 'Hi tadpoles' } } }),
      false,
    );
    expect(source?.guildId).toBe(GUILD);
    expect(source?.homepage.tagline).toBe('Hi tadpoles');
    expect(source?.homepage.discord.name).toBe('Ribbit Retreat');
    expect(source?.pages.map((p) => p.key)).toEqual(['commands', 'emotes']);
    // The homepage's pages are at their short addresses.
    expect(source?.pages.map((p) => p.href)).toEqual(['/commands', '/emotes']);
  });

  it('gives the top bar its Mods button exactly when the mods’ hub opens', async () => {
    const site = { channel: 'thesleepyfroggo', rewards: { viewerSite: true } };
    // The hub's own gate, whatever VIEWER_SITE_ENABLED says (it only adds cards).
    expect((await resolveHomepage('thesleepyfroggo', db({ config: site }), false))?.modsHref).toBe('/mods');
    expect(
      (await resolveHomepage('thesleepyfroggo', db({ config: { ...site, rewards: { viewerSite: false } } }), true))
        ?.modsHref,
    ).toBeNull();
    // Twitch off for the server, no settings yet, or the database down: no button.
    expect((await resolveHomepage('thesleepyfroggo', db({ config: site, enabled: false }), false))?.modsHref).toBeNull();
    expect((await resolveHomepage('thesleepyfroggo', db({}), false))?.modsHref).toBeNull();
    expect((await resolveHomepage('thesleepyfroggo', db({ fail: true }), false))?.modsHref).toBeNull();
  });

  it('is null when no server holds the channel', async () => {
    expect(await resolveHomepage('thesleepyfroggo', db({ owner: null }), false)).toBeNull();
  });

  it('still serves the page, without the pond page links, when Twitch is off there', async () => {
    const source = await resolveHomepage(
      'thesleepyfroggo',
      db({
        config: { channel: 'thesleepyfroggo', homepage: { tagline: 'Paused bot, same site' } },
        enabled: false,
      }),
      false,
    );
    expect(source?.guildId).toBe(GUILD);
    expect(source?.homepage.tagline).toBe('Paused bot, same site');
    expect(source?.pages).toEqual([]);
  });

  it('serves the default page when the server has no Twitch settings yet', async () => {
    const source = await resolveHomepage('thesleepyfroggo', db({}), false);
    expect(source?.guildId).toBe(GUILD);
    expect(source?.homepage.schedule).toHaveLength(7);
    expect(source?.pages).toEqual([]);
  });

  it('is null when the owning server’s settings name another channel', async () => {
    expect(
      await resolveHomepage('thesleepyfroggo', db({ config: { channel: 'someoneelse' } }), false),
    ).toBeNull();
  });

  it('still serves the default page (not the sign-in) when the database fails', async () => {
    const source = await resolveHomepage('thesleepyfroggo', db({ fail: true }), false);
    expect(source).not.toBeNull();
    expect(source?.guildId).toBeNull();
    expect(source?.pages).toEqual([]);
    expect(source?.homepage.schedule).toHaveLength(7);
  });

  it('serves the default page when the database is slower than its budget', async () => {
    const slow: HomepageDb = {
      ownerOf: () => new Promise(() => undefined),
      settings: async () => null,
    };
    const source = await resolveHomepage('thesleepyfroggo', slow, false, 20);
    expect(source?.guildId).toBeNull();
    expect(source?.homepage.schedule).toHaveLength(7);
  });

  it('keeps the homepage section of settings that no longer parse as a whole', async () => {
    const broken = {
      channel: 'thesleepyfroggo',
      commands: [
        { id: 'a', name: 'dup', response: 'one' },
        { id: 'b', name: 'dup', response: 'two' },
      ],
      homepage: { tagline: 'Still here' },
    };
    expect(twitchChatConfigSchema.safeParse(broken).success).toBe(false);
    const source = await resolveHomepage('thesleepyfroggo', db({ config: broken }), false);
    expect(source?.homepage.tagline).toBe('Still here');
    expect(source?.pages).toEqual([]);
  });
});

describe('pondPages', () => {
  const config = (input: unknown) => twitchChatConfigSchema.parse(input);

  it('links only the public pages that are switched on', () => {
    const off = pondPages(
      GUILD,
      'thesleepyfroggo',
      config({ defaults: { emotes: { enabled: false, permission: 'everyone' } } }),
      false,
    );
    expect(off.map((p) => p.key)).toEqual(['commands']);
    const on = pondPages(
      GUILD,
      'thesleepyfroggo',
      config({
        points: { enabled: true, name: 'Ribbits' },
        defaults: { emotes: { enabled: true, permission: 'everyone' } },
      }),
      false,
    );
    expect(on.map((p) => p.key)).toEqual(['leaderboard', 'commands', 'emotes']);
    // The homepage's own channel: the short addresses.
    expect(on.map((p) => p.href)).toEqual(['/leaderboard', '/commands', '/emotes']);
    expect(on[0]?.description).toContain('Ribbits');
  });

  it('keeps the long addresses when the channel is not the homepage channel', () => {
    const on = pondPages(
      GUILD,
      'thesleepyfroggo',
      config({
        points: { enabled: true, name: 'Ribbits' },
        rewards: { enabled: true },
        defaults: { emotes: { enabled: true, permission: 'everyone' } },
      }),
      true,
      null,
    );
    expect(on.map((p) => p.href)).toEqual([
      '/c/thesleepyfroggo',
      `/leaderboard/${GUILD}/twitch`,
      `/commands/${GUILD}`,
      `/emotes/${GUILD}`,
    ]);
  });

  it('adds the viewer rewards site only when the instance switches it on', () => {
    const rewards = config({
      points: { enabled: true, name: 'Ribbits' },
      rewards: { enabled: true },
    });
    expect(pondPages(GUILD, 'thesleepyfroggo', rewards, false).some((p) => p.key === 'rewards')).toBe(
      false,
    );
    const on = pondPages(GUILD, 'thesleepyfroggo', rewards, true);
    expect(on[0]).toMatchObject({ key: 'rewards', href: '/rewards' });
    // Rewards switched off on the server: still nothing to link to.
    expect(
      pondPages(
        GUILD,
        'thesleepyfroggo',
        config({ points: { enabled: true }, rewards: { enabled: false } }),
        true,
      ).some(
        (p) => p.key === 'rewards',
      ),
    ).toBe(false);
  });

  it('adds the TTS page when TTS on the website is open, after the rewards', () => {
    const tts = config({
      channel: 'thesleepyfroggo',
      points: { enabled: true, name: 'Ribbits' },
      rewards: { enabled: true, viewerSite: true },
      tts: { enabled: true, web: { enabled: true } },
    });
    const on = pondPages(GUILD, 'thesleepyfroggo', tts, true);
    expect(on.slice(0, 2).map((p) => p.key)).toEqual(['rewards', 'tts']);
    expect(on[1]).toMatchObject({ href: '/tts', title: 'Pond TTS' });
    expect(on[1]?.description).toContain('Ribbits');
    // Not without the instance's viewer site, nor with the website option off.
    expect(pondPages(GUILD, 'thesleepyfroggo', tts, false).some((p) => p.key === 'tts')).toBe(false);
    const off = config({ ...tts, tts: { enabled: true, web: { enabled: false } } });
    expect(pondPages(GUILD, 'thesleepyfroggo', off, true).some((p) => p.key === 'tts')).toBe(false);
  });

  it('adds the frogs while the frog box is on, with or without the viewer site', () => {
    const frogs = config({ channel: 'thesleepyfroggo', frogBox: { enabled: true } });
    for (const site of [true, false]) {
      expect(
        pondPages(GUILD, 'thesleepyfroggo', frogs, site).find((p) => p.key === 'frogs'),
      ).toMatchObject({ href: '/frogs', title: 'Frog collection' });
    }
    const off = config({ channel: 'thesleepyfroggo' });
    expect(pondPages(GUILD, 'thesleepyfroggo', off, true).some((p) => p.key === 'frogs')).toBe(
      false,
    );
  });
});

describe('channelExtras (Twitch failures never break the page)', () => {
  it('falls back to the login, no avatar, unknown live state and no clips', async () => {
    vi.stubEnv('TWITCH_CLIENT_ID', 'client-id');
    vi.stubEnv('TWITCH_CLIENT_SECRET', 'client-secret');
    resetTwitchAvatarCache();
    resetChannelInfoCache();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('network down');
      }),
    );
    expect(await channelExtras('thesleepyfroggo', true, Date.now())).toEqual({
      displayName: 'thesleepyfroggo',
      avatar: null,
      banner: null,
      live: { status: 'unknown' },
      clips: [],
    });
  });

  it('hides clips until there are enough to fill the row', async () => {
    vi.stubEnv('TWITCH_CLIENT_ID', 'client-id');
    vi.stubEnv('TWITCH_CLIENT_SECRET', 'client-secret');
    resetTwitchAvatarCache();
    resetChannelInfoCache();
    const clip = (i: number) => ({ id: `c${i}`, url: `https://clips.twitch.tv/Clip${i}`, title: `clip ${i}` });
    let clipCount = MIN_CLIPS - 1;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL) => {
        const url = new URL(String(input));
        if (url.hostname === 'id.twitch.tv') {
          return new Response(JSON.stringify({ access_token: 't', expires_in: 3600 }));
        }
        if (url.pathname === '/helix/users') {
          return new Response(JSON.stringify({ data: [{ id: '123', login: 'thesleepyfroggo' }] }));
        }
        if (url.pathname === '/helix/streams') return new Response(JSON.stringify({ data: [] }));
        return new Response(
          JSON.stringify({ data: Array.from({ length: clipCount }, (_, i) => clip(i)) }),
        );
      }),
    );
    const few = await channelExtras('thesleepyfroggo', true, Date.now());
    expect(few.live).toEqual({ status: 'offline' });
    expect(few.clips).toEqual([]);

    resetChannelInfoCache();
    clipCount = MIN_CLIPS;
    expect((await channelExtras('thesleepyfroggo', true, Date.now())).clips).toHaveLength(MIN_CLIPS);
    expect((await channelExtras('thesleepyfroggo', false, Date.now())).clips).toEqual([]);
  });
});

describe('homepageMetadata', () => {
  const view = (patch: Partial<HomepageView> = {}): HomepageView => ({
    channel: 'thesleepyfroggo',
    displayName: 'thesleepyfroggo',
    avatar: null,
    banner: null,
    homepage: twitchChatConfigSchema.parse({}).homepage,
    live: { status: 'offline' },
    clips: [],
    pages: [],
    modsHref: null,
    currency: null,
    cards: NO_CARDS,
    now: Date.parse('2026-12-16T17:00:00Z'),
    origin: 'https://thesleepyfroggo.com',
    ...patch,
  });

  it('is indexable, canonical and shares its own 1200x630 card', () => {
    const meta = homepageMetadata(
      view({ banner: 'https://static-cdn.jtvnw.net/banner-1920x1080.png' }),
    );
    expect(meta.robots).toEqual({ index: true, follow: true });
    expect(meta.alternates?.canonical).toBe('https://thesleepyfroggo.com/');
    expect(meta.title).toEqual({
      absolute: 'thesleepyfroggo | Cozy Canadian frog VTuber on Twitch',
    });
    expect((meta.twitter as { card?: string }).card).toBe('summary_large_image');
    expect(meta.openGraph?.images).toEqual([
      expect.objectContaining({ url: `https://thesleepyfroggo.com${HOMEPAGE_CARD}`, width: 1200, height: 630 }),
    ]);
  });

  it('uses the frog, not the bot logo, for the favicon and home-screen icon', () => {
    const icons = homepageMetadata(view()).icons as { icon: { url: string }[]; apple: { url: string }[] };
    expect(icons.icon[0]?.url).toBe(HOMEPAGE_FAVICON);
    expect(icons.apple[0]?.url).toBe(HOMEPAGE_APPLE_ICON);
    // The inlined copy the generated images use matches the served favicon.
    expect(readFileSync(new URL(`../public${HOMEPAGE_FAVICON}`, import.meta.url), 'utf8').trim()).toBe(
      FROG_SVG,
    );
  });

  it('names the X account as twitter:site when the homepage links one', () => {
    expect(twitterHandle('https://x.com/sleepyfroggo')).toBe('@sleepyfroggo');
    expect(twitterHandle('https://twitter.com/@sleepyfroggo/')).toBe('@sleepyfroggo');
    expect(twitterHandle('https://example.com/sleepyfroggo')).toBeNull();
    const withX = view();
    withX.homepage = { ...withX.homepage, socials: { ...withX.homepage.socials, twitter: 'https://x.com/sleepyfroggo' } };
    expect(homepageMetadata(withX).twitter).toMatchObject({ site: '@sleepyfroggo' });
    expect(homepageMetadata(view()).twitter).not.toHaveProperty('site');
  });

  it('keeps the description to 160 characters', () => {
    const long = view();
    long.homepage = { ...long.homepage, tagline: 'word '.repeat(80) };
    expect(homepageDescription(long).length).toBeLessThanOrEqual(160);
    expect(homepageDescription(view())).toBe(view().homepage.tagline);
  });
});
