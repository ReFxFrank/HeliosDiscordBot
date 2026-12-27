import type { Metadata, Viewport } from 'next';
import type { SearchParams } from '../../../../lib/public-pages';
import { FrogsPage, frogsMetadata, frogsViewport } from './frogs-page';
import '../../../leaderboard/[guildId]/twitch/leaderboard.css';
import '../rewards.css';
import './frogs.css';

export const dynamic = 'force-dynamic';

/**
 * /c/<channel>/frogs. The homepage channel permanently redirects to its short
 * /frogs (query kept); every other channel's is served here.
 */

type Params = Promise<{ channel: string }>;

export async function generateViewport({ params }: { params: Params }): Promise<Viewport> {
  return frogsViewport({ kind: 'long', channel: (await params).channel });
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  return frogsMetadata({ kind: 'long', channel: (await params).channel });
}

export default async function ViewerFrogsPage({
  params,
  searchParams,
}: {
  params: Params;
  searchParams: Promise<SearchParams>;
}) {
  return (
    <FrogsPage
      route={{ kind: 'long', channel: (await params).channel }}
      searchParams={await searchParams}
    />
  );
}
