import { bonkOverlayKey, parseBonkOverlayStatus } from '@refx/shared';
import { broadcasterConnected, loadTwitchPage } from '../../../../../lib/twitch-page';
import { getRedis } from '../../../../../lib/redis';
import { freshBonkOverlayStatus } from '../../../../../lib/twitch-bonk';
import { ModelEditor } from '../../../../../components/twitch/model-editor';
import { PageHeader } from '../../../../../components/twitch/ui';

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
    <div className="flex flex-col gap-5">
      <PageHeader title="Model">
        Let chat and channel events play your VTube Studio model’s animations and expressions: a
        head pat on !headpat, a gift animation for gift subs, hair off for a while… It presses the
        model’s hotkeys through the Bonk overlay in OBS, so your VTube Studio keybinds don’t matter.
      </PageHeader>

      <ModelEditor
        guildId={id}
        config={config}
        moduleEnabled={enabled}
        broadcasterConnected={broadcaster}
        initialStatus={status}
      />
    </div>
  );
}
