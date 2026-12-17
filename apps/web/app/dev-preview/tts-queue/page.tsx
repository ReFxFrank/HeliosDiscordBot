import type { Metadata, Viewport } from 'next';
import { notFound } from 'next/navigation';
import { ShieldCheck } from 'lucide-react';
import { twitchChatConfigSchema } from '@refx/shared';
import { homepageChannel } from '../../../lib/homepage-env';
import { PublicChannelShell } from '../../../components/twitch/public-channel-shell';
import { ttsQueueItem, type TtsQueueAccess } from '../../../lib/tts-queue';
import { TtsQueueBody } from '../../c/[channel]/tts/queue/tts-queue-body';
import { ViewerBar } from '../../c/[channel]/viewer-bar';
import '../../leaderboard/[guildId]/twitch/leaderboard.css';
import '../../c/[channel]/rewards.css';

/**
 * DEV ONLY: the mods' TTS queue (/c/<channel>/tts/queue) with static mock
 * messages, so its look can be checked without a database, Redis or Twitch.
 * The same gate as /dev-preview. Options: ?state=empty (nothing waiting),
 * ?state=denied (signed in, not a mod), ?state=signedout,
 * ?state=reconnect|missing (mods can't be checked), ?state=unchecked
 * (Twitch didn't answer), ?approval=off. Approve
 * and Reject answer locally here; Listen needs the real page.
 */
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'TTS queue preview', robots: { index: false } };
export const viewport: Viewport = { themeColor: '#fbf3e4' };

const GUILD_ID = '100000000000000001';
const NOW = Date.UTC(2026, 11, 16, 20, 0);
const MAX_AGE = 10;

const CONFIG = (approval: boolean) =>
  twitchChatConfigSchema.parse({
    channel: 'thesleepyfroggo',
    points: { enabled: true, name: 'Ribbits' },
    rewards: { viewerSite: true },
    tts: {
      enabled: true,
      voice: 'polly-brian',
      requireApproval: approval,
      maxAgeMinutes: MAX_AGE,
      web: { enabled: true, voices: ['polly-amy'] },
    },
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
    'Okay so this is a really long one on purpose: I just wanted to say that the cozy vibes tonight are immaculate, the rain sounds are perfect, and please never stop doing the little ribbit when someone follows. Also hi to everyone in chat!',
    95,
    'polly-amy',
  ),
  row('3', 'pending', 'reward', 'xX_Bullfrog_Xx', 'ribbit ribbit ribbit', 40),
  row('4', 'pending', 'bits', 'MossyMarsh', 'Cheer for the frog!', 4),
];

const UP_NEXT = [
  row('5', 'playing', 'command', 'PondSkipper', 'is this thing on?', 520),
  row('6', 'queued', 'web', 'NightNewt', 'goodnight everyone', 300, 'polly-amy'),
];

export default async function TtsQueuePreviewPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (process.env.DASHBOARD_PREVIEW !== '1' || process.env.NODE_ENV === 'production') notFound();
  const query = await searchParams;
  const state = typeof query.state === 'string' ? query.state : '';
  const config = CONFIG(query.approval !== 'off');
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
  const pending = state === 'empty' ? [] : PENDING.map((r) => ttsQueueItem(r, MAX_AGE, NOW));
  const upNext = state === 'empty' ? [] : UP_NEXT.map((r) => ttsQueueItem(r, MAX_AGE, NOW));

  return (
    <PublicChannelShell
      page="ttsqueue"
      guild={{ id: GUILD_ID, name: 'Ribbit Retreat', icon: null }}
      channel="thesleepyfroggo"
      config={config}
      home={homepageChannel()}
      eyebrow={
        <>
          <ShieldCheck aria-hidden className="h-3.5 w-3.5" />
          TTS queue for mods
        </>
      }
    >
      <ViewerBar
        guildId={GUILD_ID}
        channel="thesleepyfroggo"
        page="ttsqueue"
        viewer={state === 'signedout' ? null : { name: 'FrogFan', login: 'frogfan' }}
        balance={0}
        currency="Ribbits"
        notice={null}
        ttsOpen
      />
      <TtsQueueBody
        guildId={GUILD_ID}
        channel="thesleepyfroggo"
        access={access}
        approval={config.tts.requireApproval}
        pending={pending}
        upNext={upNext}
        maxAgeMinutes={MAX_AGE}
        demo
        highlight={pending.slice(-1).map((item) => item.id)}
      />
    </PublicChannelShell>
  );
}
