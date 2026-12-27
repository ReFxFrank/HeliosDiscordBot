import {
  SHORT_PUBLIC_PATHS,
  publicPagePath,
  viewerSiteOpen,
  viewerTtsOpen,
  type TwitchChatConfig,
} from '@refx/shared';
import { frogPageOpen } from '../../lib/frog-page';
import { homepageChannel } from '../../lib/homepage-env';
import { modsHubOpen } from '../../lib/mods-hub';

/**
 * Which of a channel's public pages the pond's frame (public-shell.tsx) links
 * to, and where its wordmark goes. Pure, with no React or CSS imports, so it
 * can be tested on its own.
 */

export interface PondTab {
  key: string;
  href: string;
  label: string;
  /** 'page' for the page itself, 'true' for its section (My rewards under Rewards). */
  current?: 'page' | 'true';
}

/**
 * 'ttsqueue' is the mods' TTS queue: never a tab of its own, it counts as part
 * of TTS. 'deck' is the mods' Frog Deck, 'mods' their hub and 'songs' the song
 * queue: never tabs, and no tab is current on them.
 */
export type ChannelPage =
  | 'commands'
  | 'emotes'
  | 'rewards'
  | 'me'
  | 'tts'
  | 'ttsqueue'
  | 'deck'
  | 'mods'
  | 'songs'
  | 'frogs'
  | 'leaderboard';

/**
 * The channel's public pages as tabs for the froggo frame, the current one
 * included and marked (My rewards counts as part of Rewards). `chatOn` is
 * whether the Twitch chat module is switched on: every page but the
 * leaderboard 404s while it is off, so the leaderboard (which stays up)
 * links only to itself then. `home` is the homepage channel when this server
 * is the one it belongs to (linkHome): the tabs then use the short addresses.
 */
export function channelTabs(
  page: ChannelPage,
  guildId: string,
  channel: string,
  config: TwitchChatConfig,
  chatOn = true,
  home: string | null = null,
): PondTab[] {
  const path = (key: Exclude<ChannelPage, 'songs'>) =>
    publicPagePath(key, guildId, channel, home);
  const leaderboard = path('leaderboard');
  if (!chatOn) {
    return page === 'leaderboard'
      ? [{ key: 'leaderboard', href: leaderboard, label: 'Leaderboard', current: 'page' }]
      : [];
  }
  const tabs: (PondTab | false)[] = [
    (page === 'rewards' || page === 'me' || viewerSiteOpen(config)) && {
      key: 'rewards',
      href: path('rewards'),
      label: 'Rewards',
    },
    (page === 'tts' || viewerTtsOpen(config)) && { key: 'tts', href: path('tts'), label: 'TTS' },
    (page === 'frogs' || frogPageOpen(config)) && {
      key: 'frogs',
      href: path('frogs'),
      label: 'Frogs',
    },
    { key: 'commands', href: path('commands'), label: 'Commands' },
    (page === 'emotes' || config.defaults.emotes.enabled) && {
      key: 'emotes',
      href: path('emotes'),
      label: 'Emotes',
    },
    (page === 'leaderboard' || (config.points.enabled && config.points.publicLeaderboard)) && {
      key: 'leaderboard',
      href: leaderboard,
      label: 'Leaderboard',
    },
  ];
  return tabs
    .filter((tab): tab is PondTab => Boolean(tab))
    .map((tab): PondTab => {
      if (tab.key === page) return { ...tab, current: 'page' };
      if (page === 'me' && tab.key === 'rewards') return { ...tab, current: 'true' };
      if (page === 'ttsqueue' && tab.key === 'tts') return { ...tab, current: 'true' };
      return tab;
    });
}

/** "/" when the homepage is this channel, so the froggo wordmark links home. */
export function pondHomeHref(
  channel: string,
  env: Record<string, string | undefined> = process.env,
): string | null {
  return homepageChannel(env) === channel.toLowerCase() ? '/' : null;
}

/**
 * Where the froggo top bar's Mods button goes: the mods' hub at its short
 * /mods, only on the homepage channel's pages (the button is part of the
 * homepage's own bar) and only while the hub opens, so it never leads to a 404.
 */
export function pondModsHref(
  channel: string,
  config: Pick<TwitchChatConfig, 'channel' | 'rewards'>,
  env: Record<string, string | undefined> = process.env,
): string | null {
  return pondHomeHref(channel, env) && modsHubOpen(config) ? SHORT_PUBLIC_PATHS.mods : null;
}
