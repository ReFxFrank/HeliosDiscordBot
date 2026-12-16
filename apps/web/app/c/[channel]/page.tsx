import type { Metadata, Viewport } from 'next';
import type { SearchParams } from '../../../lib/public-pages';
import { RewardsPage, rewardsMetadata, rewardsViewport } from './rewards-page';
import '../../leaderboard/[guildId]/twitch/leaderboard.css';
import './rewards.css';

export const dynamic = 'force-dynamic';

/**
 * /c/<channel>. The homepage channel permanently redirects to its short
 * /rewards (query kept); every other channel's site is served here as before.
 */

type Params = Promise<{ channel: string }>;

export async function generateViewport({ params }: { params: Params }): Promise<Viewport> {
  return rewardsViewport({ kind: 'long', channel: (await params).channel });
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  return rewardsMetadata({ kind: 'long', channel: (await params).channel });
}

export default async function ViewerRewardsPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Promise<SearchParams>;
}) {
  return (
    <RewardsPage route={{ kind: 'long', channel: (await params).channel }} searchParams={await searchParams} />
  );
}
