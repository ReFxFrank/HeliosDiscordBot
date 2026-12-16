import type { Metadata, Viewport } from 'next';
import { notFound } from 'next/navigation';
import { twitchChatConfigSchema } from '@refx/shared';
import { homepageChannel } from '../../../lib/homepage-env';
import {
  TwitchLeaderboard,
  toView,
  type Sort,
  type ViewerRow,
} from '../../leaderboard/[guildId]/twitch/leaderboard-view';
import '../../leaderboard/[guildId]/twitch/leaderboard.css';

/**
 * DEV ONLY: the public Twitch leaderboard (/leaderboard/<guild>/twitch) with
 * static mock viewers (initials, no avatars), so its look can be checked
 * without a database or Twitch. The same gate as /dev-preview. Options:
 * ?brand=1 (another channel, the brand theme), ?sort=watch, ?empty=1 (no
 * one ranked yet), ?few=1 (two viewers, a podium with no list).
 */
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Leaderboard preview' };
export const viewport: Viewport = { themeColor: '#fbf3e4' };

const GUILD_ID = '100000000000000001';

const CONFIG = twitchChatConfigSchema.parse({
  channel: 'thesleepyfroggo',
  points: { enabled: true, name: 'Ribbits', publicLeaderboard: true },
  rewards: { viewerSite: true },
});

const NAMES = [
  ['lilypadlarry', 'LilyPadLarry'],
  ['frogfan', 'FrogFan'],
  ['sleepy_tadpole', 'sleepy_tadpole'],
  ['mossymaple', 'MossyMaple'],
  ['reedreader', 'ReedReader'],
  ['puddle_jumper_with_a_long_name', 'Puddle_Jumper_With_A_Long_Name'],
  ['cocoafrog', 'CocoaFrog'],
  ['n1ghtowl', 'Night Owl'],
  ['dewdrop', 'Dewdrop'],
  ['ribbitqueen', 'RibbitQueen'],
  ['pondering', 'pondering'],
  ['croak', 'Croak'],
];

const ROWS: ViewerRow[] = NAMES.map(([login, displayName], i) => ({
  userId: String(300 + i),
  login: login!,
  displayName: displayName!,
  points: Math.round(48_210 / (1 + i * 0.6)),
  watchSeconds: Math.round(412_000 / (1 + i * 0.45)),
}));

export default async function LeaderboardPreviewPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (process.env.DASHBOARD_PREVIEW !== '1' || process.env.NODE_ENV === 'production') notFound();
  const query = await searchParams;
  const sort: Sort = query.sort === 'watch' ? 'watch' : 'points';
  const channel = query.brand === '1' ? 'ribbitretreat' : 'thesleepyfroggo';
  const rows = query.empty === '1' ? [] : query.few === '1' ? ROWS.slice(0, 2) : ROWS;
  const sorted =
    sort === 'watch' ? [...rows].sort((a, b) => b.watchSeconds - a.watchSeconds) : rows;
  const viewers = sorted.map((row, index) =>
    toView(row, index, sort, CONFIG.points.name, undefined),
  );

  return (
    <TwitchLeaderboard
      guild={{ id: GUILD_ID, name: 'Ribbit Retreat', icon: null }}
      channel={channel}
      config={CONFIG}
      home={homepageChannel()}
      sort={sort}
      viewers={viewers}
      chatOn
    />
  );
}
