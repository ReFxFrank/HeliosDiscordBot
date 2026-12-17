import type { Metadata } from 'next';
import { DECK_DEVICE_FIRMWARE_MANIFEST } from '@refx/shared';
import { DeckDeviceInstaller } from '../../../../../../components/twitch/deck/deck-device-installer';
import { PageHeader } from '../../../../../../components/twitch/ui';
import { dashboardHref } from '../../../../../../lib/dashboard-paths';
import { loadTwitchPage } from '../../../../../../lib/twitch-page';

/**
 * "Set up a Frog Deck device": install the firmware on a Cheap Yellow
 * Display over USB (ESP Web Tools, Chrome or Edge on a computer), then link
 * it to the deck from a phone. The same access as the Frog Deck page. The
 * firmware files are static (public/firmware/frog-deck/), built by
 * firmware/frog-deck/build.
 */

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Set up a Frog Deck device',
  robots: { index: false, follow: false },
};

export default async function TwitchDeckDevicePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  await loadTwitchPage(id);
  return (
    <div className="flex flex-col gap-5">
      <PageHeader title="Set up a Frog Deck device">
        Turn a “Cheap Yellow Display” (ESP32-2432S028R) into a Frog Deck you can touch: it shows
        your deck’s buttons and presses them, the same as the dashboard. Whoever builds it does this
        once per device.
      </PageHeader>
      <DeckDeviceInstaller
        manifest={DECK_DEVICE_FIRMWARE_MANIFEST}
        deckHref={dashboardHref(id, '/twitch/deck')}
      />
    </div>
  );
}
