import { headers } from 'next/headers';
import { overlayLinkKey } from '@refx/database';
import { bonkOverlayKey, parseBonkOverlayStatus } from '@refx/shared';
import { loadTwitchPage } from '../../../../../lib/twitch-page';
import { getRedis } from '../../../../../lib/redis';
import { freshBonkOverlayStatus } from '../../../../../lib/twitch-bonk';
import { viewerSiteUrl } from '../../../../../lib/viewer-site';
import type { TtsModCheck } from '../../../../../lib/tts-queue';
import { ttsModCheck } from '../../../../../lib/viewer-tts-queue';
import { DeckEditor } from '../../../../../components/twitch/deck/deck-editor';
import { PageHeader } from '../../../../../components/twitch/ui';
import { dashboardHref } from '../../../../../lib/dashboard-paths';

export const dynamic = 'force-dynamic';

export default async function TwitchDeckPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { config } = await loadTwitchPage(id);
  const [statusRaw, modCheck] = await Promise.all([
    getRedis()
      .get(bonkOverlayKey(id))
      .catch(() => null),
    config.channel
      ? ttsModCheck(id, config.channel).catch((): TtsModCheck => 'missing')
      : Promise.resolve<TtsModCheck>('missing'),
  ]);
  const status = freshBonkOverlayStatus(parseBonkOverlayStatus(statusRaw));

  const host = (await headers()).get('host') ?? '';
  const base = (process.env.AUTH_URL ?? `https://${host}`).replace(/\/+$/, '');
  const overlayUrl = `${base}/overlay/bonk/${await overlayLinkKey(id, 'bonk')}`;

  return (
    <div className="flex flex-col gap-5">
      <PageHeader title="Frog Deck">
        Your own stream deck: buttons that switch OBS scenes, mute your mic, end the stream, play
        your model’s expressions and more. Press them here, full screen on a tablet or phone, or in
        an OBS dock. Your mods can have a deck too.
      </PageHeader>

      <DeckEditor
        guildId={id}
        config={config}
        initialStatus={status}
        overlayUrl={overlayUrl}
        screenUrl={`${base}${dashboardHref(id, '/twitch/deck/screen')}`}
        modDeckUrl={
          config.channel ? viewerSiteUrl(config.channel, host || null, process.env, 'deck') : null
        }
        modCheck={modCheck}
      />
    </div>
  );
}
