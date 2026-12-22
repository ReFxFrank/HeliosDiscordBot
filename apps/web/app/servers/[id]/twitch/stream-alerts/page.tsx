import { headers } from 'next/headers';
import { overlayLinkKey, prisma } from '@refx/database';
import { TWITCH_BROADCASTER_GOAL_SCOPES } from '@refx/shared';
import { loadTwitchPage } from '../../../../../lib/twitch-page';
import { streamAlertsStatus } from '../../../../../lib/stream-alert-actions';
import { StreamAlertsEditor } from '../../../../../components/twitch/stream-alerts/editor';
import type { GoalsScope } from '../../../../../components/twitch/stream-alerts/twitch-goals-panel';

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
    <StreamAlertsEditor
      guildId={id}
      config={config}
      moduleEnabled={enabled}
      overlayUrl={overlayUrl}
      goalsScope={goalsScope}
      initialStatus={status}
    />
  );
}
