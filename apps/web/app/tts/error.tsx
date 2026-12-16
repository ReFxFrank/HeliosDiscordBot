'use client';

import { ViewerSiteError } from '../c/[channel]/viewer-site-error';
import '../leaderboard/[guildId]/twitch/leaderboard.css';
import '../c/[channel]/rewards.css';

/** The viewer site's error view, as on /c/<channel>. */
export default function ShortViewerSiteError({ error, reset }: { error: Error; reset: () => void }) {
  return <ViewerSiteError error={error} reset={reset} />;
}
