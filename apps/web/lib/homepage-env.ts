/**
 * Homepage switches read from the environment at run time. No imports, so
 * robots.txt, the sitemap and the dashboard can use them cheaply.
 */

const TWITCH_LOGIN = /^[a-z0-9_]{3,25}$/;

/** HOMEPAGE_CHANNEL as a Twitch login ("twitch.tv/Name" → "name"), or null when unset/invalid. */
export function homepageChannel(env: Record<string, string | undefined> = process.env): string | null {
  const login = (env.HOMEPAGE_CHANNEL ?? '')
    .trim()
    .toLowerCase()
    .replace(/^(https?:\/\/)?(www\.)?twitch\.tv\//, '')
    .replace(/^@/, '')
    .replace(/[/?#].*$/, '');
  return TWITCH_LOGIN.test(login) ? login : null;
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
