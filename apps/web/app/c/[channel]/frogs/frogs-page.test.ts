import * as React from 'react';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FROGS, twitchChatConfigSchema, type FrogHolding } from '@refx/shared';

/**
 * The frog collection page (frogs-page.tsx) end to end, on both themes, with
 * a pretend database and sign-in: who sees which frogs, open and closed, and
 * the long and short addresses.
 */

const GUILD = '111111111111111111';
const FROGGO = 'thesleepyfroggo';

const fake = vi.hoisted(() => ({
  config: {} as Record<string, unknown>,
  viewer: null as { sub: string; login: string; name: string } | null,
  home: null as string | null,
  /** guild:user id → frogs, as the table is keyed. */
  frogs: new Map<string, FrogHolding[]>(),
}));
const frogHoldings = vi.hoisted(() => vi.fn());
vi.mock('@refx/database', () => ({
  prisma: {},
  TWITCH_BROADCASTER_ID_PREFIX: 'broadcaster:',
  twitchChannelLogin: (value: string) => value.toLowerCase(),
  twitchChannelOwner: async () => ({ guildId: GUILD }),
  frogHoldings,
  balanceOf: async () => 1370,
}));
vi.mock('../../../../lib/twitch-public-channel', () => ({
  loadPublicChannel: async (id: string) => {
    const config = twitchChatConfigSchema.parse(fake.config);
    return { guild: { id, name: 'Ribbit Retreat', icon: null }, config, channel: config.channel };
  },
}));
vi.mock('../../../../lib/viewer-session', () => ({ readViewer: async () => fake.viewer }));
vi.mock('../../../../lib/homepage-env', () => ({ homepageChannel: () => fake.home }));
vi.mock('../../../../lib/public-rate-limit', () => ({ publicPageAllowed: async () => true }));
vi.mock('../../../../lib/viewer-actions', () => ({ signOutViewer: vi.fn() }));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: vi.fn() }),
  notFound: () => {
    throw new Error('404');
  },
  permanentRedirect: (to: string) => {
    throw new Error(`to ${to}`);
  },
}));
vi.mock('next/link', () => ({
  default: ({ prefetch: _prefetch, ...props }: Record<string, unknown>) =>
    createElement('a', props),
}));
// The frames around the page have their own tests, and need fonts and Discord.
const frame = ({ children }: { children: ReactNode }) => children;
vi.mock('../../../../components/pond/public-shell', () => ({ PublicShell: frame }));
vi.mock('../../../../components/pond/site', () => ({ pondSite: async () => ({}) }));
vi.mock('../../../../components/twitch/public-channel-shell', () => ({
  PublicChannelShell: frame,
}));
vi.mock('../../../../components/pond/day-fonts', () => ({ nunito: {} }));

// The tests compile JSX the classic way (tsconfig's "preserve" is Next's to handle).
(globalThis as { React?: typeof React }).React = React;

const { FrogsPage, frogsMetadata } = await import('./frogs-page');

const settings = (over: Record<string, unknown> = {}, frogBox: Record<string, unknown> = {}) => ({
  channel: 'frog_1',
  points: { enabled: true, name: 'Ribbits' },
  ...over,
  frogBox: { enabled: true, ...frogBox },
});
type Route = Parameters<typeof FrogsPage>[0]['route'];
const html = async (
  route: Route = { kind: 'long', channel: String(fake.config.channel) },
  searchParams: Record<string, string> = {},
) => renderToStaticMarkup(await FrogsPage({ route, searchParams }));
const count = (text: string, part: string) => text.split(part).length - 1;

beforeEach(() => {
  fake.config = settings();
  fake.viewer = null;
  fake.home = null;
  fake.frogs = new Map([
    [`${GUILD}:42`, [{ frogId: 1, copies: 3, shinies: 0 }]],
    [`${GUILD}:7`, [{ frogId: 24, copies: 1, shinies: 2 }]],
  ]);
  frogHoldings.mockReset();
  frogHoldings.mockImplementation(
    async (guildId: string, userId: string) => fake.frogs.get(`${guildId}:${userId}`) ?? [],
  );
});

for (const channel of [FROGGO, 'frog_1']) {
  describe(`the frog collection of ${channel}`, () => {
    beforeEach(() => {
      fake.config = settings({ channel });
    });

    it('shows a signed-out visitor every frog, the odds, the price and how to sign in', async () => {
      const page = await html();
      for (const frog of FROGS) expect(page).toContain(`${frog.name}, #${frog.id}, `);
      expect(page).not.toContain('Not found yet');
      expect(page).not.toContain('You have');
      for (const odds of [60, 27, 10, 3]) expect(page).toContain(`${odds}%`);
      expect(page).toContain('150 Ribbits');
      expect(page).toContain('5 copies');
      expect(page).toContain(`/api/viewer/login?guild=${GUILD}&amp;to=frogs`);
      expect(frogHoldings).not.toHaveBeenCalled();
    });

    it('shows a viewer their own frogs only, and the rest as not found', async () => {
      fake.viewer = { sub: '42', login: 'frogfan', name: 'FrogFan' };
      const page = await html(undefined, { user: '7', viewer: 'someone', sub: '7' });
      expect(frogHoldings.mock.calls).toEqual([[GUILD, '42']]);
      expect(page).toContain('Puddle, #1, Common. You have 3 copies.');
      expect(page).toContain('Lotus Regent, #24, Legendary. Not found yet.');
      expect(count(page, 'Not found yet.')).toBe(FROGS.length - 1);
      expect(page).toContain(`1 of ${FROGS.length}`);
      expect(page).toContain('1,370');
    });

    it('keeps a renamed viewer’s frogs', async () => {
      fake.viewer = { sub: '42', login: 'newname', name: 'NewName' };
      expect(await html()).toContain('You have 3 copies.');
    });

    it('uses the commands’ current names', async () => {
      fake.config = settings(
        { channel },
        {
          open: { command: 'mystery' },
          collection: { command: 'mine' },
          show: { command: 'flex' },
        },
      );
      const page = await html();
      for (const name of ['!mystery', '!mine', '!flex 7']) expect(page).toContain(name);
      for (const name of ['!frogbox', '!frogs', '!showfrog']) expect(page).not.toContain(name);
    });

    it('says boxes are closed while Points are off, and shows no balance', async () => {
      fake.config = settings({ channel, points: { enabled: false, name: 'Ribbits' } });
      fake.viewer = { sub: '42', login: 'frogfan', name: 'FrogFan' };
      const page = await html();
      expect(page).toMatch(/closed right now/);
      expect(page).not.toContain('150 Ribbits');
      expect(page).not.toContain('1,370');
      expect(page).toContain('You have 3 copies.');
    });

    it('is a 404 while the box is off, even with the rewards site open', async () => {
      fake.config = settings({ channel, rewards: { viewerSite: true } }, { enabled: false });
      await expect(html()).rejects.toThrow('404');
      expect(await frogsMetadata({ kind: 'long', channel })).toMatchObject({
        robots: { index: false },
      });
    });
  });
}

describe('the addresses', () => {
  it('moves the homepage channel to /frogs, and serves only that channel there', async () => {
    fake.config = settings({ channel: FROGGO });
    fake.home = FROGGO;
    await expect(html({ kind: 'long', channel: FROGGO }, { signin: 'expired' })).rejects.toThrow(
      'to /frogs?signin=expired',
    );
    expect(await html({ kind: 'short' }, { signin: 'expired' })).toContain('took too long');
    fake.home = null;
    await expect(html({ kind: 'short' })).rejects.toThrow('404');
  });
});
