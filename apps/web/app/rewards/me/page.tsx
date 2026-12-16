import type { Metadata, Viewport } from 'next';
import type { SearchParams } from '../../../lib/public-pages';
import { MePage, meMetadata, meViewport } from '../../c/[channel]/me/me-page';
import '../../leaderboard/[guildId]/twitch/leaderboard.css';
import '../../c/[channel]/rewards.css';

export const dynamic = 'force-dynamic';

/** /rewards/me: the homepage channel's "My rewards" page at its short address. */

export function generateViewport(): Viewport {
  return meViewport({ kind: 'short' });
}

export const metadata: Metadata = meMetadata;

export default async function ShortViewerMePage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  return <MePage route={{ kind: 'short' }} searchParams={await searchParams} />;
}
