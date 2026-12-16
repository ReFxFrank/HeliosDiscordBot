'use client';

import { ViewerSiteError } from './viewer-site-error';
import '../../leaderboard/[guildId]/twitch/leaderboard.css';
import './rewards.css';

/** The viewer site's error view (viewer-site-error.tsx). */
export default function ViewerSiteErrorBoundary({ error, reset }: { error: Error; reset: () => void }) {
  return <ViewerSiteError error={error} reset={reset} />;
}
