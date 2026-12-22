import type { Metadata, Viewport } from 'next';
import { bonkOverlayKey, parseBonkOverlayStatus } from '@refx/shared';
import { loadTwitchPage } from '../../../../../../lib/twitch-page';
import { getRedis } from '../../../../../../lib/redis';
import { freshBonkOverlayStatus } from '../../../../../../lib/twitch-bonk';
import { DeckScreen } from '../../../../../../components/pond/deck-screen/deck-screen';
import { dashboardHref } from '../../../../../../lib/dashboard-paths';

/**
 * The Frog Deck alone, for a tablet, a phone, a second screen or an OBS
 * Custom Browser Dock. The [id] layout leaves the sidebar off this page.
 */

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Frog Deck',
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: '#a9cf8f',
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
};

export default async function TwitchDeckScreenPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const { config } = await loadTwitchPage(id);
  const statusRaw = await getRedis()
    .get(bonkOverlayKey(id))
    .catch(() => null);
  const status = freshBonkOverlayStatus(parseBonkOverlayStatus(statusRaw));

  return (
    <DeckScreen
      guildId={id}
      deck={config.deck}
      initialStatus={status}
      backHref={dashboardHref(id, '/twitch/deck')}
    />
  );
}
