import { headers } from 'next/headers';
import {
  overlayLinkKey,
  pendingRedemptionCount,
  pendingRedemptions,
  recentRedemptions,
  type RedemptionListRow,
} from '@refx/database';
import { loadTwitchPage } from '../../../../../lib/twitch-page';
import { ttsAgo } from '../../../../../lib/twitch-tts';
import {
  REWARDS_QUEUE_SHOWN,
  redemptionChecking,
  type RewardQueueItem,
} from '../../../../../lib/twitch-rewards';
import { viewerSiteAccess, viewerSiteUrl } from '../../../../../lib/viewer-site';
import { RewardsEditor } from '../../../../../components/twitch/rewards-editor';
import { RewardsQueue } from '../../../../../components/twitch/rewards-queue';
import { PageHeader } from '../../../../../components/twitch/ui';

export const dynamic = 'force-dynamic';

export default async function TwitchRewardsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { config, enabled } = await loadTwitchPage(id);
  const [pending, pendingTotal, recent, access] = await Promise.all([
    pendingRedemptions(id, REWARDS_QUEUE_SHOWN),
    pendingRedemptionCount(id),
    recentRedemptions(id, 50),
    viewerSiteAccess(id, config.channel),
  ]);
  const host = (await headers()).get('host');
  const siteUrl = config.channel ? viewerSiteUrl(config.channel, host) : null;
  // The reward alerts overlay's OBS link (secret, like the other overlays').
  const base = (process.env.AUTH_URL ?? `https://${host ?? ''}`).replace(/\/+$/, '');
  const overlayUrl = `${base}/overlay/rewards/${await overlayLinkKey(id, 'rewards')}`;

  const now = new Date();
  const item = (row: RedemptionListRow): RewardQueueItem => ({
    id: row.id,
    rewardTitle: row.rewardTitle,
    command: row.command,
    cost: row.cost,
    login: row.login,
    displayName: row.displayName,
    input: row.input,
    status: row.status,
    ago: ttsAgo(row.createdAt, now),
    resolvedBy: row.resolvedBy,
    source: row.source,
    checking: redemptionChecking(row),
    refundReason: row.status === 'REFUNDED' ? row.refundReason : null,
  });

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Rewards">
        Things viewers redeem with {config.points.name.trim() || 'points'} by typing a command in
        chat, like channel point rewards. Redemptions wait here until you mark them done or refund
        them.
      </PageHeader>

      <RewardsEditor
        guildId={id}
        config={config}
        moduleEnabled={enabled}
        siteUrl={siteUrl}
        siteAccess={access}
        overlayUrl={overlayUrl}
        waiting={Math.max(pendingTotal, pending.length)}
        queue={
          <RewardsQueue
            guildId={id}
            currency={config.points.name.trim() || 'points'}
            pending={pending.map(item)}
            pendingTotal={pendingTotal}
            recent={recent.map(item)}
          />
        }
      />
    </div>
  );
}
