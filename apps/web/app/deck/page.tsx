import type { Metadata, Viewport } from 'next';
import type { SearchParams } from '../../lib/public-pages';
import { DeckPage, deckMetadata, deckViewport } from '../c/[channel]/deck/deck-page';
import '../leaderboard/[guildId]/twitch/leaderboard.css';
import '../c/[channel]/rewards.css';

export const dynamic = 'force-dynamic';

/**
 * /deck: the homepage channel's mods' Frog Deck at its short address. A
 * plain 404 without a homepage channel (HOMEPAGE_CHANNEL) or while the deck
 * isn't open to mods, as on /c/<channel>/deck.
 */

export function generateViewport(): Viewport {
  return deckViewport({ kind: 'short' });
}

export async function generateMetadata(): Promise<Metadata> {
  return deckMetadata({ kind: 'short' });
}

export default async function ShortDeckPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  return <DeckPage route={{ kind: 'short' }} searchParams={await searchParams} />;
}
