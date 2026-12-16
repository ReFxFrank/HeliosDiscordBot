import type { Metadata, Viewport } from 'next';
import type { SearchParams } from '../../../../lib/public-pages';
import { MePage, meMetadata, meViewport } from './me-page';
import '../../../leaderboard/[guildId]/twitch/leaderboard.css';
import '../rewards.css';

export const dynamic = 'force-dynamic';

/**
 * /c/<channel>/me. The homepage channel permanently redirects to its short
 * /rewards/me (query kept); every other channel's is served here as before.
 */

type Params = Promise<{ channel: string }>;

export async function generateViewport({ params }: { params: Params }): Promise<Viewport> {
  return meViewport({ kind: 'long', channel: (await params).channel });
}

export const metadata: Metadata = meMetadata;

export default async function ViewerMePage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Promise<SearchParams>;
}) {
  return <MePage route={{ kind: 'long', channel: (await params).channel }} searchParams={await searchParams} />;
}
