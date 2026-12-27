'use client';

import { ViewerSiteError } from '../viewer-site-error';
import { FROG_PAGE_ERROR_MESSAGE } from '../../../../lib/frog-page';
import '../../../leaderboard/[guildId]/twitch/leaderboard.css';
import '../rewards.css';

/** The viewer site's error view (viewer-site-error.tsx), worded for the frogs. */
export default function FrogsError({ error, reset }: { error: Error; reset: () => void }) {
  return <ViewerSiteError error={error} reset={reset} message={FROG_PAGE_ERROR_MESSAGE} />;
}
