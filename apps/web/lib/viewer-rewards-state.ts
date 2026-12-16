import {
  balanceOf,
  openTwitchStream,
  rewardSiteUsage,
  viewerRedemptionStatuses,
} from '@refx/database';
import { webRewards } from '@refx/shared';
import { NO_ROLES, viewerRewardRoles } from './viewer-roles';
import {
  VIEWER_STATE_RECENT,
  loginIgnored,
  recentStatus,
  rewardStateEntries,
  type ViewerRewardsState,
} from './viewer-rewards';
import type { ViewerSession } from './viewer-session';
import type { ViewerSite } from './viewer-site';

/** Which page is asking: the catalogue needs the rewards, the viewer's page their history. */
export type ViewerStateView = 'rewards' | 'me';

export function parseStateView(value: string | null): ViewerStateView {
  return value === 'me' ? 'me' : 'rewards';
}

/**
 * The viewer site's live state for the polling endpoint, from the same reads
 * as the pages (so a page's key and a poll's key agree when nothing changed).
 * Only what `view` needs is read: the catalogue never loads the history, and
 * the viewer's page never counts reward usage or asks Twitch for roles.
 */
export async function loadViewerRewardsState(
  site: ViewerSite,
  viewer: ViewerSession | null,
  view: ViewerStateView,
  now = Date.now(),
): Promise<ViewerRewardsState> {
  const { guild, config, channel } = site;
  const guildId = guild.id;
  const stream = await openTwitchStream(guildId);
  const balance = viewer ? balanceOf(guildId, viewer.sub) : Promise.resolve(0);
  const state: ViewerRewardsState = { now, live: stream.live, signedIn: Boolean(viewer) };

  if (view === 'me') {
    if (!viewer) return state;
    const [points, rows] = await Promise.all([
      balance,
      viewerRedemptionStatuses(guildId, viewer.sub, VIEWER_STATE_RECENT),
    ]);
    return {
      ...state,
      balance: points,
      recent: rows.map((row) => ({ id: row.id, status: recentStatus(row) })),
    };
  }

  const rewards = webRewards(config.rewards);
  const [usage, points, roles] = await Promise.all([
    rewardSiteUsage({
      guildId,
      rewardIds: rewards.map((reward) => reward.id),
      userId: viewer?.sub ?? null,
      live: stream.live,
      streamId: stream.streamId,
    }),
    balance,
    viewer ? viewerRewardRoles(guildId, channel, viewer.sub) : Promise.resolve(NO_ROLES),
  ]);
  return {
    ...state,
    ...(viewer ? { balance: points } : {}),
    rewards: rewardStateEntries({
      rewards,
      pricing: config.rewards.pricing,
      viewer: viewer
        ? { balance: points, roles, ignored: loginIgnored(config.points.ignored, viewer.login) }
        : null,
      live: stream.live,
      usage,
      now,
    }),
  };
}
