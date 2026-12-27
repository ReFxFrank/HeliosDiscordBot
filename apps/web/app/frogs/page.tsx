import type { Metadata, Viewport } from 'next';
import type { SearchParams } from '../../lib/public-pages';
import { FrogsPage, frogsMetadata, frogsViewport } from '../c/[channel]/frogs/frogs-page';
import '../leaderboard/[guildId]/twitch/leaderboard.css';
import '../c/[channel]/rewards.css';
import '../c/[channel]/frogs/frogs.css';

export const dynamic = 'force-dynamic';

/**
 * /frogs: the homepage channel's frog collection at its short address. A
 * plain 404 without a homepage channel (HOMEPAGE_CHANNEL) or while the frog
 * box is off, as on /c/<channel>/frogs.
 */

export function generateViewport(): Viewport {
  return frogsViewport({ kind: 'short' });
}

export async function generateMetadata(): Promise<Metadata> {
  return frogsMetadata({ kind: 'short' });
}

export default async function ShortFrogsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  return <FrogsPage route={{ kind: 'short' }} searchParams={await searchParams} />;
}
