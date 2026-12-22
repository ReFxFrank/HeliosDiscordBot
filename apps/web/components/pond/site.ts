import type { TwitchChatConfig } from '@refx/shared';
import { SHORT_DASHBOARD_PATH, homeGuildId } from '../../lib/dashboard-paths';
import { isMinecraftEnabled } from '../../lib/minecraft-stats';
import { getLiveState } from '../../lib/twitch-channel-info';
import { channelTabs, pondHomeHref, pondModsHref, type ChannelPage } from '../twitch/channel-tabs';
import type { PondSite } from './public-shell';

/** Longest a page waits to learn whether she is live; past it the button just says "Twitch". */
const LIVE_BUDGET_MS = 400;

/**
 * What the public pages' frame (public-shell.tsx) needs to know about a
 * channel: its open pages, the Mods button, whether she is live, and the
 * footer's words from the homepage settings. Server only.
 */
export async function pondSite({
  page,
  guild,
  channel,
  config,
  home,
  chatOn = true,
}: {
  page: ChannelPage;
  guild: { id: string; name: string | null };
  channel: string;
  config: TwitchChatConfig;
  /** The homepage channel when this server owns it (linkHome): links use the short addresses. */
  home: string | null;
  /** Whether the Twitch chat module is on (every page but the leaderboard is closed without it). */
  chatOn?: boolean;
}): Promise<PondSite> {
  const homeHref = pondHomeHref(channel);
  const modsHref = chatOn ? pondModsHref(channel, config) : null;
  const live = await getLiveState(channel, Date.now(), LIVE_BUDGET_MS).catch(() => null);
  return {
    channel,
    homeHref,
    tabs: channelTabs(page, guild.id, channel, config, chatOn, home),
    minecraft: homeHref !== null && isMinecraftEnabled(),
    mods: modsHref ? { href: modsHref, current: page === 'mods' } : null,
    live: live?.status === 'live',
    ...(homeHref
      ? {
          about: config.homepage.eyebrow || guild.name,
          credits: config.homepage.credits,
          community: config.homepage.communityName,
          dashboardHref: homeGuildId() ? SHORT_DASHBOARD_PATH : '/servers',
        }
      : { about: guild.name }),
  };
}
