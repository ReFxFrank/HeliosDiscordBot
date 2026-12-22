import { bonkOverlayKey, parseBonkOverlayStatus } from '@refx/shared';
import { broadcasterConnected, loadTwitchPage } from '../../../../../lib/twitch-page';
import { getRedis } from '../../../../../lib/redis';
import { freshBonkOverlayStatus } from '../../../../../lib/twitch-bonk';
import { ModelEditor } from '../../../../../components/twitch/model-editor';

export const dynamic = 'force-dynamic';

export default async function TwitchModelPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { config, enabled } = await loadTwitchPage(id);
  const [statusRaw, broadcaster] = await Promise.all([
    getRedis()
      .get(bonkOverlayKey(id))
      .catch(() => null),
    broadcasterConnected(config.channel),
  ]);
  const status = freshBonkOverlayStatus(parseBonkOverlayStatus(statusRaw));

  return (
    <ModelEditor
      guildId={id}
      config={config}
      moduleEnabled={enabled}
      broadcasterConnected={broadcaster}
      initialStatus={status}
    />
  );
}
