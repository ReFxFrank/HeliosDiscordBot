import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { twitchChatConfigSchema } from '@refx/shared';
import { DashboardShell } from '../../../components/dashboard-shell';
import { PointsEditor } from '../../../components/twitch/points-editor';
import { PageHeader } from '../../../components/twitch/ui';

/**
 * DEV ONLY: the dashboard's Points page (with the check-in card) on static
 * mock data, so its look can be checked without a database. The same gate as
 * /dev-preview. There's a custom !daily and a !hydrate reward, to try names
 * that are taken. Saving needs a database.
 */
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Points dashboard preview' };

const GUILD_ID = '100000000000000001';

export default function PointsDashboardPreview() {
  if (process.env.DASHBOARD_PREVIEW !== '1' || process.env.NODE_ENV === 'production') notFound();
  const config = twitchChatConfigSchema.parse({
    channel: 'thesleepyfroggo',
    points: { enabled: true, name: 'Ribbits' },
    checkIn: { enabled: true },
    commands: [{ id: 'c1', name: 'daily', response: 'Come back tomorrow, froggo!' }],
    rewards: { rewards: [{ id: 'hydrate', title: 'Hydrate🫗', command: 'hydrate', cost: 250 }] },
  });
  return (
    <DashboardShell
      guildId={GUILD_ID}
      current={{ name: 'Ribbit Retreat', icon: null }}
      guilds={[{ id: GUILD_ID, name: 'Ribbit Retreat', icon: null }]}
      globallyOff={new Set()}
      mode="twitch"
      activeHref={`/servers/${GUILD_ID}/twitch/points`}
    >
      <div className="flex flex-col gap-6">
        <PageHeader title="Ribbits">
          Viewers earn Ribbits for watching and chatting, then spend them on games, raffles and
          rewards.
        </PageHeader>
        <PointsEditor
          guildId={GUILD_ID}
          config={config}
          leaderboardUrl="https://thesleepyfroggo.com/leaderboard"
        />
      </div>
    </DashboardShell>
  );
}
