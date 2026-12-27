import { describe, expect, it } from 'vitest';
import { twitchChatConfigSchema } from '@refx/shared';
import { channelTabs, pondHomeHref } from './channel-tabs';

const GUILD = '123456789012345678';

/** Everything public: rewards and TTS on the site, emotes, a public leaderboard. */
const open = (extra: Record<string, unknown> = {}) =>
  twitchChatConfigSchema.parse({
    channel: 'thesleepyfroggo',
    points: { enabled: true, name: 'Ribbits', publicLeaderboard: true },
    rewards: {
      viewerSite: true,
      rewards: [{ id: 'hug', title: 'Hug', command: 'hug', cost: 250, allowWeb: true }],
    },
    tts: { enabled: true, web: { enabled: true } },
    defaults: { emotes: { enabled: true } },
    ...extra,
  });

/** Nothing optional: no site, no TTS, no emotes, no public board. */
const closed = () =>
  twitchChatConfigSchema.parse({ channel: 'thesleepyfroggo', defaults: { emotes: { enabled: false } } });

const keys = (tabs: { key: string }[]) => tabs.map((tab) => tab.key);
const current = (tabs: { key: string; current?: string }[]) =>
  Object.fromEntries(tabs.filter((tab) => tab.current).map((tab) => [tab.key, tab.current]));

describe('channelTabs', () => {
  it('lists every open page, in order, with their links', () => {
    const tabs = channelTabs('commands', GUILD, 'thesleepyfroggo', open());
    expect(tabs).toEqual([
      { key: 'rewards', href: '/c/thesleepyfroggo', label: 'Rewards' },
      { key: 'tts', href: '/c/thesleepyfroggo/tts', label: 'TTS' },
      { key: 'commands', href: `/commands/${GUILD}`, label: 'Commands', current: 'page' },
      { key: 'emotes', href: `/emotes/${GUILD}`, label: 'Emotes' },
      { key: 'leaderboard', href: `/leaderboard/${GUILD}/twitch`, label: 'Leaderboard' },
    ]);
  });

  it('uses the short addresses on the homepage channel’s own server', () => {
    const tabs = channelTabs('commands', GUILD, 'thesleepyfroggo', open(), true, 'thesleepyfroggo');
    expect(tabs.map((tab) => tab.href)).toEqual(['/rewards', '/tts', '/commands', '/emotes', '/leaderboard']);
    expect(channelTabs('leaderboard', GUILD, 'thesleepyfroggo', open(), false, 'thesleepyfroggo')).toEqual([
      { key: 'leaderboard', href: '/leaderboard', label: 'Leaderboard', current: 'page' },
    ]);
    // Another channel keeps its long ones, whatever the homepage is.
    expect(channelTabs('commands', GUILD, 'frog_1', open(), true, 'thesleepyfroggo')[2]?.href).toBe(
      `/commands/${GUILD}`,
    );
  });

  it('leaves out closed pages but always keeps Commands', () => {
    expect(keys(channelTabs('commands', GUILD, 'thesleepyfroggo', closed()))).toEqual(['commands']);
  });

  it('keeps the current page even when its own switch would hide it', () => {
    const config = closed();
    expect(keys(channelTabs('rewards', GUILD, 'thesleepyfroggo', config))).toEqual(['rewards', 'commands']);
    expect(keys(channelTabs('tts', GUILD, 'thesleepyfroggo', config))).toEqual(['tts', 'commands']);
    expect(keys(channelTabs('emotes', GUILD, 'thesleepyfroggo', config))).toEqual(['commands', 'emotes']);
    expect(keys(channelTabs('leaderboard', GUILD, 'thesleepyfroggo', config))).toEqual([
      'commands',
      'leaderboard',
    ]);
  });

  it('marks the current page, and Rewards as its section on My rewards', () => {
    expect(current(channelTabs('tts', GUILD, 'thesleepyfroggo', open()))).toEqual({ tts: 'page' });
    expect(current(channelTabs('rewards', GUILD, 'thesleepyfroggo', open()))).toEqual({ rewards: 'page' });
    expect(current(channelTabs('me', GUILD, 'thesleepyfroggo', open()))).toEqual({ rewards: 'true' });
    expect(keys(channelTabs('me', GUILD, 'thesleepyfroggo', closed()))).toEqual(['rewards', 'commands']);
  });

  it('hides the leaderboard unless points are on and the board is public', () => {
    const privateBoard = open({ points: { enabled: true, publicLeaderboard: false } });
    expect(keys(channelTabs('commands', GUILD, 'thesleepyfroggo', privateBoard))).not.toContain('leaderboard');
  });

  it('lists the frogs while the frog box is on, whatever else is open', () => {
    const boxes = { frogBox: { enabled: true } };
    expect(keys(channelTabs('commands', GUILD, 'thesleepyfroggo', open(boxes))).slice(0, 4)).toEqual([
      'rewards',
      'tts',
      'frogs',
      'commands',
    ]);
    const alone = twitchChatConfigSchema.parse({ ...closed(), ...boxes });
    expect(channelTabs('commands', GUILD, 'thesleepyfroggo', alone)[0]).toEqual({
      key: 'frogs',
      href: '/c/thesleepyfroggo/frogs',
      label: 'Frogs',
    });
    expect(channelTabs('frogs', GUILD, 'thesleepyfroggo', alone, true, 'thesleepyfroggo')[0]).toMatchObject({
      href: '/frogs',
      current: 'page',
    });
    expect(keys(channelTabs('commands', GUILD, 'thesleepyfroggo', open()))).not.toContain('frogs');
  });

  it('encodes the channel in the viewer-site links', () => {
    const tabs = channelTabs('commands', GUILD, 'a b', open());
    expect(tabs[0]?.href).toBe('/c/a%20b');
    expect(tabs[1]?.href).toBe('/c/a%20b/tts');
  });

  it('links the leaderboard only to itself while Twitch chat is switched off', () => {
    expect(channelTabs('leaderboard', GUILD, 'thesleepyfroggo', open(), false)).toEqual([
      { key: 'leaderboard', href: `/leaderboard/${GUILD}/twitch`, label: 'Leaderboard', current: 'page' },
    ]);
    expect(channelTabs('commands', GUILD, 'thesleepyfroggo', open(), false)).toEqual([]);
  });
});

describe('pondHomeHref', () => {
  it('links home when the homepage is this channel, whatever the case', () => {
    expect(pondHomeHref('thesleepyfroggo', { HOMEPAGE_CHANNEL: 'thesleepyfroggo' })).toBe('/');
    expect(pondHomeHref('TheSleepyFroggo', { HOMEPAGE_CHANNEL: 'thesleepyfroggo' })).toBe('/');
    expect(pondHomeHref('thesleepyfroggo', { HOMEPAGE_CHANNEL: 'twitch.tv/TheSleepyFroggo' })).toBe('/');
  });

  it('does not link home for another channel or with no homepage set', () => {
    expect(pondHomeHref('thesleepyfroggo', { HOMEPAGE_CHANNEL: 'someoneelse' })).toBeNull();
    expect(pondHomeHref('thesleepyfroggo', {})).toBeNull();
    expect(pondHomeHref('thesleepyfroggo', { HOMEPAGE_CHANNEL: '' })).toBeNull();
  });
});
