import type { Metadata, Viewport } from 'next';
import { notFound } from 'next/navigation';
import type { ViewerRedemptionRow } from '@refx/database';
import { twitchChatConfigSchema, webRewards } from '@refx/shared';
import { PublicShell } from '../../../components/pond/public-shell';
import { MinecraftCard } from '../../../components/pond/rewards/minecraft-card';
import { MyRewards } from '../../../components/pond/rewards/mine';
import { RewardsShop } from '../../../components/pond/rewards/shop';
import { pondSite } from '../../../components/pond/site';
import { homepageChannel } from '../../../lib/homepage-env';
import type { LinkCard } from '../../../lib/minecraft-link';
import type { ViewerRedeemOutcome } from '../../../lib/viewer-reward-actions';
import {
  redeemMessage,
  rewardCards,
  signInNotice,
  viewerLoginHref,
  type RewardUsageView,
} from '../../../lib/viewer-rewards';
import '../../leaderboard/[guildId]/twitch/leaderboard.css';
import '../../c/[channel]/rewards.css';

/**
 * DEV ONLY: the rewards shop (/rewards) and My rewards (/rewards/me) with
 * static mock data, so their look can be checked without a database, Redis or
 * Twitch. The same gate as /dev-preview. Options:
 *   ?page=me                      My rewards instead of the shop
 *   ?signedout=1  ?signin=expired|cancelled|failed  ?as=vip|mod|ignored
 *   ?offline=1    ?balance=0      ?history=none|all
 *   ?shelf=one|many|long          how many rewards, or very long names
 *   ?sale=fail|lost               what Redeem answers (it goes through by default)
 *   ?run=anything                 redeems are remembered for this name
 *   ?mc=none|code|soon|linked|unreadable|down   the Minecraft card on My rewards
 */
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Rewards preview' };
export const viewport: Viewport = { themeColor: '#fbf3e4' };

const GUILD_ID = '100000000000000001';
const CHANNEL = 'thesleepyfroggo';
const LONG = 'Alex reads the whole patch notes out loud now';

const SHELF = [
  {
    id: 'hydrate',
    title: 'Hydrate🫗',
    command: 'hydrate',
    cost: 250,
    description: 'Froggo takes a big sip of water.',
    cooldown: 300,
    allowWeb: true,
  },
  {
    id: 'survivor',
    title: 'Choose My Survivor!🔦',
    command: 'survivor',
    cost: 1500,
    input: 'required',
    inputHint: 'survivor’s name',
    description: 'Pick who I play next match.',
    perStream: 3,
    perUserPerStream: 1,
    allowWeb: true,
  },
  {
    id: 'hug',
    title: 'Virtual hug',
    command: 'hug',
    cost: 50,
    input: 'optional',
    inputHint: 'a message',
    skipQueue: true,
    whenOffline: true,
    allowWeb: true,
  },
  {
    id: 'song',
    title: 'Pick the next song',
    command: 'pick',
    cost: 5000,
    description: 'The next song on stream is yours.',
    allowWeb: true,
  },
];
const MORE = [
  { id: 'chair', title: 'Spin the chair 🪑', command: 'spin', cost: 700, perStream: 2 },
  {
    id: 'nap',
    title: 'Bedtime story',
    command: 'story',
    cost: 12000,
    whenLive: false,
    whenOffline: true,
  },
  { id: 'free', title: 'Say hi 👋', command: 'hi', cost: 0, userCooldown: 7200 },
].map((reward) => ({ ...reward, allowWeb: true }));
const WORDY = {
  id: 'long',
  title: LONG,
  command: 'patchnotesfromtopbottom',
  cost: 1_250_000_000,
  input: 'required',
  inputHint: 'the game, the version and the language',
  description: `${LONG}, with voices. `.repeat(3).slice(0, 199),
  cooldown: 86_000,
  perStream: 100,
  perUserPerStream: 3,
  skipQueue: true,
  allowWeb: true,
};

/** What was redeemed here since the server started, by ?run=. */
const sold = new Map<string, ViewerRedemptionRow[]>();

