import type { Metadata, Viewport } from 'next';
import { notFound } from 'next/navigation';
import { Package } from 'lucide-react';
import { FROGS, twitchChatConfigSchema, type FrogHolding } from '@refx/shared';
import { FrogsView } from '../../../components/pond/frogs/frogs-view';
import { PublicShell } from '../../../components/pond/public-shell';
import { pondSite } from '../../../components/pond/site';
import { PublicChannelShell } from '../../../components/twitch/public-channel-shell';
import { publicTheme } from '../../../components/twitch/public-theme';
import { frogBook } from '../../../lib/frog-page';
import { homepageChannel } from '../../../lib/homepage-env';
import { signInNotice, viewerLoginHref } from '../../../lib/viewer-rewards';
import { FrogsBody } from '../../c/[channel]/frogs/frogs-body';
import { ViewerBar } from '../../c/[channel]/viewer-bar';
import '../../leaderboard/[guildId]/twitch/leaderboard.css';
import '../../c/[channel]/rewards.css';
import '../../c/[channel]/frogs/frogs.css';

/**
 * DEV ONLY: the frog collection page (/frogs) with made-up viewers, so it can
 * be checked without a database, Redis or Twitch. The same gate as /dev-preview.
 *
 * Whose: ?frogs=none | few (default) | full, or ?signedout=1; ?long=1 (long
 * name, big numbers), ?ignored=1, ?signin=expired|cancelled|failed.
 * The box: ?free=1, ?closed=1 (Points off), ?renamed=1 (other command names),
 * ?strict=1 (every limit on). ?pages=0 hides the other pages, ?brand=1 is
 * another channel's plain theme.
 */
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Frog collection preview', robots: { index: false } };
export const viewport: Viewport = { themeColor: '#fbf3e4' };

const GUILD = { id: '100000000000000001', name: 'Ribbit Retreat', icon: null };

const FEW: FrogHolding[] = [
  { frogId: 1, copies: 2, shinies: 1 },
  { frogId: 3, copies: 1, shinies: 0 },
  { frogId: 6, copies: 4, shinies: 0 },
  { frogId: 10, copies: 1, shinies: 0 },
  { frogId: 12, copies: 0, shinies: 1 },
  { frogId: 18, copies: 1, shinies: 0 },
];
const FULL: FrogHolding[] = FROGS.map(({ id }) => ({
  frogId: id,
  copies: (id * 3) % 5,
  shinies: id % 4 === 0 || (id * 3) % 5 === 0 ? 1 + (id % 3) : 0,
}));

export default async function FrogsPreviewPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  if (process.env.DASHBOARD_PREVIEW !== '1' || process.env.NODE_ENV === 'production') notFound();
  const query = await searchParams;
  const on = (key: string) => query[key] === '1';
  const channel = on('brand') ? 'ribbitretreat' : 'thesleepyfroggo';
  const others = query.pages !== '0' && !on('closed'); // they need Points
  const config = twitchChatConfigSchema.parse({
    channel,
    points: { enabled: !on('closed'), name: 'Ribbits', publicLeaderboard: true },
    rewards: {
      enabled: others,
      viewerSite: others,
      rewards: [{ id: 'hydrate', title: 'Hydrate', command: 'hydrate', cost: 250, allowWeb: true }],
    },
    tts: { enabled: others, web: { enabled: others } },
    frogBox: {
      enabled: true,
      ...(on('free') ? { cost: 0 } : {}),
      ...(on('renamed')
        ? {
            open: { command: 'mysterybox' },
            collection: { command: 'myfrogs' },
            show: { command: 'flex' },
          }
        : {}),
      ...(on('strict') ? { cooldown: 5_400, perStream: 3, permission: 'subscriber' } : {}),
    },
  });
  const holdings = query.frogs === 'full' ? FULL : query.frogs === 'none' ? [] : FEW;
  const book = frogBook(config.frogBox.odds, on('signedout') ? null : holdings);
  const viewer = on('signedout')
    ? null
    : {
        name: on('long') ? 'WWWWWWWWWWWWWWWWWWWWWWWWW' : 'FrogFan',
        balance: on('closed') ? null : on('long') ? 1_234_567_890 : 1_370,
        ignored: on('ignored'),
      };
  const notice = signInNotice(query.signin);
  const home = homepageChannel();

  if (publicTheme(channel) === 'froggo') {
    return (
      <PublicShell
        site={await pondSite({ page: 'frogs', guild: GUILD, channel, config, home })}
        className="pg-frogs"
      >
        <FrogsView
          config={config}
          book={book}
          viewer={viewer}
          signInHref={viewerLoginHref(GUILD.id, 'frogs')}
          notice={notice}
        />
      </PublicShell>
    );
  }
  return (
    <PublicChannelShell
      page="frogs"
      guild={GUILD}
      channel={channel}
      config={config}
      home={home}
      eyebrow={
        <>
          <Package aria-hidden className="h-3.5 w-3.5" />
          Frog collection
        </>
      }
    >
      <ViewerBar
        guildId={GUILD.id}
        channel={channel}
        page="frogs"
        viewer={viewer && { name: viewer.name, login: 'frogfan' }}
        balance={viewer?.balance ?? null}
        currency="Ribbits"
        notice={notice}
        ignored={viewer?.ignored}
        ttsOpen
      />
      <FrogsBody config={config} book={book} />
    </PublicChannelShell>
  );
}
