'use client';

import { FROG_PAGE_ERROR_MESSAGE } from '../../lib/frog-page';
import { ViewerSiteError } from '../c/[channel]/viewer-site-error';
import '../leaderboard/[guildId]/twitch/leaderboard.css';
import '../c/[channel]/rewards.css';

/** The viewer site's error view, as on /c/<channel>/frogs. */
export default function ShortFrogsError({ error, reset }: { error: Error; reset: () => void }) {
  return <ViewerSiteError error={error} reset={reset} message={FROG_PAGE_ERROR_MESSAGE} />;
}
