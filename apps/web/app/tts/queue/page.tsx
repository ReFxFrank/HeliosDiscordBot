import type { Metadata, Viewport } from 'next';
import type { SearchParams } from '../../../lib/public-pages';
import { TtsQueuePage, ttsQueueMetadata, ttsQueueViewport } from '../../c/[channel]/tts/queue/tts-queue-page';
import '../../leaderboard/[guildId]/twitch/leaderboard.css';
import '../../c/[channel]/rewards.css';

export const dynamic = 'force-dynamic';

/**
 * /tts/queue: the homepage channel's mods' TTS approval page at its short
 * address. A plain 404 without a homepage channel (HOMEPAGE_CHANNEL) or while
 * its TTS is off, as on /c/<channel>/tts/queue.
 */

export function generateViewport(): Viewport {
  return ttsQueueViewport({ kind: 'short' });
}

export async function generateMetadata(): Promise<Metadata> {
  return ttsQueueMetadata({ kind: 'short' });
}

export default async function ShortTtsQueuePage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  return <TtsQueuePage route={{ kind: 'short' }} searchParams={await searchParams} />;
}
