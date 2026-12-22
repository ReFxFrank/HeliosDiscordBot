import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { DashboardShell } from '../../../components/dashboard-shell';
import { DECK_DEVICE_FIRMWARE_MANIFEST } from '@refx/shared';
import { DeckDeviceInstaller } from '../../../components/twitch/deck/deck-device-installer';
import { DeckDevicesCard } from '../../../components/twitch/deck/deck-devices';
import { DeckEditor } from '../../../components/twitch/deck/deck-editor';
import { DeckScreen } from '../../../components/pond/deck-screen/deck-screen';
import { PageHeader } from '../../../components/twitch/ui';
import {
  PREVIEW_GUILD_ID,
  manyButtons,
  previewConfig,
  previewDevices,
  previewStatus,
} from './fixtures';

/**
 * DEV ONLY: the dashboard's Frog Deck with made-up buttons and a made-up
 * overlay (OBS connected with the scenes Starting Soon, Live, BRB and Ending,
 * Mic/Aux muted, BGM playing, streaming; VTube Studio with Cry, Hearts and
 * Angry), so its look can be checked without a database, OBS or VTube
 * Studio. The same gate as /dev-preview. Presses, Test and Save answer
 * locally. Options: ?state=empty (no buttons: the starter offer),
 * ?state=disconnected (the overlay can't reach OBS), ?state=nooverlay (the
 * overlay isn't open), ?state=many (32 buttons with long names), ?cols=3 to 6,
 * ?edit=1 (opens in edit mode), ?screen=1 (the full-screen page; there also
 * ?press=warn|fail, how presses are answered), ?mods=off (mods' deck switched off),
 * ?modcheck=reconnect|missing, ?app=streamlabs (the overlay talks to
 * Streamlabs Desktop instead of OBS: Streamlabs pills, no media, and the
 * Connect your streaming app card on its Streamlabs steps), ?devices=none (the
 * Devices card with no devices yet), ?installer=1 (the Set up a Frog Deck
 * device page; &manifest=/path.json tries another manifest). The Devices
 * card shows hers and a mod's.
 */
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Frog Deck preview', robots: { index: false } };

export default async function FrogDeckPreview({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (process.env.DASHBOARD_PREVIEW !== '1' || process.env.NODE_ENV === 'production') notFound();
  const query = await searchParams;
  const state = typeof query.state === 'string' ? query.state : '';
  const config = previewConfig({ empty: state === 'empty', modsEnabled: query.mods !== 'off' });
  if (state === 'many') config.deck.buttons = manyButtons(config.deck.buttons);
  if (Number(query.cols)) config.deck.columns = Number(query.cols);
  const status =
    state === 'nooverlay'
      ? null
      : previewStatus(
          state === 'disconnected' ? 'unreachable' : 'connected',
          query.app === 'streamlabs' ? 'streamlabs' : 'obs',
        );
  const base = 'https://thesleepyfroggo.com';
  const renderedAt = Date.now();

  if (query.screen === '1') {
    return (
      <DeckScreen
        guildId={PREVIEW_GUILD_ID}
        deck={config.deck}
        initialStatus={status}
        backHref="/dev-preview/frog-deck"
        demo={query.press === 'warn' || query.press === 'fail' ? query.press : true}
      />
    );
  }

  return (
    <DashboardShell
      guildId={PREVIEW_GUILD_ID}
      current={{ name: 'Ribbit Retreat', icon: null }}
      guilds={[{ id: PREVIEW_GUILD_ID, name: 'Ribbit Retreat', icon: null }]}
      globallyOff={new Set()}
      mode="twitch"
      activeHref={`/servers/${PREVIEW_GUILD_ID}/twitch/deck`}
    >
      {query.installer === '1' ? (
        <div className="flex flex-col gap-5">
          <PageHeader title="Set up a Frog Deck device">
            Turn a “Cheap Yellow Display” (ESP32-2432S028R) into a Frog Deck you can touch.
          </PageHeader>
          <DeckDeviceInstaller
            manifest={
              typeof query.manifest === 'string' && query.manifest.startsWith('/')
                ? query.manifest
                : DECK_DEVICE_FIRMWARE_MANIFEST
            }
            deckHref="/dev-preview/frog-deck"
          />
        </div>
      ) : (
        <div className="flex flex-col gap-5">
          <PageHeader title="Frog Deck">
            Your own stream deck: buttons that switch OBS scenes, mute your mic, end the stream,
            play your model’s expressions and more. Press them here, full screen on a tablet or
            phone, or in an OBS dock. Your mods can have a deck too.
          </PageHeader>
          <DeckEditor
            guildId={PREVIEW_GUILD_ID}
            config={config}
            initialStatus={status}
            overlayUrl={`${base}/overlay/bonk/preview-key`}
            screenUrl="/dev-preview/frog-deck?screen=1"
            modDeckUrl={`${base}/deck`}
            modCheck={
              query.modcheck === 'reconnect' || query.modcheck === 'missing' ? query.modcheck : 'ok'
            }
            demo
            startEditing={query.edit === '1'}
          />
          <DeckDevicesCard
            guildId={PREVIEW_GUILD_ID}
            initialDevices={query.devices === 'none' ? [] : previewDevices(renderedAt)}
            renderedAt={renderedAt}
            modsEnabled={config.deck.modsEnabled}
            installerHref="/dev-preview/frog-deck?installer=1"
            demo
          />
        </div>
      )}
    </DashboardShell>
  );
}
