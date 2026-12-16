import { twitchHomepageSchema } from '@refx/shared';
import { homepageCard } from '../../../../lib/homepage-images';

/** DEV ONLY: the homepage's share card from the default content (see ../page.tsx). */
export const dynamic = 'force-dynamic';

export function GET() {
  if (process.env.DASHBOARD_PREVIEW !== '1' || process.env.NODE_ENV === 'production') {
    return new Response('Not found.\n', { status: 404 });
  }
  return homepageCard(
    { channel: 'thesleepyfroggo', displayName: 'thesleepyfroggo', homepage: twitchHomepageSchema.parse(undefined) },
    null,
  );
}
