import type { Metadata, Viewport } from 'next';
import type { SearchParams } from '../../../../../lib/public-pages';
import { TtsQueuePage, ttsQueueMetadata, ttsQueueViewport } from './tts-queue-page';
import '../../../../leaderboard/[guildId]/twitch/leaderboard.css';
import '../../rewards.css';

export const dynamic = 'force-dynamic';

/**
 * /c/<channel>/tts/queue: the mods' TTS approval page. The homepage channel
 * permanently redirects to its short /tts/queue (query kept).
 */

type Params = Promise<{ channel: string }>;

export async function generateViewport({ params }: { params: Params }): Promise<Viewport> {
  return ttsQueueViewport({ kind: 'long', channel: (await params).channel });
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  return ttsQueueMetadata({ kind: 'long', channel: (await params).channel });
}

export default async function ViewerTtsQueuePage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Promise<SearchParams>;
}) {
  return <TtsQueuePage route={{ kind: 'long', channel: (await params).channel }} searchParams={await searchParams} />;
}
