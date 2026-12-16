import type { Metadata, Viewport } from 'next';
import type { SearchParams } from '../../../lib/public-pages';
import { CommandsPage, commandsMetadata, commandsViewport } from './commands-page';
import '../../leaderboard/[guildId]/twitch/leaderboard.css';
import './commands.css';

export const dynamic = 'force-dynamic';

/**
 * /commands/<guild>. The homepage channel's server permanently redirects to
 * its short /commands; every other server's list is served here as before.
 */

type Params = Promise<{ guildId: string }>;

export async function generateViewport({ params }: { params: Params }): Promise<Viewport> {
  return commandsViewport({ kind: 'long', guildId: (await params).guildId });
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  return commandsMetadata({ kind: 'long', guildId: (await params).guildId });
}

export default async function PublicCommandsPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Promise<SearchParams>;
}) {
  return (
    <CommandsPage route={{ kind: 'long', guildId: (await params).guildId }} searchParams={await searchParams} />
  );
}
