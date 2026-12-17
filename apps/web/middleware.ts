import { NextResponse, type NextRequest } from 'next/server';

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
  '/api/reward-alerts/',
  '/api/songs/',
  '/api/tts/',
  '/media/',
] as const;

function listEnv(name: string): string[] {
  return (process.env[name] ?? '')
    .split(',')
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean);
}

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
  return (request.headers.get('host') ?? request.nextUrl.host).toLowerCase().replace(/:\d+$/, '');
}

/**
 * Host handling, then forward the pathname as a header so server components
 * (the guild layout) can read the current route — used to hard-block config
 * pages for modules the owner has globally disabled.
 *
 * - `www.<canonical host>` redirects to the canonical host.
 * - A host in LEGACY_OVERLAY_HOSTS only serves LEGACY_OVERLAY_PREFIXES and
 *   answers everything else with a plain 404 naming the new address.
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

  if (listEnv('LEGACY_OVERLAY_HOSTS').includes(host)) {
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
  if (pathname.startsWith('/servers/')) headers.set('x-pathname', pathname);
  else headers.delete('x-pathname');
  return NextResponse.next({ request: { headers } });
}

export const config = {
  // Node runtime so the env vars above are read when the server runs, not baked in at build.
  runtime: 'nodejs',
  // Everything except Next internals and static files (favicon, images, …).
  matcher: ['/((?!_next/|.*\\..*).*)'],
};
