import type { Metadata, Viewport } from 'next';
import { notFound } from 'next/navigation';
import { twitchChatConfigSchema } from '@refx/shared';
import { discordBoard, twitchBoard } from '../../../components/pond/leaderboard/model';
import { boardTabs, PondLeaderboard } from '../../../components/pond/leaderboard/pond-leaderboard';
import { pondSite } from '../../../components/pond/site';
import { publicTheme } from '../../../components/twitch/public-theme';
import { homepageChannel } from '../../../lib/homepage-env';
import {
  TwitchLeaderboard,
  toView,
  type Sort,
  type ViewerRow,
} from '../../leaderboard/[guildId]/twitch/leaderboard-view';
import '../../leaderboard/[guildId]/twitch/leaderboard.css';

/**
 * DEV ONLY: both public leaderboards with static mock people, so their look can
 * be checked without a database or Twitch. The same gate as /dev-preview.
 * Options: ?brand=1 (another channel, the brand theme), ?board=xp (the Discord
 * board), ?sort=watch, ?n=0|1|2|3|100 (how many are ranked; ?empty=1 and
 * ?few=1 still work), ?scores=close|tied|runaway|huge, ?long=1 (long names and
 * a long currency name), ?twitch=0 / ?discord=0 (that board is private),
 * ?chat=0 (the chat module is off), ?shop=0.
 */
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Leaderboard preview' };
export const viewport: Viewport = { themeColor: '#fbf3e4' };

const GUILD_ID = '100000000000000001';

const NAMES = [
  ['lilypadlarry', 'LilyPadLarry'],
  ['frogfan', 'FrogFan'],
  ['sleepy_tadpole', 'sleepy_tadpole'],
  ['mossymaple', 'MossyMaple'],
  ['reedreader', 'ReedReader'],
  ['puddle_jumper_with_long', 'Puddle_Jumper_With_Long'],
  ['cocoafrog', 'CocoaFrog'],
  ['n1ghtowl', 'Night Owl'],
  ['dewdrop', 'Dewdrop'],
  ['ribbitqueen', 'RibbitQueen'],
  ['pondering', 'pondering'],
  ['croak', 'Croak'],
] as const;

/** A drawn picture, so no preview asks an outside host for one. */
const picture = (fill: string) =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><rect width="8" height="8" fill="${fill}"/><circle cx="4" cy="3" r="1.6" fill="#fffaf0"/><rect x="1" y="5" width="6" height="3" rx="1.5" fill="#fffaf0"/></svg>`,
  )}`;
/** Every third one has a picture, the sixth one's is broken, the rest have none. */
const avatarAt = (i: number) =>
  i === 5 ? '/no-such-picture.png' : i % 3 === 0 ? picture('#6f9e5d') : undefined;

function score(i: number, scores: string): number {
  if (scores === 'close') return 48_210 - i * 7;
  if (scores === 'tied') return 500;
  if (scores === 'runaway') return i === 0 ? 900_000 : Math.max(1, 120 - i);
  if (scores === 'huge') return Math.round(2_147_483_000 / (1 + i * 0.6));
  return Math.max(1, Math.round(48_210 / (1 + i * 0.6)));
}

function people(count: number, long: boolean): ViewerRow[] {
  return Array.from({ length: count }, (_, i) => {
    const [login, name] = NAMES[i % NAMES.length]!;
    const tail = i < NAMES.length ? '' : `_${i}`;
    return {
      userId: String(300 + i),
      login: long && i < 4 ? `a_very_long_login_${i}_abcdef`.slice(0, 25) : `${login}${tail}`,
      displayName: long && i < 4 ? `WWWWWWWWWWWWWWWWWWWWWWW_${i}` : `${name}${tail}`,
      points: 0,
      watchSeconds: 0,
    };
  });
}

export default async function LeaderboardPreviewPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  if (process.env.DASHBOARD_PREVIEW !== '1' || process.env.NODE_ENV === 'production') notFound();
  const query = await searchParams;
  const sort: Sort = query.sort === 'watch' ? 'watch' : 'points';
  const long = query.long === '1';
  const scores = query.scores ?? '';
  const chatOn = query.chat !== '0';
  const channel = query.brand === '1' ? 'ribbitretreat' : 'thesleepyfroggo';
  const count = query.empty === '1' ? 0 : query.few === '1' ? 2 : Number(query.n ?? 12);
  const config = twitchChatConfigSchema.parse({
    channel,
    points: {
      enabled: true,
      name: long ? 'Golden Lily Pad Gems' : 'Ribbits',
      publicLeaderboard: true,
    },
    rewards: { viewerSite: query.shop !== '0' },
    homepage: {
      eyebrow: 'Cozy Canadian frog VTuber',
      communityName: 'Tadpoles',
      credits: ['Frog VTuber by MarinkiArt', 'Emotes by AnimationsByK & SupuDigital'],
    },
  });
  const currency = config.points.name;
  const rows = people(count, long).map((row, i) => ({
    ...row,
    points: score(i, scores),
    watchSeconds: score(i, scores) * (scores === 'huge' ? 1 : 9),
  }));
  const viewers = rows.map((row, i) => toView(row, i, sort, currency, avatarAt(i)));
  const home = homepageChannel();

  if (publicTheme(channel) !== 'froggo') {
    return (
      <TwitchLeaderboard
        guild={{ id: GUILD_ID, name: 'Ribbit Retreat', icon: null }}
        channel={channel}
        config={config}
        home={home}
        sort={sort}
        viewers={viewers}
      />
    );
  }

  const xp = query.board === 'xp';
  const here = '/dev-preview/leaderboard';
  const kept = Object.entries(query).filter(
    (entry): entry is [string, string] =>
      entry[1] !== undefined && entry[0] !== 'board' && entry[0] !== 'sort',
  );
  const to = (extra: Record<string, string>) => {
    const search = new URLSearchParams([...kept, ...Object.entries(extra)]).toString();
    return search ? `${here}?${search}` : here;
  };
  const site = await pondSite({
    page: 'leaderboard',
    guild: { id: GUILD_ID, name: 'Ribbit Retreat' },
    channel,
    config,
    home,
    chatOn,
  });

  return (
    <PondLeaderboard
      site={site}
      board={
        xp
          ? discordBoard(
              rows.map((row, i) => ({
                userId: row.userId,
                xp: score(i, scores),
                username: i === 4 ? null : row.displayName,
                avatar: null,
                messages: Math.round(score(i, scores) / 3),
                voiceMinutes: Math.round(score(i, scores) / 40),
              })),
            )
          : twitchBoard(viewers, rows, sort, currency)
      }
      tabs={boardTabs(
        xp ? 'xp' : sort,
        currency,
        query.twitch === '0' ? null : { points: to({}), watch: to({ sort: 'watch' }) },
        query.discord === '0' ? null : to({ board: 'xp' }),
      )}
      lead={
        xp ? (
          'Ranked by total XP. The top 100 members of Ribbit Retreat on Discord.'
        ) : (
          <>
            Ranked by {sort === 'watch' ? 'watch time' : currency}. The top 100 viewers of{' '}
            <a href={`https://twitch.tv/${channel}`} target="_blank" rel="noopener noreferrer">
              twitch.tv/{channel}
              <span className="sr"> (opens in a new tab)</span>
            </a>
          </>
        )
      }
      shop={
        chatOn && query.shop !== '0' ? { href: '/rewards', label: `Spend your ${currency}` } : null
      }
    />
  );
}
