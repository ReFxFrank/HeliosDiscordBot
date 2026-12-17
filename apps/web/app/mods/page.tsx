import type { Metadata, Viewport } from 'next';
import type { SearchParams } from '../../lib/public-pages';
import { ModsHubPage, modsHubMetadata, modsHubViewport } from '../c/[channel]/mods/mods-hub-page';
import '../leaderboard/[guildId]/twitch/leaderboard.css';
import '../c/[channel]/rewards.css';

export const dynamic = 'force-dynamic';

/**
 * /mods: the homepage channel's mods' hub at its short address, where the
 * top bar's Mods button goes. A plain 404 without a homepage channel
 * (HOMEPAGE_CHANNEL) or while the viewer site is off, as on /c/<channel>/mods.
 */

export function generateViewport(): Viewport {
  return modsHubViewport({ kind: 'short' });
}

export async function generateMetadata(): Promise<Metadata> {
  return modsHubMetadata({ kind: 'short' });
}

export default async function ShortModsHubPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  return <ModsHubPage route={{ kind: 'short' }} searchParams={await searchParams} />;
}
