import type { MetadataRoute } from 'next';
import { siteOrigin } from '../lib/homepage-env';
import { loadHomepageSource } from '../lib/homepage';

/**
 * robots.txt: the homepage may be crawled; the dashboard, overlays, APIs and
 * uploads never need to be (they also carry noindex). Read at run time so
 * HOMEPAGE_CHANNEL / DASHBOARD_URL from the environment count, and the
 * sitemap is only named when "/" really serves a homepage.
 */
export const dynamic = 'force-dynamic';

export default async function robots(): Promise<MetadataRoute.Robots> {
  const origin = siteOrigin();
  const homepage = origin ? await loadHomepageSource() : null;
  return {
    rules: {
      userAgent: '*',
      allow: '/',
      disallow: [
        '/servers',
        '/dashboard',
        '/account',
        '/admin',
        '/api/',
        '/overlay/',
        '/media/',
        '/dev-preview',
      ],
    },
    ...(origin && homepage ? { sitemap: `${origin}/sitemap.xml` } : {}),
  };
}
