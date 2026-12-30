import type { Metadata, Viewport } from 'next';
import { notFound } from 'next/navigation';
import { twitchHomepageSchema } from '@refx/shared';
import { MinecraftPage } from '../../../components/pond/minecraft/minecraft-page';
import { minecraftSite, type FrameSource } from '../../../components/pond/minecraft/site';
import { PublicShell } from '../../../components/pond/public-shell';
import type { PublicEvents } from '../../../lib/minecraft-events';
import type { MinecraftPlayer, MinecraftView } from '../../../lib/minecraft-feed';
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
 * - ?invite=0: no Discord invite configured. ?site=0: nothing loaded for the frame.
 * - ?map=0: leave the map frame empty (the live map isn't loaded).
 * - ?events=boss | soon | fun | two | hand (no schedule) | none (nothing runs) | unknown (default:
 *   what a missing report gives). ?at=<ISO time>: the server's clock for the first picture.
 * - ?stress=long (long names, big numbers) | one (one player, one donor) |
 *   crowd (twenty online) | tall (everybody at the top) | none (a feed with no playtime yet) |
 *   hidden (players on, none named)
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

/** The fixtures bent into the awkward shapes the layout has to hold. */
function stressed(view: MinecraftView, stress: string | undefined): MinecraftView {
  const goal = view.goal;
  if (stress === 'long') {
    const long = (p: MinecraftPlayer, i: number) => ({
      ...p,
      name: `Sleepy_Froggo_${String(i).padStart(2, '0')}`,
      rankName: 'Extraordinary Bullfrog',
    });
    return {
      ...view,
      address: 'ribbit-retreat.minecraft.thesleepyfroggo.com:25565',
      online: view.online.map(long),
      leaderboard: view.leaderboard.map(long),
      uniquePlayers: 1_234_567,
      server: {
        ...view.server,
        modpack: 'All the Mods 10: To the Sky Expanded Edition',
        worldDay: 9_876_543,
      },
      goal: goal && {
        ...goal,
        name: 'A Very Long Community Goal Name For The Great Frog Bank Vault Of Ribbit Retreat',
        itemName: 'Deepslate Redstone Ore Compressed Block',
        target: 1_000_000_000,
        progress: 617_000_000,
        percent: 61.7,
        rewards: goal.rewards.map((r) => ({
          ...r,
          count: 1_000_000,
          itemName: 'Enchanted Golden Apple Of The Sleepy Pond',
        })),
        topDonors: goal.topDonors.map((d, i) => ({
          ...d,
          name: `Sleepy_Froggo_${i}${i}${i}`,
          amount: 300_000_000 / (i + 1),
        })),
      },
    };
  }
  if (stress === 'one') {
    return {
      ...view,
      online: view.online.slice(0, 1),
      onlineCount: Math.min(1, view.onlineCount),
      leaderboard: view.leaderboard.slice(0, 1),
      uniquePlayers: 1,
      goal: goal && {
        ...goal,
        target: 8,
        progress: 3,
        percent: 37.5,
        topDonors: goal.topDonors.slice(0, 1),
      },
    };
  }
  if (stress === 'crowd') {
    const online = Array.from({ length: 20 }, (_, i) => ({
      ...(view.leaderboard[i % view.leaderboard.length] as MinecraftPlayer),
      name: `Tadpole_${i + 1}`,
    }));
    return { ...view, online: online.slice(0, 12), onlineCount: 20 };
  }
  if (stress === 'tall') {
    return {
      ...view,
      leaderboard: view.leaderboard.map((p, i) => ({
        ...p,
        rank: 'bullfrog',
        rankName: 'Bullfrog',
        playtimeHours: 1400 - i * 90,
      })),
    };
  }
  if (stress === 'none') return { ...view, leaderboard: [], uniquePlayers: 0 };
  if (stress === 'hidden') return { ...view, online: [] };
  return view;
}

/** What the game server's helper could have said about events. */
function previewEvents(which: string | undefined, now: number): PublicEvents | null {
  const run = (
    id: string,
    name: string,
    about: string,
    fight: boolean,
    from: number,
    to: number,
  ) => ({
    id,
    name,
    about,
    fight,
    on: from <= 0,
    startsAt: now + from * 60_000,
    endsAt: now + to * 60_000,
  });
  const boss = 'Three phases: dodge beams, break its shield, survive.';
  const rain = run(
    'frogs',
    'Frog Rain',
    'It rains frogs. Right-click one for a prize.',
    false,
    -2,
    3,
  );
  switch (which) {
    case 'boss':
      return { auto: true, running: [run('croakthulhu', 'Croakthulhu', boss, true, -4, 8)] };
    case 'soon':
      return { auto: true, running: [run('croakthulhu', 'Croakthulhu', boss, true, 0.8, 12.8)] };
    case 'fun':
      return { auto: true, running: [rain] };
    case 'two':
      return { auto: true, running: [rain, run('xp', 'Double XP', '', false, -1, 7)] };
    case 'hand':
      return { auto: false, running: [] };
    case 'none':
      return { auto: true, running: [] };
    default:
      return null;
  }
}

/** What the homepage would have loaded, for the frame's links and words. */
function previewSource(): FrameSource {
  const page = (key: FrameSource['pages'][number]['key'], title: string) => ({
    key,
    href: `/dev-preview/${key}`,
    title,
    description: '',
  });
  return {
    channel: 'thesleepyfroggo',
    homepage: twitchHomepageSchema.parse(undefined),
    pages: [
      page('rewards', 'Pond rewards'),
      page('tts', 'Pond TTS'),
      page('leaderboard', 'Leaderboard'),
      page('commands', 'Chat commands'),
      page('emotes', 'Emotes'),
    ],
    modsHref: '/dev-preview/mods-hub',
  };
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
  const source = previewSource();
  const now = Date.now();
  const view = stressed(previewMinecraftView(one('state'), one('goal'), now), one('stress'));
  return (
    <PublicShell
      site={await minecraftSite(one('site') === '0' ? null : source)}
      className="pg-minecraft"
    >
      <MinecraftPage
        view={view}
        events={previewEvents(one('events'), now)}
        now={Date.parse(one('at') ?? '') || now}
        live={false}
        embedMap={one('map') !== '0'}
        invite={one('invite') === '0' ? null : source.homepage.discord.invite || null}
        discordName={source.homepage.discord.name || null}
      />
    </PublicShell>
  );
}
