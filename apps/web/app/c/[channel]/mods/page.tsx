import type { Metadata, Viewport } from 'next';
import type { SearchParams } from '../../../../lib/public-pages';
import { ModsHubPage, modsHubMetadata, modsHubViewport } from './mods-hub-page';
import '../../../leaderboard/[guildId]/twitch/leaderboard.css';
import '../rewards.css';

export const dynamic = 'force-dynamic';

/**
 * /c/<channel>/mods: the mods' hub. The homepage channel permanently
 * redirects to its short /mods (query kept).
 */

type Params = Promise<{ channel: string }>;

export async function generateViewport({ params }: { params: Params }): Promise<Viewport> {
  return modsHubViewport({ kind: 'long', channel: (await params).channel });
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  return modsHubMetadata({ kind: 'long', channel: (await params).channel });
}

export default async function ViewerModsHubPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Promise<SearchParams>;
}) {
  return (
    <ModsHubPage
      route={{ kind: 'long', channel: (await params).channel }}
      searchParams={await searchParams}
    />
  );
}
