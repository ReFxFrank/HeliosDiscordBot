import type { Metadata, Viewport } from 'next';
import type { SearchParams } from '../../lib/public-pages';
import { CommandsPage, commandsMetadata, commandsViewport } from './[guildId]/commands-page';
import '../leaderboard/[guildId]/twitch/leaderboard.css';
import './[guildId]/commands.css';

export const dynamic = 'force-dynamic';

/**
 * /commands: the homepage channel's chat commands at their short address. A
 * plain 404 without a homepage channel (HOMEPAGE_CHANNEL) held by a server here.
 */

export async function generateViewport(): Promise<Viewport> {
  return commandsViewport({ kind: 'short' });
}

export async function generateMetadata(): Promise<Metadata> {
  return commandsMetadata({ kind: 'short' });
}

export default async function ShortCommandsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  return <CommandsPage route={{ kind: 'short' }} searchParams={await searchParams} />;
}
