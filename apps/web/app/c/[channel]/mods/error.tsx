'use client';

import { ViewerSiteError } from '../viewer-site-error';
import { MODS_HUB_ERROR_MESSAGE } from '../../../../lib/mods-hub';
import '../../../leaderboard/[guildId]/twitch/leaderboard.css';
import '../rewards.css';

/** The viewer site's error view (viewer-site-error.tsx), worded for the mods' hub. */
export default function ModsHubError({ error, reset }: { error: Error; reset: () => void }) {
  return <ViewerSiteError error={error} reset={reset} message={MODS_HUB_ERROR_MESSAGE} />;
}
