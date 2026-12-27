import { headers } from 'next/headers';
import { overlayLinkKey, recentFrogChanges } from '@refx/database';
import { getRedis } from '../../../../../lib/redis';
import {
  FROGS_RECENT_SHOWN,
  frogChangeItem,
  readFrogOverlayStatus,
} from '../../../../../lib/twitch-frogs';
import { loadTwitchPage } from '../../../../../lib/twitch-page';
import { FrogsEditor } from '../../../../../components/twitch/frogs-editor';
import { PageHeader } from '../../../../../components/twitch/ui';

export const dynamic = 'force-dynamic';

export default async function TwitchFrogsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { config, enabled } = await loadTwitchPage(id);
  const [changes, status, key] = await Promise.all([
    recentFrogChanges(id, FROGS_RECENT_SHOWN),
    readFrogOverlayStatus(getRedis(), id),
    overlayLinkKey(id, 'frogs'),
  ]);
  const host = (await headers()).get('host') ?? '';
  const base = (process.env.AUTH_URL ?? `https://${host}`).replace(/\/+$/, '');
  const now = Date.now();

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Frogs">
        Viewers spend {config.points.name.trim() || 'points'} on a mystery box, it opens on stream,
        and the frog inside joins their collection for good.
      </PageHeader>
      <FrogsEditor
        guildId={id}
        config={config}
        moduleEnabled={enabled}
        overlayUrl={`${base}/overlay/frogs/${key}`}
        status={status}
        recent={changes.map((row) => frogChangeItem(row, now))}
      />
    </div>
  );
}
