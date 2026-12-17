import { headers } from 'next/headers';
import { overlayLinkKey, prisma } from '@refx/database';
import { TWITCH_BROADCASTER_GOAL_SCOPES } from '@refx/shared';
import { loadTwitchPage } from '../../../../../lib/twitch-page';
import { streamAlertsStatus } from '../../../../../lib/stream-alert-actions';
import { StreamAlertsEditor } from '../../../../../components/twitch/stream-alerts/editor';
import type { GoalsScope } from '../../../../../components/twitch/stream-alerts/twitch-goals-panel';
import { PageHeader } from '../../../../../components/twitch/ui';

export const dynamic = 'force-dynamic';

export default async function TwitchStreamAlertsPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const { config, enabled } = await loadTwitchPage(id);
  const [owner, status, key] = await Promise.all([
    config.channel
      ? prisma.twitchAccount
          .findFirst({
            where: { id: { startsWith: 'broadcaster:' }, login: config.channel },
            select: { scopes: true },
          })
          .catch(() => null)
      : Promise.resolve(null),
    // The overlay's heartbeat, a running party and each goal's count; the page polls for more.
    streamAlertsStatus(id).catch(() => null),
    overlayLinkKey(id, 'alerts'),
  ]);
  const goalsScope: GoalsScope = !owner
    ? 'not-connected'
    : TWITCH_BROADCASTER_GOAL_SCOPES.every((scope) => owner.scopes.includes(scope))
      ? 'ok'
      : 'reconnect';
  const host = (await headers()).get('host') ?? '';
  const base = (process.env.AUTH_URL ?? `https://${host}`).replace(/\/+$/, '');
  const overlayUrl = `${base}/overlay/alerts/${key}`;

  return (
    <div className="flex flex-col gap-5">
      <PageHeader title="Stream Alerts">
        Alerts on stream when you reach a follower, sub or bits goal, for single follows, subs,
        cheers and raids if you like, and a raid party with music, pictures and flashing lights when
        someone raids. Every alert’s picture, sound, words and look are yours to pick.
      </PageHeader>

      <StreamAlertsEditor
        guildId={id}
        config={config}
        moduleEnabled={enabled}
        overlayUrl={overlayUrl}
        goalsScope={goalsScope}
        initialStatus={status}
      />
    </div>
  );
}
