import { notFound } from 'next/navigation';
import { verifyOverlayLinkKey } from '@refx/database';
import { FrogOverlay } from '../../../../components/twitch/frogs/overlay';

export const dynamic = 'force-dynamic';

export const metadata = { title: 'Frog box', robots: { index: false } };

/**
 * The OBS browser source for the frog box: boxes opened from chat, and the
 * !frogs and !showfrog cards, one at a time on a see-through 1920 × 1080
 * canvas (any 16:9 size works): /overlay/frogs/<key>.
 */
export default async function FrogOverlayPage({ params }: { params: Promise<{ key: string }> }) {
  const { key } = await params;
  if (!(await verifyOverlayLinkKey(key, 'frogs'))) notFound();
  return (
    <>
      {/* OBS shows the page's background; keep it see-through. */}
      <style>
        {
          'html,body{background:transparent!important;background-image:none!important;overflow:hidden}'
        }
      </style>
      <FrogOverlay apiKey={key} />
    </>
  );
}
