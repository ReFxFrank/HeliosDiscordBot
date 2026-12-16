import type { Metadata, Viewport } from 'next';
import type { SearchParams } from '../../../lib/public-pages';
import { EmotesPage, emotesMetadata, emotesViewport } from './emotes-page';
import '../../leaderboard/[guildId]/twitch/leaderboard.css';
import '../../commands/[guildId]/commands.css';
import './emotes.css';

export const dynamic = 'force-dynamic';

/**
 * /emotes/<guild>. The homepage channel's server permanently redirects to
 * its short /emotes; every other server's gallery is served here as before.
 */

type Params = Promise<{ guildId: string }>;

export async function generateViewport({ params }: { params: Params }): Promise<Viewport> {
  return emotesViewport({ kind: 'long', guildId: (await params).guildId });
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  return emotesMetadata({ kind: 'long', guildId: (await params).guildId });
}

export default async function PublicEmotesPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Promise<SearchParams>;
}) {
  return (
    <EmotesPage route={{ kind: 'long', guildId: (await params).guildId }} searchParams={await searchParams} />
  );
}
