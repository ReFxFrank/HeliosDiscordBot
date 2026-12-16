import type { Metadata, Viewport } from 'next';
import type { SearchParams } from '../../lib/public-pages';
import { EmotesPage, emotesMetadata, emotesViewport } from './[guildId]/emotes-page';
import '../leaderboard/[guildId]/twitch/leaderboard.css';
import '../commands/[guildId]/commands.css';
import './[guildId]/emotes.css';

export const dynamic = 'force-dynamic';

/**
 * /emotes: the homepage channel's emotes at their short address. A plain 404
 * without a homepage channel (HOMEPAGE_CHANNEL) held by a server here.
 */

export async function generateViewport(): Promise<Viewport> {
  return emotesViewport({ kind: 'short' });
}

export async function generateMetadata(): Promise<Metadata> {
  return emotesMetadata({ kind: 'short' });
}

export default async function ShortEmotesPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  return <EmotesPage route={{ kind: 'short' }} searchParams={await searchParams} />;
}
