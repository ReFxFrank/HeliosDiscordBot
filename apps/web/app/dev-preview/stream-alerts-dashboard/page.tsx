import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { twitchChatConfigSchema } from '@refx/shared';
import { DashboardShell } from '../../../components/dashboard-shell';
import { StreamAlertsEditor } from '../../../components/twitch/stream-alerts/editor';
import type { GoalsScope } from '../../../components/twitch/stream-alerts/twitch-goals-panel';
import { blankAlert } from '../../../components/twitch/stream-alerts/stream-alerts-form';
import { PageHeader } from '../../../components/twitch/ui';

/**
 * DEV ONLY: the dashboard's Stream Alerts page (overlay card, goals, event
 * alerts, designer and raid party) with made-up alerts, so its look can be
 * checked without a database. The same gate as /dev-preview. Options:
 * ?goals=ok|reconnect|none (the Twitch goals scope; default ok),
 * ?state=empty (no alerts), ?off=1 (module off), ?status=none (the overlay
 * not open and no goal counts; by default it's open and the follower goal is
 * at 23). Saving, tests and resets need a database and Redis.
 */
export const dynamic = 'force-dynamic';
export const metadata: Metadata = {
  title: 'Stream alerts dashboard preview',
  robots: { index: false },
};

const GUILD_ID = '100000000000000001';

function config(empty: boolean) {
  const goal = blankAlert('goal', 'followers100');
  const sub = blankAlert('event', 'subs', 'sub');
  const bits = blankAlert('event', 'bits500', 'bits');
  const twitch = blankAlert('twitch-goal', 'twitchgoals');
  return twitchChatConfigSchema.parse({
    channel: 'thesleepyfroggo',
    streamAlerts: {
      enabled: true,
      alerts: empty
        ? []
        : [
            { ...goal, name: 'Road to 100 followers', trigger: { ...goal.trigger, target: 100 } },
            twitch,
            sub,
            { ...bits, name: 'Bits ≥ 500', trigger: { ...bits.trigger, min: 500 } },
          ],
      raidParty: { enabled: true, minViewers: 5 },
    },
  });
}

export default async function StreamAlertsDashboardPreview({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (process.env.DASHBOARD_PREVIEW !== '1' || process.env.NODE_ENV === 'production') notFound();
  const query = await searchParams;
  const goalsScope: GoalsScope =
    query.goals === 'reconnect' ? 'reconnect' : query.goals === 'none' ? 'not-connected' : 'ok';

  return (
    <DashboardShell
      guildId={GUILD_ID}
      current={{ name: 'Ribbit Retreat', icon: null }}
      guilds={[{ id: GUILD_ID, name: 'Ribbit Retreat', icon: null }]}
      globallyOff={new Set()}
      mode="twitch"
      activeHref={`/servers/${GUILD_ID}/twitch/stream-alerts`}
    >
      <div className="flex flex-col gap-5">
        <PageHeader title="Stream Alerts">
          Alerts on stream when you reach a follower, sub or bits goal, for single follows, subs,
          cheers and raids if you like, and a raid party with music, pictures and flashing lights
          when someone raids. Every alert’s picture, sound, words and look are yours to pick.
        </PageHeader>
        <StreamAlertsEditor
          guildId={GUILD_ID}
          config={config(query.state === 'empty')}
          moduleEnabled={query.off !== '1'}
          overlayUrl={`http://localhost:3107/overlay/alerts/${GUILD_ID}-previewpreviewpreviewpreviewprev`}
          goalsScope={goalsScope}
          initialStatus={
            query.status === 'none'
              ? null
              : {
                  overlayOpen: true,
                  partyRunning: false,
                  live: true,
                  goals: [{ alertId: 'followers100', window: 'stream:preview', count: 23 }],
                }
          }
        />
      </div>
    </DashboardShell>
  );
}
