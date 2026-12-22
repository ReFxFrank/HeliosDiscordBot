import type { Metadata, Viewport } from 'next';
import { notFound } from 'next/navigation';
import { twitchChatConfigSchema } from '@refx/shared';
import { QueueView } from '../../../components/pond/mod-queue/queue-view';
import { PublicShell } from '../../../components/pond/public-shell';
import { pondSite } from '../../../components/pond/site';
import { ttsQueueItem, type TtsQueueAccess } from '../../../lib/tts-queue';
import { signInNotice, viewerLoginHref } from '../../../lib/viewer-rewards';

/**
 * DEV ONLY: the mods' TTS queue (/c/<channel>/tts/queue) with static mock
 * messages, so its look can be checked without a database, Redis or Twitch.
 * The same gate as /dev-preview. Options: ?state=empty (nothing waiting),
 * ?state=denied (signed in, not a mod), ?state=signedout,
 * ?state=reconnect|missing (mods can't be checked), ?state=unchecked
 * (Twitch didn't answer), ?approval=off, ?count=1 (how many are waiting, up
 * to 60), ?long=1 (long names and texts), ?air=0 (nothing playing or up next),
 * ?answer=handled|error (what Approve and Reject come back with; both answer
 * locally), ?notice=expired, ?live=1. Listen needs the real page.
 */
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'TTS queue preview', robots: { index: false } };
export const viewport: Viewport = { themeColor: '#fbf3e4' };

const GUILD_ID = '100000000000000001';
const CHANNEL = 'thesleepyfroggo';
const NOW = Date.UTC(2026, 11, 16, 20, 0);
const MAX_AGE = 10;

const CONFIG = (approval: boolean) =>
  twitchChatConfigSchema.parse({
    channel: CHANNEL,
    points: { enabled: true, name: 'Ribbits', publicLeaderboard: true },
    rewards: { viewerSite: true },
    tts: {
      enabled: true,
      voice: 'polly-brian',
      requireApproval: approval,
      maxAgeMinutes: MAX_AGE,
      web: { enabled: true, voices: ['polly-amy'] },
    },
    defaults: { emotes: { enabled: true } },
  });

const row = (
  id: string,
  status: string,
  source: string,
  userName: string,
  text: string,
  secondsAgo: number,
  voice = 'polly-brian',
) => ({
  id: `00000000-0000-4000-8000-${id.padStart(12, '0')}`,
  status,
  source,
  userName,
  userLogin: userName.toLowerCase(),
  text,
  voice,
  durationMs: Math.max(2_000, text.length * 70),
  createdAt: new Date(NOW - secondsAgo * 1000),
  // What a reject hands back: points for !tts and the website, a cancelled
  // redemption for channel points, nothing for Bits.
  cost: source === 'command' || source === 'web' ? 2000 : 0,
  redemptionId: source === 'reward' ? `redemption-${id}` : null,
  rewardId: source === 'reward' ? 'reward-tts' : null,
});

const PENDING = [
  row('1', 'pending', 'command', 'LilyPadLarry', 'hello froggo, love the stream!', 412),
  row(
    '2',
    'pending',
    'web',
    'TadpoleTess',
    'that flashlight save was the best thing I have seen all week, please do it again',
    95,
    'polly-amy',
  ),
  row('3', 'pending', 'reward', 'xX_Bullfrog_Xx', 'ribbit ribbit ribbit', 40),
  row('4', 'pending', 'bits', 'MossyMarsh', 'Cheer for the frog!', 4),
];

const UP_NEXT = [
  row('105', 'playing', 'command', 'PondSkipper', 'is this thing on?', 520),
  row('106', 'queued', 'web', 'NightNewt', 'goodnight everyone', 300, 'polly-amy'),
];

const LONG_TEXT =
  'Okay so this is a really long one on purpose: I just wanted to say that the cozy vibes tonight are immaculate, the rain sounds are perfect, and please never stop doing the little ribbit when someone follows. Also hi to everyone in chat! ' +
  'ribbitribbitribbitribbitribbitribbitribbitribbitribbitribbitribbitribbitribbit';

export default async function TtsQueuePreviewPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (process.env.DASHBOARD_PREVIEW !== '1' || process.env.NODE_ENV === 'production') notFound();
  const query = await searchParams;
  const one = (key: string) => (typeof query[key] === 'string' ? (query[key] as string) : '');
  const state = one('state');
  const config = CONFIG(one('approval') !== 'off');
  const access: TtsQueueAccess =
    state === 'signedout'
      ? { kind: 'signin' }
      : state === 'denied'
        ? { kind: 'denied' }
        : state === 'unchecked'
          ? { kind: 'unchecked' }
          : state === 'reconnect' || state === 'missing'
            ? { kind: 'no-mod-check', check: state }
            : { kind: 'staff', role: 'moderator' };
  const long = one('long') === '1';
  const stretch = <T extends { userName: string; text: string }>(r: T): T =>
    long ? { ...r, userName: `${r.userName}_of_the_Deep_Pond`, text: LONG_TEXT } : r;
  const count = one('count') ? Math.min(60, Number(one('count')) || 0) : PENDING.length;
  const staff = access.kind === 'staff' && state !== 'empty';
  const pending = !staff
    ? []
    : Array.from({ length: count }, (_, i) => {
        const base = PENDING[i % PENDING.length]!;
        const n = Math.floor(i / PENDING.length);
        return ttsQueueItem(
          stretch(n ? { ...base, id: `${base.id}-${n}`, userName: `${base.userName}${n}` } : base),
          MAX_AGE,
          NOW,
        );
      });
  const upNext =
    !staff || one('air') === '0' ? [] : UP_NEXT.map((r) => ttsQueueItem(stretch(r), MAX_AGE, NOW));
  const answer = one('answer');
  const site = await pondSite({
    page: 'ttsqueue',
    guild: { id: GUILD_ID, name: 'Ribbit Retreat' },
    channel: CHANNEL,
    config,
    home: CHANNEL,
  });

  return (
    <PublicShell
      className="pg-mod-queue"
      site={{
        ...site,
        homeHref: '/',
        minecraft: true,
        mods: { href: '/mods' },
        live: one('live') === '1',
        about: 'Cozy Canadian frog VTuber',
        credits: ['Frog VTuber by MarinkiArt', 'Emotes by AnimationsByK & SupuDigital'],
        community: 'Tadpoles',
        dashboardHref: '/dashboard',
      }}
    >
      <QueueView
        guildId={GUILD_ID}
        channel={CHANNEL}
        access={access}
        viewer={
          state === 'signedout' ? null : { name: long ? 'Sir_Ribbits_A_LotOfLily' : 'LilyPadLarry' }
        }
        notice={signInNotice(one('notice'))}
        loginHref={viewerLoginHref(GUILD_ID, 'ttsqueue')}
        links={{ mods: '/mods', rewards: '/rewards', tts: '/tts' }}
        currency="Ribbits"
        approval={config.tts.requireApproval}
        pending={pending}
        upNext={upNext}
        maxAgeMinutes={MAX_AGE}
        demo={answer === 'handled' || answer === 'error' ? answer : 'ok'}
        highlight={pending.slice(3, 4).map((item) => item.id)}
      />
    </PublicShell>
  );
}
