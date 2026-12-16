import type { Metadata, Viewport } from 'next';
import type { SearchParams } from '../../lib/public-pages';
import { RewardsPage, rewardsMetadata, rewardsViewport } from '../c/[channel]/rewards-page';
import '../leaderboard/[guildId]/twitch/leaderboard.css';
import '../c/[channel]/rewards.css';

export const dynamic = 'force-dynamic';

/**
 * /rewards: the homepage channel's viewer rewards site at its short address.
 * A plain 404 without a homepage channel (HOMEPAGE_CHANNEL) or while its site
 * is closed, as on /c/<channel>.
 */

export function generateViewport(): Viewport {
  return rewardsViewport({ kind: 'short' });
}

export async function generateMetadata(): Promise<Metadata> {
  return rewardsMetadata({ kind: 'short' });
}

export default async function ShortRewardsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  return <RewardsPage route={{ kind: 'short' }} searchParams={await searchParams} />;
}
