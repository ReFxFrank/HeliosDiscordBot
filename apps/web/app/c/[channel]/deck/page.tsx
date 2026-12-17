import type { Metadata, Viewport } from 'next';
import type { SearchParams } from '../../../../lib/public-pages';
import { DeckPage, deckMetadata, deckViewport } from './deck-page';
import '../../../leaderboard/[guildId]/twitch/leaderboard.css';
import '../rewards.css';

export const dynamic = 'force-dynamic';

/**
 * /c/<channel>/deck: the mods' Frog Deck. The homepage channel permanently
 * redirects to its short /deck (query kept).
 */

type Params = Promise<{ channel: string }>;

export async function generateViewport({ params }: { params: Params }): Promise<Viewport> {
  return deckViewport({ kind: 'long', channel: (await params).channel });
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  return deckMetadata({ kind: 'long', channel: (await params).channel });
}

export default async function ViewerDeckPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Promise<SearchParams>;
}) {
  return (
    <DeckPage
      route={{ kind: 'long', channel: (await params).channel }}
      searchParams={await searchParams}
    />
  );
}
