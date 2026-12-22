import type { Metadata, Viewport } from 'next';
import { redirect } from 'next/navigation';
import { HomePage as PondHomePage } from '../components/pond/home/home-page';
import { homepageMetadata } from '../lib/homepage-metadata';
import { homepageChannel, loadHomepageView } from '../lib/homepage';
import { loadMinecraftCard, type MinecraftCardView } from '../lib/minecraft-stats';

/**
 * "/": the streamer's public homepage when HOMEPAGE_CHANNEL names a channel a
 * server here holds; otherwise straight on to the dashboard, as before. Never
 * asks anyone to sign in (the dashboard link lives in the footer).
 *
 * Rendered per request: HOMEPAGE_CHANNEL comes from the server's environment
 * at run time (a build-time render would bake in the build machine's env and
 * need the database during `next build`), and the live badge must be fresh.
 * It stays cheap and bounded: the settings and Twitch answers are cached in
 * memory (lib/homepage.ts, lib/twitch-channel-info.ts), the database gets
 * 1.5 s before the default content is served and Twitch 1.2 s in all before
 * the cached or offline state is, and the page and generateMetadata share one
 * lookup per request (loadHomepageView is wrapped in React's cache()).
 *
 * The Minecraft Mondays card is looked up alongside (lib/minecraft-stats.ts:
 * cached in memory, at most 1.5 s, and past that it says the status is
 * unknown), only on instances that have a homepage, and left out with
 * MINECRAFT_STATS_URL=off.
 */
export const dynamic = 'force-dynamic';

export const viewport: Viewport = { themeColor: '#fbf3e4' };

export async function generateMetadata(): Promise<Metadata> {
  const view = await loadHomepageView();
  return view ? homepageMetadata(view) : {};
}

export default async function HomePage() {
  const [view, minecraft] = await Promise.all([
    loadHomepageView(),
    homepageChannel()
      ? loadMinecraftCard().catch((): MinecraftCardView | null => null)
      : Promise.resolve(null),
  ]);
  if (!view) redirect('/servers');
  return <PondHomePage view={view} minecraft={minecraft} />;
}
