import { notFound } from 'next/navigation';
import { verifyOverlayLinkKey } from '@refx/database';
import { StreamAlertsPlayer } from './player';

export const dynamic = 'force-dynamic';

export const metadata = { title: 'Stream Alerts', robots: { index: false } };

/**
 * The OBS browser source for Stream Alerts: goal alerts, event alerts and the
 * Raid Party, all from one queue, on one see-through 1920 × 1080 canvas
 * (STREAM_ALERTS_SOURCE_SIZE; any 16:9 size works): /overlay/alerts/<key>.
 */
export default async function StreamAlertsOverlayPage({
  params,
}: {
  params: Promise<{ key: string }>;
}) {
  const { key } = await params;
  if (!(await verifyOverlayLinkKey(key, 'alerts'))) notFound();
  return (
    <>
      {/* OBS shows the page's background; keep it see-through. */}
      <style>
        {
          'html,body{background:transparent!important;background-image:none!important;overflow:hidden}'
        }
      </style>
      <StreamAlertsPlayer apiKey={key} />
    </>
  );
}
