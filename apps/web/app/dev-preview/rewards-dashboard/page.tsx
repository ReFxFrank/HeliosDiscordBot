import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { twitchChatConfigSchema } from '@refx/shared';
import { DashboardShell } from '../../../components/dashboard-shell';
import { RewardsEditor } from '../../../components/twitch/rewards-editor';
import { RewardsQueue } from '../../../components/twitch/rewards-queue';
import { PageHeader } from '../../../components/twitch/ui';
import type { RewardQueueItem } from '../../../lib/twitch-rewards';
import type { ViewerSiteAccess } from '../../../lib/viewer-site';

/**
 * DEV ONLY: the dashboard's Rewards page (queue, editor and the Viewer site
 * card) with static mock data, so its look can be checked without a
 * database. The same gate as /dev-preview. Options: ?access=ok|reconnect|missing,
 * ?site=off. Saving, Done, Refund and "Sign every viewer out" need a database.
 */
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Rewards dashboard preview' };

const GUILD_ID = '100000000000000001';

const config = (siteOn: boolean) =>
  twitchChatConfigSchema.parse({
    channel: 'thesleepyfroggo',
    points: { enabled: true, name: 'Ribbits', subMultiplier: 1.5 },
    rewards: {
      viewerSite: siteOn,
      pricing: { vipDiscount: 20, modsFree: true },
      rewards: [
        {
          id: 'hydrate',
          title: 'Hydrate🫗',
          command: 'hydrate',
          cost: 250,
          cooldown: 300,
          allowWeb: true,
        },
        {
          id: 'survivor',
          title: 'Choose My Survivor!🔦',
          command: 'survivor',
          cost: 1500,
          input: 'required',
          inputHint: 'survivor’s name',
          perStream: 3,
        },
      ],
    },
  });

const item = (over: Partial<RewardQueueItem>): RewardQueueItem => ({
  id: 'cm0000000000000000000001',
  rewardTitle: 'Hydrate🫗',
  command: 'hydrate',
  cost: 250,
  login: 'frogfan',
  displayName: 'FrogFan',
  input: null,
  status: 'PENDING',
  ago: '2m ago',
  resolvedBy: null,
  source: 'CHAT',
  checking: false,
  refundReason: null,
  ...over,
});

export default async function RewardsDashboardPreview({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (process.env.DASHBOARD_PREVIEW !== '1' || process.env.NODE_ENV === 'production') notFound();
  const query = await searchParams;
  const access: ViewerSiteAccess =
    query.access === 'ok' || query.access === 'missing' ? query.access : 'reconnect';
  const settings = config(query.site !== 'off');

  const pending = [
    item({ id: 'cm0000000000000000000001', source: 'WEB', checking: true, ago: 'just now' }),
    item({
      id: 'cm0000000000000000000002',
      rewardTitle: 'Choose My Survivor!🔦',
      command: 'survivor',
      cost: 1200,
      input: 'Meg',
      source: 'WEB',
      ago: '1m ago',
    }),
    item({ id: 'cm0000000000000000000003', displayName: 'カエル', login: 'kaeru', ago: '4m ago' }),
  ];
  const recent = [
    item({
      id: 'cm0000000000000000000004',
      status: 'REFUNDED',
      source: 'WEB',
      resolvedBy: 'bot',
      refundReason: 'blocked',
      ago: '6m ago',
    }),
    item({
      id: 'cm0000000000000000000005',
      status: 'DONE',
      resolvedBy: 'dashboard:1',
      ago: '9m ago',
    }),
    item({
      id: 'cm0000000000000000000006',
      status: 'REFUNDED',
      resolvedBy: 'dashboard:1',
      refundReason: 'mod',
      ago: '12m ago',
    }),
  ];

  return (
    <DashboardShell
      guildId={GUILD_ID}
      current={{ name: 'Ribbit Retreat', icon: null }}
      guilds={[{ id: GUILD_ID, name: 'Ribbit Retreat', icon: null }]}
      globallyOff={new Set()}
      mode="twitch"
      activeHref={`/servers/${GUILD_ID}/twitch/rewards`}
    >
      <div className="flex flex-col gap-5">
        <PageHeader title="Rewards">
          Things viewers redeem with Ribbits by typing a command in chat, like channel point
          rewards. Redemptions wait here until you mark them done or refund them.
        </PageHeader>
        <RewardsEditor
          guildId={GUILD_ID}
          config={settings}
          moduleEnabled
          siteUrl="https://thesleepyfroggo.com/rewards"
          siteAccess={access}
          overlayUrl={`http://localhost:3107/overlay/rewards/${GUILD_ID}-previewpreviewpreviewpreviewprev`}
          waiting={3}
          queue={
            <RewardsQueue
              guildId={GUILD_ID}
              currency="Ribbits"
              pending={pending}
              pendingTotal={3}
              recent={recent}
            />
          }
        />
      </div>
    </DashboardShell>
  );
}
