import type { Metadata, Viewport } from 'next';
import { notFound } from 'next/navigation';
import { publicPagePath, twitchHomepageSchema } from '@refx/shared';
import { HomePage } from '../../../components/pond/home/home-page';
import type { HomepageView, PondPage } from '../../../lib/homepage';
import { NO_CARDS, type PondCards } from '../../../lib/homepage-cards';
import {
  toMinecraftCard,
  unknownMinecraftCard,
  type MinecraftCardView,
} from '../../../lib/minecraft-feed';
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
 * ?rewards=0 (without the rewards and TTS cards, as when VIEWER_SITE_ENABLED
 * is unset), ?frogs=1 (the frog box is on), ?cards=0 (nothing to show inside the cards yet), ?long=1 (long
 * names and texts everywhere, a stream every day and notes on the schedule),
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

const CARDS: PondCards = {
  podium: [
    { name: 'LilyPadLarry', avatar: null },
    { name: 'FrogFan', avatar: null },
    { name: 'sleepy_tadpole', avatar: null },
  ],
  rewards: [
    { title: 'Hydrate🫗', cost: 250 },
    { title: 'Choose My Item🧰', cost: 1000 },
    { title: 'Ban an In Game Action🚫', cost: 3000 },
  ],
  commands: ['hydrate', 'hug', 'survivor', 'tts', 'pick', 'rewards', 'bonk', 'sr'],
  // A few of Twitch's own emotes that everybody has.
  emotes: [
    ['HeyGuys', '30259'],
    ['LUL', '425618'],
    ['Kappa', '25'],
    ['PogChamp', '305954156'],
    ['VoHiYo', '81274'],
  ].map(([name = '', id]) => ({
    name,
    url: `https://static-cdn.jtvnw.net/emoticons/v2/${id}/static/dark/3.0`,
  })),
};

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

const VIEWER_PAGES: PondPage[] = [
  {
    key: 'rewards',
    href: path('rewards'),
    title: 'Pond rewards',
    description: 'Earn Ribbits while you watch and spend them on perks.',
  },
  {
    key: 'tts',
    href: path('tts'),
    title: 'Pond TTS',
    description: 'Send a message to be read aloud on stream with your Ribbits.',
  },
];

/** Has its own switch, so it is there without the viewer site too. */
const FROG_PAGE: PondPage = {
  key: 'frogs',
  href: path('frogs'),
  title: 'Frog collection',
  description: 'Open mystery boxes in chat and collect every frog.',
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
  return toMinecraftCard(
    minecraftFixtureView(MINECRAFT_STATES[state ?? 'online'] ?? 'online', now),
  );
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
  const one = (key: string) =>
    typeof query[key] === 'string' ? (query[key] as string) : undefined;
  const empty = one('empty') === '1';
  const long = one('long') === '1';

  const homepage = twitchHomepageSchema.parse(
    empty
      ? { about: '', facts: [], schedule: [], rules: [], credits: [], discord: { invite: '' } }
      : {
          ...(long
            ? {
                about: 'No greeting here, only words. '.repeat(24),
                facts: Array.from(
                  { length: 8 },
                  () => 'A fact that is as long as facts may be, forty',
                ),
                schedule: (['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const).flatMap(
                  (day) => [
                    { day, time: '12:30', note: 'Dead by Daylight with all the tadpoles!' },
                    { day, time: '22:00' },
                  ],
                ),
              }
            : {}),
          discord: { invite: 'https://discord.gg/example' },
          socials: {
            youtube: 'https://www.youtube.com/@example',
            tiktok: 'https://www.tiktok.com/@example',
            twitter: 'https://x.com/example',
            ...(long
              ? {
                  instagram: 'https://www.instagram.com/example',
                  bluesky: 'https://bsky.app/profile/example.bsky.social',
                  kofi: 'https://ko-fi.com/example',
                }
              : {}),
          },
        },
  );

  const view: HomepageView = {
    channel: 'thesleepyfroggo',
    displayName: long ? 'TheVerySleepyFroggoOfTheWM' : 'thesleepyfroggo',
    avatar: null,
    banner: null,
    homepage,
    live: liveState(one('state')),
    clips: one('clips') === '0' || empty ? [] : CLIPS,
    pages:
      one('pages') === '0' || empty
        ? []
        : one('rewards') === '0'
          ? PAGES
          : [...VIEWER_PAGES, ...(one('frogs') === '1' ? [FROG_PAGE] : []), ...PAGES],
    currency: 'Ribbits',
    cards: one('cards') === '0' ? NO_CARDS : CARDS,
    modsHref: one('mods') === '0' ? null : publicPagePath('mods', GUILD_ID, CHANNEL, CHANNEL),
    now: Date.now(),
    origin: null,
  };
  return <HomePage view={view} minecraft={minecraftCard(one('minecraft'), view.now)} />;
}