function row(
  id: string,
  rewardTitle: string,
  cost: number,
  minutes: number,
  more: Partial<ViewerRedemptionRow> = {},
): ViewerRedemptionRow {
  const createdAt = new Date(Date.now() - minutes * 60_000);
  return {
    id,
    rewardId: id,
    rewardTitle,
    cost,
    input: null,
    status: 'DONE',
    source: 'WEB',
    createdAt,
    resolvedAt: null,
    screenedAt: createdAt,
    refundReason: null,
    ...more,
  };
}

const PLAYER = { uuid: '069a79f4-44e9-4726-a5be-fca90e38aaf5', name: 'FrankBarbs' };
const MC_CARDS: Record<string, LinkCard> = {
  none: { player: null, code: null, unreadable: false },
  down: { player: null, code: null, unreadable: false },
  code: { player: null, code: { code: 'K7M4XQ', leftMs: 585_000 }, unreadable: false },
  soon: { player: null, code: { code: 'K7M4XQ', leftMs: 6_000 }, unreadable: false },
  linked: { player: PLAYER, code: null, unreadable: false },
  unreadable: { player: null, code: null, unreadable: true },
};

type Query = Record<string, string | string[] | undefined>;

export default async function RewardsPreviewPage({
  searchParams,
}: {
  searchParams: Promise<Query>;
}) {
  if (process.env.DASHBOARD_PREVIEW !== '1' || process.env.NODE_ENV === 'production') notFound();
  const query = await searchParams;
  const signedIn = query.signedout !== '1' && !query.signin;
  const live = query.offline !== '1';
  const run = typeof query.run === 'string' ? query.run : null;
  const mine = (run && sold.get(run)) || [];
  const config = twitchChatConfigSchema.parse({
    channel: CHANNEL,
    points: { enabled: true, name: 'Ribbits', subMultiplier: 1.5 },
    rewards: {
      viewerSite: true,
      pricing: query.perks === '0' ? { modsFree: false } : { vipDiscount: 20, modsFree: true },
      rewards:
        query.shelf === 'one'
          ? SHELF.slice(2, 3)
          : query.shelf === 'many'
            ? [...SHELF, ...MORE]
            : query.shelf === 'long'
              ? [WORDY, ...SHELF.slice(1)]
              : SHELF,
    },
  });
  const balance =
    Number(query.balance ?? 1370) - mine.reduce((spent, entry) => spent + entry.cost, 0);
  const now = Date.now();
  const usage = new Map<string, RewardUsageView>([
    ['survivor', { lastAt: null, userLastAt: null, streamCount: 1, userStreamCount: 0 }],
    [
      'free',
      { lastAt: null, userLastAt: new Date(now - 600_000), streamCount: 1, userStreamCount: 1 },
    ],
    ['chair', { lastAt: null, userLastAt: null, streamCount: 2, userStreamCount: 0 }],
    [
      'long',
      { lastAt: new Date(now - 48_000), userLastAt: null, streamCount: 1, userStreamCount: 0 },
    ],
  ]);
  if (query.cooling === '1') {
    usage.set('hydrate', {
      lastAt: new Date(now - 48_000),
      userLastAt: null,
      streamCount: 4,
      userStreamCount: 0,
    });
  }
  for (const entry of mine) {
    const was = usage.get(entry.rewardId);
    usage.set(entry.rewardId, {
      lastAt: entry.createdAt,
      userLastAt: entry.createdAt,
      streamCount: (was?.streamCount ?? 0) + 1,
      userStreamCount: (was?.userStreamCount ?? 0) + 1,
    });
  }
  const roles = { broadcaster: false, moderator: query.as === 'mod', vip: query.as === 'vip' };
  const ignored = query.as === 'ignored';
  const rewards = webRewards(config.rewards);
  const cards = rewardCards({
    rewards,
    pricing: config.rewards.pricing,
    viewer: signedIn ? { balance, roles, ignored } : null,
    live,
    usage,
    now,
  });
  const some = [
    row('a', 'Hydrate🫗', 250, 34, { source: 'CHAT', status: 'PENDING' }),
    row('b', 'Virtual hug', 50, 1500, { input: 'sleep well froggo' }),
    row('c', 'Choose My Survivor!🔦', 1500, 1600, {
      input: 'the one with the hat',
      status: 'REFUNDED',
      refundReason: 'mod',
    }),
  ];
  const history = [
    ...mine,
    ...(query.history === 'none'
      ? []
      : query.history === 'all'
        ? Array.from({ length: 50 - mine.length }, (_, i) => ({
            ...(some[i % 3] as ViewerRedemptionRow),
            id: `h${i}`,
            ...(i === 4 ? { rewardTitle: LONG, input: 'ribbit'.repeat(33) } : {}),
          }))
        : some),
  ];
  const standing = {
    points: balance,
    rank: balance > 0 ? 2 : null,
    watchSeconds: balance > 0 ? 284_100 : 0,
  };
  const viewer = signedIn ? { name: 'FrogFan', roles, ignored, standing, history } : null;
  const page = query.page === 'me' ? 'me' : 'rewards';
  const notice = signInNotice(query.signin);
  const signIn = viewerLoginHref(GUILD_ID, page);

  /** Stands in for redeemRewardAction, which needs a database. */
  async function pretend(
    _guild: unknown,
    rewardId: unknown,
    input: unknown,
  ): Promise<ViewerRedeemOutcome> {
    'use server';
    if (process.env.DASHBOARD_PREVIEW !== '1' || process.env.NODE_ENV === 'production') notFound();
    await new Promise((resolve) => setTimeout(resolve, 400));
    const card = cards.find((entry) => entry.id === rewardId);
    if (query.sale === 'lost' || !card) throw new Error('No answer (preview).');
    const about = { title: card.title, currency: 'Ribbits' };
    if (query.sale === 'fail') {
      return {
        ok: false,
        reason: 'error',
        message: redeemMessage({ ok: false, reason: 'error', ...about }),
      };
    }
    const left = balance - card.price;
    if (run) {
      const entry = row(`run${mine.length}`, card.title, card.price, 0, {
        rewardId: card.id,
        input: typeof input === 'string' && input ? input : null,
        screenedAt: null,
      });
      sold.set(run, [entry, ...mine]);
    }
    return {
      ok: true,
      balance: left,
      message: redeemMessage({
        ok: true,
        price: card.price,
        balance: left,
        done: false,
        checking: true,
        ...about,
      }),
    };
  }

  const mc = typeof query.mc === 'string' ? query.mc : 'none';
  async function pretendLink() {
    'use server';
    if (mc === 'down') {
      return {
        ok: false as const,
        message: 'That didn’t work, it’s us and not you. Try again in a minute.',
      };
    }
    return { ok: true as const, code: { code: 'WX29PH', leftMs: 600_000 } };
  }
  async function pretendUnlink() {
    'use server';
    return { ok: true as const };
  }

  return (
    <PublicShell
      site={await pondSite({
        page,
        guild: { id: GUILD_ID, name: 'Ribbit Retreat' },
        channel: CHANNEL,
        config,
        home: homepageChannel(),
      })}
      className="pg-rewards"
    >
      {page === 'me' ? (
        <MyRewards
          currency="Ribbits"
          viewer={viewer && { ...viewer, avatar: null }}
          links={{ shop: '/rewards', tts: '/tts', signIn }}
          notice={notice}
          now={now}
          minecraft={
            <MinecraftCard
              card={MC_CARDS[mc] ?? (MC_CARDS.none as LinkCard)}
              watchSeconds={standing.watchSeconds}
              link={pretendLink}
              unlink={pretendUnlink}
            />
          }
        />
      ) : (
        <RewardsShop
          guildId={GUILD_ID}
          config={config}
          rewards={rewards}
          cards={cards}
          usage={usage}
          live={live}
          viewer={viewer}
          links={{ me: '/rewards/me', tts: '/tts', signIn }}
          notice={notice}
          now={now}
          redeem={pretend}
        />
      )}
    </PublicShell>
  );
}
