import type { Metadata, Viewport } from 'next';
import { notFound } from 'next/navigation';
import { twitchChatConfigSchema } from '@refx/shared';
import { SongQueue } from '../../../components/pond/songs/song-queue';
import type { PondSong } from '../../../components/pond/songs/song-board';
import { pondSite } from '../../../components/pond/site';
import { homepageChannel } from '../../../lib/homepage-env';

/**
 * DEV ONLY: the public song queue (/songs/<key>) with made-up songs, so its
 * look can be checked without a database. The same gate as /dev-preview.
 * Options: ?empty=1 (nothing at all), ?idle=1 (a queue, nothing playing),
 * ?quiet=1 (playing, nothing queued), ?one=1, ?long=1 (very long names and a
 * 200-song queue), ?off=1 (requests off), ?live=1 (only while live),
 * ?turn=N (the queue N songs on, for watching it move).
 */
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Song queue preview', robots: { index: false } };
export const viewport: Viewport = { themeColor: '#fbf3e4' };

const SONGS: [title: string, who: string, seconds: number][] = [
  ['Moonlight on the Marsh', 'MossyMaple', 204],
  ['Rain on the Tent', 'sleepy_tadpole', 242],
  ['Paper Lantern Parade', 'CocoaFrog', 178],
  ['Slow Train to Somewhere Warm', 'FrogFan', 221],
  ['Two Sugars, Please', 'Dewdrop', 156],
  ['The Very Long Goodbye of a Very Small Boat', 'ReedReader', 312],
  ['Firefly Lane', 'Night Owl', 189],
  ['Left My Boots in the River', 'RibbitQueen', 213],
  ['Blanket Fort Weather', 'pondering', 195],
  ['Mushroom Umbrella', 'Croak', 169],
  ['Kettle on, Kettle off', 'LilyPadLarry', 141],
];

const LONG_TITLE =
  'Extremely_long_upload_title_without_a_single_space_in_it_official_remastered_extended_cut ' +
  'and then a great many ordinary words about frogs, rain, tea and the slow way home again';

function song(i: number, long: boolean): PondSong {
  const [title, who, seconds] = SONGS[i % SONGS.length]!;
  return {
    id: `song${i}`,
    videoId: `video${i % SONGS.length}`,
    title: long && i % 3 === 0 ? LONG_TITLE : title,
    who: long && i % 2 === 0 ? 'Puddle_Jumper_With_A_Long_Name' : who,
    seconds: long && i === 1 ? 36_000 : seconds,
  };
}

export default async function SongsPreviewPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  if (process.env.DASHBOARD_PREVIEW !== '1' || process.env.NODE_ENV === 'production') notFound();
  const query = await searchParams;
  const long = query.long === '1';
  const turn = Number(query.turn) || 0;
  const count = query.one === '1' ? 1 : long ? 200 : 7;
  const config = twitchChatConfigSchema.parse({
    channel: 'thesleepyfroggo',
    points: { enabled: true, name: 'Ribbits', publicLeaderboard: true },
    rewards: { viewerSite: true },
    songs: { enabled: query.off !== '1', liveOnly: query.live === '1' },
  });
  const site = await pondSite({
    page: 'songs',
    guild: { id: '100000000000000001', name: 'Ribbit Retreat' },
    channel: 'thesleepyfroggo',
    config,
    home: homepageChannel(),
  });
  const none = query.empty === '1';

  return (
    <SongQueue
      site={site}
      playing={none || query.idle === '1' ? null : song(turn, long)}
      queue={
        none || query.quiet === '1'
          ? []
          : Array.from({ length: count }, (_, i) => song(turn + 1 + i, long))
      }
      requests={config.songs}
    />
  );
}
