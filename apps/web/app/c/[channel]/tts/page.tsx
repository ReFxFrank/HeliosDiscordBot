import type { Metadata, Viewport } from 'next';
import type { SearchParams } from '../../../../lib/public-pages';
import { TtsPage, ttsMetadata, ttsViewport } from './tts-page';
import '../../../leaderboard/[guildId]/twitch/leaderboard.css';
import '../rewards.css';

export const dynamic = 'force-dynamic';

/**
 * /c/<channel>/tts. The homepage channel permanently redirects to its short
 * /tts (query kept); every other channel's is served here as before.
 */

type Params = Promise<{ channel: string }>;

export async function generateViewport({ params }: { params: Params }): Promise<Viewport> {
  return ttsViewport({ kind: 'long', channel: (await params).channel });
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  return ttsMetadata({ kind: 'long', channel: (await params).channel });
}

export default async function ViewerTtsPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Promise<SearchParams>;
}) {
  return <TtsPage route={{ kind: 'long', channel: (await params).channel }} searchParams={await searchParams} />;
}
