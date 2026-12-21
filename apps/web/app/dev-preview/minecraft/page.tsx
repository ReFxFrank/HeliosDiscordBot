import type { Metadata, Viewport } from 'next';
import { notFound } from 'next/navigation';
import { twitchHomepageSchema } from '@refx/shared';
import { MinecraftPage } from '../../../components/minecraft/minecraft-page';
import type { MinecraftView } from '../../../lib/minecraft-feed';
import { minecraftFixtureView, type MinecraftFixtureState } from '../../../lib/minecraft-fixtures';

/**
 * DEV ONLY: the /minecraft page rendered from fixtures (contract v1 feeds run
 * through the production parse/compose code), so it can be checked without
 * the game server. Unreachable unless DASHBOARD_PREVIEW=1 in a
 * non-production server (`node apps/web/scripts/dev-preview.mjs`).
 *
 * Query options:
 * - ?state=online (default) | empty (online, nobody on) | offline (feed 10
 *   minutes old) | missing (no feed, no ping answer) | ping (no feed, the
 *   server answered a ping)
 * - ?goal=active (default) | complete | none. Only where a feed exists:
 *   missing and ping have no goal, as in production.
 * - ?invite=0: no Discord invite configured.
 * - ?map=0: leave the map frame empty (the live map isn't loaded).
 */
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Minecraft page preview', robots: { index: false } };
export const viewport: Viewport = { themeColor: '#fbf3e4' };

const STATES: Record<string, MinecraftFixtureState> = {
  online: 'online',
  empty: 'online-empty',
  offline: 'offline',
  missing: 'missing',
  ping: 'ping',
};

/** The fixture view for a ?state and ?goal pair. */
function previewMinecraftView(
  state: string | undefined,
  goal: string | undefined,
  now: number,
): MinecraftView {
  const view = minecraftFixtureView(STATES[state ?? 'online'] ?? 'online', now);
  if (!view.detailsAvailable) return view;
  if (goal === 'none') return { ...view, goal: null };
  const source: MinecraftFixtureState = goal === 'complete' ? 'goal-complete' : 'goal-active';
  return { ...view, goal: minecraftFixtureView(source, now).goal };
}

export default async function MinecraftPreview({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (process.env.DASHBOARD_PREVIEW !== '1' || process.env.NODE_ENV === 'production') notFound();
  const query = await searchParams;
  const one = (key: string) =>
    typeof query[key] === 'string' ? (query[key] as string) : undefined;
  const homepage = twitchHomepageSchema.parse(undefined);
  const view = previewMinecraftView(one('state'), one('goal'), Date.now());
  return (
    <MinecraftPage
      view={view}
      embedMap={one('map') !== '0'}
      site={{
        name: 'thesleepyfroggo',
        homeHref: '/dev-preview/home',
        invite: one('invite') === '0' ? null : homepage.discord.invite || null,
        discordName: homepage.discord.name || null,
      }}
    />
  );
}
