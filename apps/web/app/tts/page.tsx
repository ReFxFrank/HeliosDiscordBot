import type { Metadata, Viewport } from 'next';
import type { SearchParams } from '../../lib/public-pages';
import { TtsPage, ttsMetadata, ttsViewport } from '../c/[channel]/tts/tts-page';
import '../leaderboard/[guildId]/twitch/leaderboard.css';
import '../c/[channel]/rewards.css';

export const dynamic = 'force-dynamic';

/**
 * /tts: the homepage channel's website TTS page at its short address. A
 * plain 404 without a homepage channel (HOMEPAGE_CHANNEL) or while its TTS
 * page is closed, as on /c/<channel>/tts.
 */

export function generateViewport(): Viewport {
  return ttsViewport({ kind: 'short' });
}

export async function generateMetadata(): Promise<Metadata> {
  return ttsMetadata({ kind: 'short' });
}

export default async function ShortTtsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  return <TtsPage route={{ kind: 'short' }} searchParams={await searchParams} />;
}
