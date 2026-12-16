import type { Metadata, Viewport } from 'next';
import type { SearchParams } from '../../lib/public-pages';
import {
  LeaderboardPage,
  leaderboardMetadata,
  leaderboardViewport,
} from './[guildId]/twitch/leaderboard-page';
import './[guildId]/twitch/leaderboard.css';

export const dynamic = 'force-dynamic';

/**
 * /leaderboard: the homepage channel's Twitch leaderboard at its short
 * address (?sort=watch works as on the long one). A plain 404 without a
 * homepage channel (HOMEPAGE_CHANNEL) held by a server here.
 */

export async function generateViewport(): Promise<Viewport> {
  return leaderboardViewport({ kind: 'short' });
}

export async function generateMetadata(): Promise<Metadata> {
  return leaderboardMetadata({ kind: 'short' });
}

export default async function ShortTwitchLeaderboardPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  return <LeaderboardPage route={{ kind: 'short' }} searchParams={await searchParams} />;
}
