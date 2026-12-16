import type { Metadata, Viewport } from 'next';
import type { SearchParams } from '../../../../lib/public-pages';
import { LeaderboardPage, leaderboardMetadata, leaderboardViewport } from './leaderboard-page';
import './leaderboard.css';

export const dynamic = 'force-dynamic';

/**
 * /leaderboard/<guild>/twitch. The homepage channel's server permanently
 * redirects to its short /leaderboard (query kept); every other server's
 * board is served here as before.
 */

type Params = Promise<{ guildId: string }>;

export async function generateViewport({ params }: { params: Params }): Promise<Viewport> {
  return leaderboardViewport({ kind: 'long', guildId: (await params).guildId });
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  return leaderboardMetadata({ kind: 'long', guildId: (await params).guildId });
}

export default async function PublicTwitchLeaderboardPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Promise<SearchParams>;
}) {
  return (
    <LeaderboardPage
      route={{ kind: 'long', guildId: (await params).guildId }}
      searchParams={await searchParams}
    />
  );
}
