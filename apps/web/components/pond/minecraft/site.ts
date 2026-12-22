import { SHORT_DASHBOARD_PATH, homeGuildId } from '../../../lib/dashboard-paths';
import { homepageChannel, type HomepageSource } from '../../../lib/homepage';
import { getLiveState } from '../../../lib/twitch-channel-info';
import type { PondSite } from '../public-shell';

/** Longest the page waits to learn whether she is live; past it the button just says "Twitch". */
const LIVE_BUDGET_MS = 400;

/** The wordmark on a server that has no homepage channel set. */
const CHANNEL = 'thesleepyfroggo';

/** The part of what the homepage loaded that the frame is built from. */
export type FrameSource = Pick<HomepageSource, 'channel' | 'homepage' | 'pages' | 'modsHref'>;

/**
 * The frame's words and links for /minecraft, from what the homepage already
 * loaded. With nothing loaded (no homepage on this instance, or the lookup
 * failed) the frame has the name and no links. Server only.
 */
export async function minecraftSite(source: FrameSource | null): Promise<PondSite> {
  const channel = source?.channel ?? homepageChannel() ?? CHANNEL;
  const live = await getLiveState(channel, Date.now(), LIVE_BUDGET_MS).catch(() => null);
  return {
    channel,
    homeHref: source ? '/' : null,
    tabs: source?.pages.map(({ key, href, title }) => ({ key, href, label: title })) ?? [],
    minecraft: 'page',
    mods: source?.modsHref ? { href: source.modsHref } : null,
    live: live?.status === 'live',
    ...(source
      ? {
          about: source.homepage.eyebrow || null,
          credits: source.homepage.credits,
          community: source.homepage.communityName,
          dashboardHref: homeGuildId() ? SHORT_DASHBOARD_PATH : '/servers',
        }
      : {}),
  };
}
