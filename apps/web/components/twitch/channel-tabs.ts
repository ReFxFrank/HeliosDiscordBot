import { viewerSiteOpen, viewerTtsOpen, type TwitchChatConfig } from '@refx/shared';
import { homepageChannel } from '../../lib/homepage-env';

/**
 * Which of a channel's public pages the froggo frame (pond-shell.tsx) links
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

export type ChannelPage = 'commands' | 'emotes' | 'rewards' | 'me' | 'tts' | 'leaderboard';

/**
 * The channel's public pages as tabs for the froggo frame, the current one
 * included and marked (My rewards counts as part of Rewards). `chatOn` is
 * whether the Twitch chat module is switched on: every page but the
 * leaderboard 404s while it is off, so the leaderboard (which stays up)
 * links only to itself then.
 */
export function channelTabs(
  page: ChannelPage,
  guildId: string,
  channel: string,
  config: TwitchChatConfig,
  chatOn = true,
): PondTab[] {
  const leaderboard = `/leaderboard/${guildId}/twitch`;
  if (!chatOn) {
    return page === 'leaderboard'
      ? [{ key: 'leaderboard', href: leaderboard, label: 'Leaderboard', current: 'page' }]
      : [];
  }
  const base = `/c/${encodeURIComponent(channel)}`;
  const tabs: (PondTab | false)[] = [
    (page === 'rewards' || page === 'me' || viewerSiteOpen(config)) && {
      key: 'rewards',
      href: base,
      label: 'Rewards',
    },
    (page === 'tts' || viewerTtsOpen(config)) && { key: 'tts', href: `${base}/tts`, label: 'TTS' },
    { key: 'commands', href: `/commands/${guildId}`, label: 'Commands' },
    (page === 'emotes' || config.defaults.emotes.enabled) && {
      key: 'emotes',
      href: `/emotes/${guildId}`,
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
