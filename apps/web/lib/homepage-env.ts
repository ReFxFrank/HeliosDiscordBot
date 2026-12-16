import { homepageChannelLogin } from '@refx/shared';

/**
 * Homepage switches read from the environment at run time. No database, so
 * robots.txt, the sitemap and the dashboard can use them cheaply.
 */

/**
 * HOMEPAGE_CHANNEL as a Twitch login ("twitch.tv/Name" → "name"), or null when
 * unset/invalid. The bot reads it with the same parser (@refx/shared), so the
 * links it posts match the site's short addresses.
 */
export function homepageChannel(env: Record<string, string | undefined> = process.env): string | null {
  return homepageChannelLogin(env);
}

/** Whether the viewer rewards site (/c/<channel>) is switched on for this instance. */
export function viewerSiteEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.VIEWER_SITE_ENABLED === '1';
}

/** The public origin (DASHBOARD_URL, else AUTH_URL) for canonical links, or null. */
export function siteOrigin(env: Record<string, string | undefined> = process.env): string | null {
  const raw = env.DASHBOARD_URL ?? env.AUTH_URL;
  if (!raw) return null;
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.origin : null;
  } catch {
    return null;
  }
}
