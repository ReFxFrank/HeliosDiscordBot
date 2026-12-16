import { NextResponse, type NextRequest } from 'next/server';

/**
 * Forward the pathname as a header so server components (the guild layout)
 * can read the current route — used to hard-block config pages for modules
 * the owner has globally disabled.
 *
 * Only dashboard pages (/servers/…) get it, and a client-sent copy is always
 * dropped. Overlay and other public paths carry secret keys
 * (/overlay/tts/<key>, /api/tts/<key>…), and a header holding one could end up
 * in an error report.
 */
export function middleware(request: NextRequest): NextResponse {
  const headers = new Headers(request.headers);
  const { pathname } = request.nextUrl;
  if (pathname.startsWith('/servers/')) headers.set('x-pathname', pathname);
  else headers.delete('x-pathname');
  return NextResponse.next({ request: { headers } });
}

export const config = {
  // Everything except Next internals and static files (favicon, images, …).
  matcher: ['/((?!_next/|.*\\..*).*)'],
};
