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
import { DeckDevicesCard } from '../../../../../components/twitch/deck/deck-devices';
import { readDeckDevicesSeen } from '../../../../../lib/frog-deck-device';
import { deckDeviceOrigin, deckDeviceRows } from '../../../../../lib/frog-deck-device-admin';
import { loadDeckConfig } from '../../../../../lib/frog-deck-press';
import { PageHeader } from '../../../../../components/twitch/ui';
import { dashboardHref } from '../../../../../lib/dashboard-paths';

export const dynamic = 'force-dynamic';

export default async function TwitchDeckPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  // The page's config has no devices (loadTwitchPage): the Devices card gets
  // its own rows, without nonces or full links.
  const { config } = await loadTwitchPage(id);
  const [statusRaw, modCheck, stored] = await Promise.all([
    getRedis()
      .get(bonkOverlayKey(id))
      .catch(() => null),
    config.channel
      ? ttsModCheck(id, config.channel).catch((): TtsModCheck => 'missing')
      : Promise.resolve<TtsModCheck>('missing'),
    loadDeckConfig(id).catch(() => null),
  ]);
  const status = freshBonkOverlayStatus(parseBonkOverlayStatus(statusRaw));

  const host = (await headers()).get('host') ?? '';
  const base = deckDeviceOrigin(process.env, host);
  const overlayUrl = `${base}/overlay/bonk/${await overlayLinkKey(id, 'bonk')}`;
  const devices = stored?.deck.devices ?? [];
  const seen = await readDeckDevicesSeen(
    getRedis(),
    id,
    devices.map((device) => device.id),
  ).catch(() => ({}));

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

      <DeckDevicesCard
        guildId={id}
        initialDevices={deckDeviceRows(id, devices, base, seen)}
        renderedAt={Date.now()}
        modsEnabled={config.deck.modsEnabled}
        installerHref={dashboardHref(id, '/twitch/deck/device')}
      />
    </div>
  );
}
