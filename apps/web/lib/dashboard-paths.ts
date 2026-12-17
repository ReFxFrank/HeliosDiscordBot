/**
 * Short dashboard addresses for the homepage's own server.
 *
 * Every server's dashboard lives at /servers/<guildId>/…. The server named by
 * HOMEPAGE_GUILD_ID (the streamer's own, on her own domain) also answers at
 * /dashboard/… instead: /dashboard is /servers/<id>, /dashboard/twitch/deck is
 * /servers/<id>/twitch/deck, and so on for every page. The middleware rewrites
 * the short address to the real route (no page is duplicated) and sends that
 * server's long page addresses to the short ones with an uncached 307.
 *
 * Pure functions with no imports, so the middleware, server components and
 * client components can all use them. Client code never reads process.env
 * (it isn't there in the browser): it gets the id from DashboardLinksProvider.
 */

/** The homepage server's short dashboard address. */
export const SHORT_DASHBOARD_PATH = '/dashboard';

const SNOWFLAKE = /^\d{17,20}$/;

/** HOMEPAGE_GUILD_ID when it is a Discord server id, else null (short addresses off). */
export function parseHomeGuildId(raw: string | null | undefined): string | null {
  const id = (raw ?? '').trim();
  return SNOWFLAKE.test(id) ? id : null;
}

/** Read HOMEPAGE_GUILD_ID at run time (server and middleware only). */
export function homeGuildId(env: Record<string, string | undefined> = process.env): string | null {
  return parseHomeGuildId(env.HOMEPAGE_GUILD_ID);
}

/**
 * A dashboard page's path: `rest` is what follows /servers/<id> (''
 * for the overview, '/twitch/deck', '/twitch/analytics?range=7', …). The
 * homepage server gets the short form, every other server the long one.
 */
export function dashboardPath(guildId: string, rest: string, home: string | null): string {
  const tail = rest === '' || rest.startsWith('/') || rest.startsWith('?') ? rest : `/${rest}`;
  if (home && guildId === home) return `${SHORT_DASHBOARD_PATH}${tail}`;
  return `/servers/${guildId}${tail}`;
}

/**
 * dashboardPath with HOMEPAGE_GUILD_ID read from the environment: for server
 * components, route handlers and server actions. Client components use
 * useDashboardPath (components/dashboard-links.tsx) instead.
 */
export function dashboardHref(guildId: string, rest = ''): string {
  return dashboardPath(guildId, rest, homeGuildId());
}

/** The short address → the real route (/dashboard/x → /servers/<home>/x), else null. */
export function longDashboardPath(pathname: string, home: string | null): string | null {
  if (!home) return null;
  if (pathname === SHORT_DASHBOARD_PATH) return `/servers/${home}`;
  if (pathname.startsWith(`${SHORT_DASHBOARD_PATH}/`)) {
    return `/servers/${home}${pathname.slice(SHORT_DASHBOARD_PATH.length)}`;
  }
  return null;
}

/** The homepage server's long address → its short one, else null (other servers, other pages). */
export function shortDashboardPath(pathname: string, home: string | null): string | null {
  if (!home) return null;
  const long = `/servers/${home}`;
  if (pathname === long) return SHORT_DASHBOARD_PATH;
  if (!pathname.startsWith(`${long}/`)) return null;
  return `${SHORT_DASHBOARD_PATH}${pathname.slice(long.length)}`;
}

/**
 * The real route for either form, so "which page is this" checks (the
 * sidebar's active link, the Discord | Twitch switch) read the same whether
 * the address bar holds /dashboard/… or /servers/<id>/….
 */
export function dashboardRoutePath(pathname: string, home: string | null): string {
  return longDashboardPath(pathname, home) ?? pathname;
}

const RETURN_PATH = /^\/(?:dashboard|servers\/\d{17,20})(?:\/[A-Za-z0-9_-]+)*$/;

/**
 * A dashboard page to come back to after signing in, or null. Only a plain
 * same-site dashboard path passes (no query, no `//`, no other pages), so the
 * value from ?next= can never send anyone off the site.
 */
export function safeDashboardReturnPath(raw: string | null | undefined): string | null {
  return typeof raw === 'string' && RETURN_PATH.test(raw) ? raw : null;
}

/** The sign-in page, asked to come back to `returnTo` (a dashboard path) afterwards. */
export function signInPath(returnTo: string | null): string {
  const back = safeDashboardReturnPath(returnTo);
  return back ? `/servers?next=${encodeURIComponent(back)}` : '/servers';
}
