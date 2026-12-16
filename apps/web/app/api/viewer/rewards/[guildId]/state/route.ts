import { NextResponse } from 'next/server';
import { clientIp, countPublicView } from '../../../../../../lib/public-rate-limit';
import { getRedis } from '../../../../../../lib/redis';
import { VIEWER_STATE_POLLS_PER_MINUTE } from '../../../../../../lib/viewer-rewards';
import { loadViewerRewardsState, parseStateView } from '../../../../../../lib/viewer-rewards-state';
import { readViewer } from '../../../../../../lib/viewer-session';
import { loadViewerSite } from '../../../../../../lib/viewer-site';

export const dynamic = 'force-dynamic';

const NO_STORE = {
  'cache-control': 'no-store',
  'x-robots-tag': 'noindex',
} as const;

const notFound = () =>
  new Response('Not found.\n', {
    status: 404,
    headers: { ...NO_STORE, 'content-type': 'text/plain; charset=utf-8' },
  });

/**
 * The viewer rewards site's live state, polled by an open page every 15 s
 * (`?view=rewards` for the catalogue, `?view=me` for the viewer's own page):
 * live or offline, each reward's cooldown and what's left, and, signed in,
 * the balance and the viewer's own redemptions' states. Never cached. The
 * page compares it with what it rendered and refreshes itself on a change;
 * the server stays the judge of every redeem.
 *
 * The same plain 404 as the pages for a bad id, a server without the site,
 * or the site switched off. Its own per-IP limit, higher than the pages'
 * (it's polled), failing open: it only reads.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ guildId: string }> },
): Promise<Response> {
  const allowed = await countPublicView(
    getRedis(),
    'rewards-state',
    clientIp(request.headers),
    VIEWER_STATE_POLLS_PER_MINUTE,
  );
  if (!allowed) {
    return new Response('Too many requests.\n', {
      status: 429,
      headers: { ...NO_STORE, 'retry-after': '60', 'content-type': 'text/plain; charset=utf-8' },
    });
  }
  const { guildId } = await params;
  if (!/^\d{17,20}$/.test(guildId)) return notFound();
  const site = await loadViewerSite(guildId);
  if (!site) return notFound();

  const viewer = await readViewer(guildId);
  const view = parseStateView(new URL(request.url).searchParams.get('view'));
  try {
    const state = await loadViewerRewardsState(site, viewer, view);
    return NextResponse.json(state, { headers: NO_STORE });
  } catch (err) {
    console.error('Viewer rewards state failed', { guildId, err });
    return new Response('Try again in a moment.\n', {
      status: 503,
      headers: { ...NO_STORE, 'retry-after': '60', 'content-type': 'text/plain; charset=utf-8' },
    });
  }
}
