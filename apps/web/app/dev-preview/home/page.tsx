import type { Metadata, Viewport } from 'next';
import { notFound } from 'next/navigation';
import { publicPagePath, twitchHomepageSchema } from '@refx/shared';
import { Homepage } from '../../../components/home/homepage';
import type { HomepageView, PondPage } from '../../../lib/homepage';
import { toMinecraftCard, unknownMinecraftCard, type MinecraftCardView } from '../../../lib/minecraft-feed';
import { minecraftFixtureView, type MinecraftFixtureState } from '../../../lib/minecraft-fixtures';
import type { ClipCard, LiveState } from '../../../lib/twitch-channel-info';

/**
 * DEV ONLY: the streamer homepage ("/") rendered from fixtures, so it can be
 * checked and screenshotted without a database, Redis or Twitch. Unreachable
 * unless DASHBOARD_PREVIEW=1 in a non-production server (start it with
 * `node apps/web/scripts/dev-preview.mjs`, then open /dev-preview/home).
 *
 * Query options: ?state=live | offline (default) | unknown (Twitch couldn't
 * be asked), ?clips=0 (no clips section), ?pages=0 (no pond page links),
 * ?rewards=1 (the viewer rewards card, as when VIEWER_SITE_ENABLED=1),
 * ?empty=1 (a streamer who blanked every optional section), ?mods=0 (no Mods
 * button in the top bar, as when the viewer site is switched off),
 * ?minecraft=online (default) | empty | offline | missing | ping | unknown |
 * off (the Minecraft Mondays card from the lib/minecraft-fixtures feeds;
 * unknown is a check that ran out of time; off hides it, as
 * MINECRAFT_STATS_URL=off does).
 */
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Homepage preview', robots: { index: false } };
export const viewport: Viewport = { themeColor: '#fbf3e4' };

const GUILD_ID = '100000000000000001';
const CHANNEL = 'thesleepyfroggo';
/** The homepage's own channel, so its links are the short addresses, as on the real site. */
const path = (page: PondPage['key']) => publicPagePath(page, GUILD_ID, CHANNEL, CHANNEL);

const PAGES: PondPage[] = [
  {
    key: 'leaderboard',
    href: path('leaderboard'),
    title: 'Leaderboard',
    description: 'Who has the most Ribbits and watch time.',
  },
  {
    key: 'commands',
    href: path('commands'),
    title: 'Chat commands',
    description: 'Every !command you can use in chat.',
  },
  {
    key: 'emotes',
    href: path('emotes'),
    title: 'Emotes',
    description: 'The channel’s Twitch, 7TV, BTTV and FFZ emotes.',
  },
];

const REWARDS: PondPage = {
  key: 'rewards',
  href: path('rewards'),
  title: 'Pond rewards',
  description: 'Earn Ribbits while you watch and spend them on perks.',
};

const CLIP_TITLES = [
  'the killer did NOT see that coming',
  'questionable survival skills, exhibit A',
  'four-man escape with a flashlight save',
  'Nala joins the stream',
  'cozy farm day turns into chaos',
  'jumpscared by my own alarm',
];

const CLIPS: ClipCard[] = CLIP_TITLES.map((title, i) => ({
  id: `preview-clip-${i}`,
  title,
  url: `https://clips.twitch.tv/PreviewClip${i}`,
  thumbnail: null,
  views: [412, 268, 191, 140, 87, 52][i] ?? 10,
  durationSeconds: [28, 41, 30, 17, 55, 22][i] ?? 30,
  createdAt: '2026-11-01T00:00:00Z',
}));

const MINECRAFT_STATES: Record<string, MinecraftFixtureState> = {
  online: 'online',
  empty: 'online-empty',
  offline: 'offline',
  missing: 'missing',
  ping: 'ping',
};

function minecraftCard(state: string | undefined, now: number): MinecraftCardView | null {
  if (state === 'off') return null;
  if (state === 'unknown') return unknownMinecraftCard();
  return toMinecraftCard(minecraftFixtureView(MINECRAFT_STATES[state ?? 'online'] ?? 'online', now));
}

function liveState(state: string | undefined): LiveState {
  if (state === 'live') {
    return {
      status: 'live',
      stream: {
        title: 'cozy spooky night 🐸 survivor grind, come hang in the pond!',
        game: 'Dead by Daylight',
        viewers: 23,
        startedAt: '2026-12-16T01:00:00Z',
        thumbnail: null,
        thumbnailHd: null,
      },
    };
  }
  return state === 'unknown' ? { status: 'unknown' } : { status: 'offline' };
}

export default async function HomepagePreview({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (process.env.DASHBOARD_PREVIEW !== '1' || process.env.NODE_ENV === 'production') notFound();
  const query = await searchParams;
  const one = (key: string) => (typeof query[key] === 'string' ? (query[key] as string) : undefined);
  const empty = one('empty') === '1';

  const homepage = twitchHomepageSchema.parse(
    empty
      ? { about: '', facts: [], schedule: [], rules: [], credits: [], discord: { invite: '' } }
      : {
          socials: {
            youtube: 'https://www.youtube.com/@example',
            tiktok: 'https://www.tiktok.com/@example',
            twitter: 'https://x.com/example',
          },
        },
  );

  const view: HomepageView = {
    channel: 'thesleepyfroggo',
    displayName: 'thesleepyfroggo',
    avatar: null,
    banner: null,
    homepage,
    live: liveState(one('state')),
    clips: one('clips') === '0' || empty ? [] : CLIPS,
    pages:
      one('pages') === '0' || empty ? [] : one('rewards') === '1' ? [REWARDS, ...PAGES] : PAGES,
    modsHref: one('mods') === '0' ? null : publicPagePath('mods', GUILD_ID, CHANNEL, CHANNEL),
    now: Date.now(),
    origin: null,
  };
  return <Homepage view={view} minecraft={minecraftCard(one('minecraft'), view.now)} />;
}
