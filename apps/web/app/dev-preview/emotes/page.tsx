import type { Metadata, Viewport } from 'next';
import { notFound } from 'next/navigation';
import { Smile } from 'lucide-react';
import { twitchChatConfigSchema } from '@refx/shared';
import { homepageChannel } from '../../../lib/homepage-env';
import type { EmoteGroup } from '../../../lib/twitch-emotes';
import { PublicChannelShell } from '../../../components/twitch/public-channel-shell';
import { EmotesBrowser } from '../../emotes/[guildId]/emotes-browser';
import { EmotesView } from '../../../components/pond/emotes/emotes-view';
import { PublicShell } from '../../../components/pond/public-shell';
import { pondSite } from '../../../components/pond/site';
import { publicTheme } from '../../../components/twitch/public-theme';
import '../../leaderboard/[guildId]/twitch/leaderboard.css';
import '../../commands/[guildId]/commands.css';
import '../../emotes/[guildId]/emotes.css';

/**
 * DEV ONLY: the public emotes page (/emotes/<guild>) with static mock emotes
 * (inline pictures, no network), so its look can be checked without a
 * database or Twitch. The same gate as /dev-preview. Options: ?brand=1
 * (another channel, the brand theme), ?empty=1 (no emotes), ?one=1 (a single
 * emote), ?many=1 (hundreds of them, with wide ones and very long names).
 */
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Emotes preview' };
export const viewport: Viewport = { themeColor: '#fbf3e4' };

const GUILD_ID = '100000000000000001';

const CONFIG = twitchChatConfigSchema.parse({
  channel: 'thesleepyfroggo',
  points: { enabled: true, name: 'Ribbits', publicLeaderboard: true },
  rewards: { viewerSite: true },
});

const COLOURS = ['#8dbb73', '#e9a595', '#f3cf72', '#9fc5e8', '#c9a0dc', '#eab4a6'];

/** A little round face, as an inline SVG picture. */
function face(i: number): string {
  const fill = COLOURS[i % COLOURS.length];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 56 56"><circle cx="28" cy="28" r="25" fill="${fill}" stroke="#4a2c24" stroke-width="3"/><circle cx="20" cy="24" r="4" fill="#2b1a15"/><circle cx="36" cy="24" r="4" fill="#2b1a15"/><path d="M18 35q10 9 20 0" fill="none" stroke="#2b1a15" stroke-width="3" stroke-linecap="round"/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

function emotes(names: string[], offset: number) {
  return names.map((name, i) => ({ name, url: face(i + offset), animated: false }));
}

const GROUPS: EmoteGroup[] = [
  {
    id: 'twitch-1',
    source: 'twitch',
    title: 'Tier 1 subscriber',
    note: 'Subscribe at Tier 1',
    emotes: emotes(
      [
        'froggoHi',
        'froggoSleep',
        'froggoLove',
        'froggoHydrate',
        'froggoBonk',
        'froggoCozy',
        'froggoRibbit',
      ],
      0,
    ),
  },
  {
    id: 'twitch-follower',
    source: 'twitch',
    title: 'Follower',
    note: 'Follow the channel',
    emotes: emotes(['froggoWave', 'froggoNap'], 3),
  },
  {
    id: '7tv',
    source: '7tv',
    title: '7TV',
    note: 'With the 7TV extension',
    emotes: emotes(
      ['peepoCozyLilyPadExtraLongName', 'catJAM', 'Okayge', 'Sadge', 'widepeepoHappy'],
      1,
    ),
  },
  {
    id: 'bttv',
    source: 'bttv',
    title: 'BetterTTV',
    note: 'With the BetterTTV extension',
    emotes: emotes(['monkaS', 'pepeD', 'Clap'], 4),
  },
];

/** A wide emote, as 7TV has many of. */
const WIDE = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 168 56" width="168" height="56"><rect x="3" y="3" width="162" height="50" rx="24" fill="#9fc5e8" stroke="#4a2c24" stroke-width="3"/></svg>',
)}`;

const MANY: EmoteGroup[] = [
  ...GROUPS,
  {
    id: 'ffz',
    source: 'ffz',
    title: 'FFZ',
    note: 'Shows for viewers with the extension installed.',
    emotes: [
      { name: 'aVeryLongEmoteNameThatNeverSeemsToEndAtAll', url: WIDE, animated: false },
      { name: 'wideFroggo', url: WIDE, animated: false },
      ...emotes(
        Array.from({ length: 400 }, (_, i) => `frogNumber${i}`),
        2,
      ),
    ],
  },
];

export default async function EmotesPreviewPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (process.env.DASHBOARD_PREVIEW !== '1' || process.env.NODE_ENV === 'production') notFound();
  const query = await searchParams;
  const channel = query.brand === '1' ? 'ribbitretreat' : 'thesleepyfroggo';
  const groups =
    query.empty === '1'
      ? []
      : query.one === '1'
        ? [{ ...GROUPS[0]!, emotes: GROUPS[0]!.emotes.slice(0, 1) }]
        : query.many === '1'
          ? MANY
          : GROUPS;
  const guild = { id: GUILD_ID, name: 'Ribbit Retreat', icon: null };

  if (publicTheme(channel) === 'froggo') {
    const site = await pondSite({
      page: 'emotes',
      guild,
      channel,
      config: CONFIG,
      home: homepageChannel(),
    });
    return (
      <PublicShell site={site} className="pg-emotes">
        <EmotesView channel={channel} groups={groups} />
      </PublicShell>
    );
  }

  return (
    <PublicChannelShell
      page="emotes"
      guild={guild}
      channel={channel}
      config={CONFIG}
      home={homepageChannel()}
      eyebrow={
        <>
          <Smile aria-hidden className="h-3.5 w-3.5" />
          Emotes
        </>
      }
    >
      {groups.length === 0 ? (
        <div className="tlb-panel tlb-empty">
          No emotes to show right now. Twitch may be busy; try again in a minute.
        </div>
      ) : (
        <EmotesBrowser groups={groups} />
      )}
    </PublicChannelShell>
  );
}
