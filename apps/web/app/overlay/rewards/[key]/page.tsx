import { notFound } from 'next/navigation';
import { verifyOverlayLinkKey } from '@refx/database';
import { RewardAlerts } from './alerts';

export const dynamic = 'force-dynamic';

export const metadata = { title: 'Reward alerts', robots: { index: false } };

/**
 * The OBS browser source that shows a card for every Rewards redeem, like
 * Twitch's channel points alerts: /overlay/rewards/<key> (REWARD_ALERTS_SOURCE_SIZE,
 * 640 × 280, suits it: room for the tallest card and its shadow).
 */
export default async function RewardAlertsOverlayPage({
  params,
}: {
  params: Promise<{ key: string }>;
}) {
  const { key } = await params;
  if (!(await verifyOverlayLinkKey(key, 'rewards'))) notFound();
  return (
    <>
      {/* OBS shows the page's background; keep it see-through. */}
      <style>
        {
          'html,body{background:transparent!important;background-image:none!important;overflow:hidden}'
        }
      </style>
      <RewardAlerts apiKey={key} />
    </>
  );
}
