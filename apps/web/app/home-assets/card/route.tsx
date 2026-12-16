import { loadHomepageView } from '../../../lib/homepage';
import { avatarDataUri, homepageCard } from '../../../lib/homepage-images';

/**
 * The streamer homepage's 1200x630 link-preview card (og:image). 404 on an
 * instance without a homepage, like "/" sending visitors to the dashboard.
 */
export const dynamic = 'force-dynamic';

export async function GET() {
  const view = await loadHomepageView();
  if (!view) return new Response('Not found.\n', { status: 404 });
  return homepageCard(view, await avatarDataUri(view.avatar));
}
