import { describe, expect, it } from 'vitest';
import {
  PUBLIC_PAGES,
  SHORT_PUBLIC_PATHS,
  homepageChannelLogin,
  publicPagePath,
  usesShortPublicPaths,
  viewerSitePagePath,
} from './publicPages';

const GUILD = '1569957462147080303';

describe('homepageChannelLogin', () => {
  it('reads HOMEPAGE_CHANNEL as a Twitch login', () => {
    expect(homepageChannelLogin({ HOMEPAGE_CHANNEL: 'thesleepyfroggo' })).toBe('thesleepyfroggo');
    expect(homepageChannelLogin({ HOMEPAGE_CHANNEL: ' TheSleepyFroggo ' })).toBe('thesleepyfroggo');
    expect(homepageChannelLogin({ HOMEPAGE_CHANNEL: 'https://www.twitch.tv/TheSleepyFroggo/about' })).toBe(
      'thesleepyfroggo',
    );
    expect(homepageChannelLogin({ HOMEPAGE_CHANNEL: '@frog_1' })).toBe('frog_1');
  });

  it('is null when unset or not a login', () => {
    expect(homepageChannelLogin({})).toBeNull();
    expect(homepageChannelLogin({ HOMEPAGE_CHANNEL: '' })).toBeNull();
    expect(homepageChannelLogin({ HOMEPAGE_CHANNEL: 'no spaces' })).toBeNull();
    expect(homepageChannelLogin({ HOMEPAGE_CHANNEL: 'ab' })).toBeNull();
  });
});

describe('usesShortPublicPaths', () => {
  it('only for the homepage channel, ignoring case', () => {
    expect(usesShortPublicPaths('thesleepyfroggo', 'thesleepyfroggo')).toBe(true);
    expect(usesShortPublicPaths('TheSleepyFroggo', 'thesleepyfroggo')).toBe(true);
    expect(usesShortPublicPaths('otherchannel', 'thesleepyfroggo')).toBe(false);
    expect(usesShortPublicPaths('thesleepyfroggo', null)).toBe(false);
    expect(usesShortPublicPaths('thesleepyfroggo', undefined)).toBe(false);
    expect(usesShortPublicPaths(null, 'thesleepyfroggo')).toBe(false);
    expect(usesShortPublicPaths('', '')).toBe(false);
  });
});

describe('publicPagePath', () => {
  it('gives the homepage channel the short addresses', () => {
    const home = 'thesleepyfroggo';
    expect(publicPagePath('commands', GUILD, home, home)).toBe('/commands');
    expect(publicPagePath('emotes', GUILD, home, home)).toBe('/emotes');
    expect(publicPagePath('leaderboard', GUILD, home, home)).toBe('/leaderboard');
    expect(publicPagePath('leaderboard', GUILD, home, home, { sort: 'watch' })).toBe('/leaderboard?sort=watch');
    expect(publicPagePath('leaderboard', GUILD, home, home, { sort: 'points' })).toBe('/leaderboard');
    expect(publicPagePath('rewards', GUILD, home, home)).toBe('/rewards');
    expect(publicPagePath('me', GUILD, home, home)).toBe('/rewards/me');
    expect(publicPagePath('tts', GUILD, home, home)).toBe('/tts');
    expect(publicPagePath('ttsqueue', GUILD, home, home)).toBe('/tts/queue');
    expect(viewerSitePagePath('ttsqueue', 'TheSleepyFroggo', home)).toBe('/tts/queue');
    expect(publicPagePath('deck', GUILD, home, home)).toBe('/deck');
    expect(viewerSitePagePath('deck', 'TheSleepyFroggo', home)).toBe('/deck');
    expect(publicPagePath('mods', GUILD, home, home)).toBe('/mods');
    expect(viewerSitePagePath('mods', 'TheSleepyFroggo', home)).toBe('/mods');
    expect(publicPagePath('frogs', GUILD, home, home)).toBe('/frogs');
    expect(viewerSitePagePath('frogs', 'TheSleepyFroggo', home)).toBe('/frogs');
  });

  it('keeps the long addresses for every other channel', () => {
    for (const home of ['thesleepyfroggo', null, undefined]) {
      expect(publicPagePath('commands', GUILD, 'frog_1', home)).toBe(`/commands/${GUILD}`);
      expect(publicPagePath('emotes', GUILD, 'frog_1', home)).toBe(`/emotes/${GUILD}`);
      expect(publicPagePath('leaderboard', GUILD, 'frog_1', home)).toBe(`/leaderboard/${GUILD}/twitch`);
      expect(publicPagePath('leaderboard', GUILD, 'frog_1', home, { sort: 'watch' })).toBe(
        `/leaderboard/${GUILD}/twitch?sort=watch`,
      );
      expect(publicPagePath('rewards', GUILD, 'frog_1', home)).toBe('/c/frog_1');
      expect(publicPagePath('me', GUILD, 'frog_1', home)).toBe('/c/frog_1/me');
      expect(publicPagePath('tts', GUILD, 'frog_1', home)).toBe('/c/frog_1/tts');
      expect(publicPagePath('ttsqueue', GUILD, 'frog_1', home)).toBe('/c/frog_1/tts/queue');
      expect(publicPagePath('deck', GUILD, 'frog_1', home)).toBe('/c/frog_1/deck');
      expect(publicPagePath('mods', GUILD, 'frog_1', home)).toBe('/c/frog_1/mods');
      expect(publicPagePath('frogs', GUILD, 'frog_1', home)).toBe('/c/frog_1/frogs');
    }
  });

  it('encodes the channel in the long viewer site address', () => {
    expect(viewerSitePagePath('rewards', 'a b', null)).toBe('/c/a%20b');
    expect(viewerSitePagePath('tts', 'a b', 'thesleepyfroggo')).toBe('/c/a%20b/tts');
    expect(viewerSitePagePath('ttsqueue', 'a b', null)).toBe('/c/a%20b/tts/queue');
    expect(viewerSitePagePath('deck', 'a b', null)).toBe('/c/a%20b/deck');
    expect(viewerSitePagePath('mods', 'a b', null)).toBe('/c/a%20b/mods');
    expect(viewerSitePagePath('frogs', 'a b', null)).toBe('/c/a%20b/frogs');
  });

  it('has a distinct short address for every page, none of them taken by another route', () => {
    const paths = PUBLIC_PAGES.map((page) => SHORT_PUBLIC_PATHS[page]);
    expect(new Set(paths).size).toBe(paths.length);
    for (const path of paths) {
      expect(path).toMatch(/^\/[a-z]+(\/[a-z]+)?$/);
      expect(path).not.toMatch(/^\/(api|servers|overlay|media|c|account|admin|songs|dev-preview)(\/|$)/);
    }
  });
});
