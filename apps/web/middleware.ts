import { NextResponse, type NextRequest } from 'next/server';
import { homeGuildId, longDashboardPath, shortDashboardPath } from './lib/dashboard-paths';
import { hostName, isLegacyHost } from './lib/legacy-hosts';

/**
 * Paths an old address (LEGACY_OVERLAY_HOSTS) still serves: the OBS overlays
 * and the endpoints they call. Everything else there is switched off, so the
 * dashboard, sign-in and public pages only answer on the canonical address.
 * Static files and /_next never reach this middleware (see the matcher).
 */
export const LEGACY_OVERLAY_PREFIXES = [
  '/overlay/',
  '/api/bonk/',
  '/api/counters/',
  '/api/frog-box/',
  '/api/reward-alerts/',
  '/api/songs/',
  '/api/stream-alerts/',
  '/api/tts/',
  '/media/',
] as const;

/**
 * The Frog Deck device's endpoints (/api/deck-device/<key>/<endpoint>).
 * Canonical host only: they're not in LEGACY_OVERLAY_PREFIXES.
 */
export const DECK_DEVICE_API_PREFIX = '/api/deck-device/';

/** The canonical origin (DASHBOARD_URL, else AUTH_URL), or null when unset or invalid. */
function canonicalUrl(): URL | null {
  const raw = process.env.DASHBOARD_URL ?? process.env.AUTH_URL;
  if (!raw) return null;
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

function requestHost(request: NextRequest): string {
  return hostName(request.headers.get('host') ?? request.nextUrl.host);
}

/**
 * Host handling, then forward the pathname as a header so server components
 * (the guild layout) can read the current route — used to hard-block config
 * pages for modules the owner has globally disabled.
 *
 * - `www.<canonical host>` redirects to the canonical host.
 * - A host in LEGACY_OVERLAY_HOSTS only serves LEGACY_OVERLAY_PREFIXES and
 *   answers everything else with a plain 404 naming the new address.
 * - With HOMEPAGE_GUILD_ID set, /dashboard/… is rewritten to that server's
 *   /servers/<id>/… route, and page loads of the long form redirect to the
 *   short one (lib/dashboard-paths.ts) with an uncached 307, so turning the
 *   feature off takes effect at once. API, overlay and other servers' paths
 *   are never touched.
 *
 * Only dashboard pages (/servers/…) get the pathname header, and a
 * client-sent copy is always dropped. Overlay and other public paths carry
 * secret keys (/overlay/tts/<key>, /api/tts/<key>…), and a header holding
 * one could end up in an error report.
 */
export function middleware(request: NextRequest): NextResponse {
  const { pathname, search } = request.nextUrl;
  const host = requestHost(request);
  const canonical = canonicalUrl();

  if (canonical && host === `www.${canonical.hostname.toLowerCase()}`) {
    return NextResponse.redirect(new URL(`${pathname}${search}`, canonical.origin), 308);
  }

  if (isLegacyHost(host)) {
    const allowed = LEGACY_OVERLAY_PREFIXES.some((prefix) => pathname.startsWith(prefix));
    if (!allowed) {
      const moved = canonical ? ` This site has moved to ${canonical.origin}.` : '';
      return new NextResponse(`Not found.${moved}\n`, {
        status: 404,
        headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' },
      });
    }
  }

  const headers = new Headers(request.headers);

  // The Frog Deck device's API: its key is its only auth (no dashboard
  // sign-in, no /dashboard rewrites), and the key must never end up in a
  // header that could reach an error report.
  if (pathname.startsWith(DECK_DEVICE_API_PREFIX)) {
    headers.delete('x-pathname');
    return NextResponse.next({ request: { headers } });
  }

  const home = homeGuildId();

  // The homepage server's short dashboard address: served by the real
  // /servers/<id>/… route (any method, so its buttons' server actions and
  // client navigations work), while the address bar keeps /dashboard/….
  const route = longDashboardPath(pathname, home);
  if (route) {
    headers.set('x-pathname', route);
    return NextResponse.rewrite(new URL(`${route}${search}`, request.url), {
      request: { headers },
    });
  }

  // Its long address moves to the short one: page loads and client
  // navigations only (Next follows a redirected RSC fetch and shows the new
  // address). Never a POST, so server actions sent from a page still open
  // on the long address keep working.
  // Temporary (307) and never cached: this depends on HOMEPAGE_GUILD_ID, so a
  // browser or OBS dock must not remember it. Unset or change the variable
  // and the long links work again straight away, with no stale redirect to a
  // /dashboard address that no longer exists.
  const short = shortDashboardPath(pathname, home);
  if (short && isPageRequest(request)) {
    const res = NextResponse.redirect(new URL(`${short}${search}`, request.url), 307);
    res.headers.set('cache-control', 'no-store');
    return res;
  }

  if (pathname.startsWith('/servers/')) headers.set('x-pathname', pathname);
  else headers.delete('x-pathname');
  return NextResponse.next({ request: { headers } });
}

/** A GET/HEAD that isn't a server action: safe to answer with a redirect. */
function isPageRequest(request: NextRequest): boolean {
  const read = request.method === 'GET' || request.method === 'HEAD';
  return read && !request.headers.has('next-action');
}

export const config = {
  // Node runtime so the env vars above are read when the server runs, not baked in at build.
  runtime: 'nodejs',
  // Everything except Next internals and static files (favicon, images, …).
  // Uploads (/api/servers/<id>/media) stay out too: Next copies the body of
  // every request it runs middleware for, and doesn't wait for the copy, so a
  // file still arriving reached the upload route without its first part.
  // The video editor's routes (/api/servers/<id>/editor) take files too, and
  // check the sign-in by themselves.
  // The Minecraft agent's endpoint (/api/mc-agent) stays out for the same
  // reason; its route turns the old addresses away by itself.
  matcher: [
    '/((?!_next/|api/servers/[^/]+/media$|api/servers/[^/]+/editor(?:/|$)|api/mc-agent/|.*\\..*).*)',
  ],
};
