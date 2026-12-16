import type { MetadataRoute } from 'next';
import { siteOrigin } from '../lib/homepage-env';
import { loadHomepageSource } from '../lib/homepage';

/**
 * sitemap.xml: just the homepage, and only when "/" actually serves one
 * (HOMEPAGE_CHANNEL set and held by a server here), never a URL that
 * redirects to the dashboard sign-in.
 */
export const dynamic = 'force-dynamic';

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const origin = siteOrigin();
  if (!origin || !(await loadHomepageSource())) return [];
  return [{ url: `${origin}/`, changeFrequency: 'weekly', priority: 1 }];
}
