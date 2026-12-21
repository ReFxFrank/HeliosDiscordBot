import type { MetadataRoute } from 'next';
import { siteOrigin } from '../lib/homepage-env';
import { loadHomepageSource } from '../lib/homepage';
import { MINECRAFT_PAGE_PATH, isMinecraftEnabled } from '../lib/minecraft-stats';

/**
 * sitemap.xml: the homepage, and only when "/" actually serves one
 * (HOMEPAGE_CHANNEL set and held by a server here), never a URL that
 * redirects to the dashboard sign-in. With it, the Minecraft Mondays page
 * (/minecraft) unless that's switched off (MINECRAFT_STATS_URL=off).
 */
export const dynamic = 'force-dynamic';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const origin = siteOrigin();
  if (!origin || !(await loadHomepageSource())) return [];
  return [
    { url: `${origin}/`, changeFrequency: 'weekly', priority: 1 },
    ...(isMinecraftEnabled()
      ? [
          {
            url: `${origin}${MINECRAFT_PAGE_PATH}`,
            changeFrequency: 'daily' as const,
            priority: 0.6,
          },
        ]
      : []),
  ];
}
