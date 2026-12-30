import type { Metadata, Viewport } from 'next';
import { notFound } from 'next/navigation';
import { MinecraftPage } from '../../components/pond/minecraft/minecraft-page';
import { minecraftSite } from '../../components/pond/minecraft/site';
import { PublicShell } from '../../components/pond/public-shell';
import { loadHomepageSource, siteOrigin } from '../../lib/homepage';
import { HOMEPAGE_APPLE_ICON, HOMEPAGE_FAVICON } from '../../lib/homepage-metadata';
import { loadPublicEvents } from '../../lib/minecraft-events-live';
import {
  MINECRAFT_PAGE_PATH,
  MINECRAFT_SERVER_FALLBACK,
  isMinecraftEnabled,
  loadMinecraftView,
} from '../../lib/minecraft-stats';
import { getRedis } from '../../lib/redis';

/**
 * /minecraft: the community's All the Mods 10 server ("Minecraft Mondays"):
 * live status and how to join, the events and boss fights, the playtime leaderboard, the community goal,
 * the live map and the rules. 404 when MINECRAFT_STATS_URL=off.
 *
 * Rendered per request: the switch is read from the environment at run time
 * and the status must be current. The server's stats feed (and the ping
 * fallback) is fetched here on the server only, cached in memory and bounded
 * in time (lib/minecraft-stats.ts); the homepage settings (for the Discord
 * invite) come from the homepage's own short-lived cache.
 */
export const dynamic = 'force-dynamic';

export const viewport: Viewport = { themeColor: '#fbf3e4' };

const TITLE = `Minecraft Mondays · ${MINECRAFT_SERVER_FALLBACK.name}`;
const DESCRIPTION = `${MINECRAFT_SERVER_FALLBACK.name}’s ${MINECRAFT_SERVER_FALLBACK.modpack} Minecraft server: who’s online, boss fights and events, the playtime leaderboard, community goals, the live map and how to join.`;

export function generateMetadata(): Metadata {
  if (!isMinecraftEnabled()) return {};
  const origin = siteOrigin();
  const url = origin ? `${origin}${MINECRAFT_PAGE_PATH}` : undefined;
  return {
    title: { absolute: TITLE },
    description: DESCRIPTION,
    robots: { index: true, follow: true },
    icons: {
      icon: [{ url: HOMEPAGE_FAVICON, type: 'image/svg+xml' }],
      shortcut: HOMEPAGE_FAVICON,
      apple: [{ url: HOMEPAGE_APPLE_ICON, sizes: '180x180', type: 'image/png' }],
    },
    ...(url ? { alternates: { canonical: url } } : {}),
    openGraph: {
      type: 'website',
      siteName: MINECRAFT_SERVER_FALLBACK.name,
      title: TITLE,
      description: DESCRIPTION,
      ...(url ? { url } : {}),
    },
    twitter: { card: 'summary', title: TITLE, description: DESCRIPTION },
  };
}

export default async function MinecraftRoute() {
  if (!isMinecraftEnabled()) notFound();
  const [view, source, events] = await Promise.all([
    loadMinecraftView(),
    loadHomepageSource().catch(() => null),
    loadPublicEvents(getRedis),
  ]);
  if (!view) notFound();
  return (
    <PublicShell site={await minecraftSite(source)} className="pg-minecraft">
      <MinecraftPage
        view={view}
        invite={source?.homepage.discord.invite || null}
        discordName={source?.homepage.discord.name || null}
        events={events}
        now={Date.now()}
      />
    </PublicShell>
  );
}
