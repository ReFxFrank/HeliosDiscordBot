import type { Metadata, Viewport } from 'next';
import { notFound } from 'next/navigation';
import { Mic, Radio } from 'lucide-react';
import { rewardPerks, ttsPrice, twitchChatConfigSchema } from '@refx/shared';
import { homepageChannel } from '../../../lib/homepage-env';
import { PublicChannelShell } from '../../../components/twitch/public-channel-shell';
import { viewerLoginHref } from '../../../lib/viewer-rewards';
import { ttsHistoryVoice, ttsSendState, ttsVoiceOptions } from '../../../lib/viewer-tts';
import { TtsForm } from '../../c/[channel]/tts/tts-form';
import { TtsHistory, type TtsHistoryRow } from '../../c/[channel]/tts/tts-history';
import { ViewerBar } from '../../c/[channel]/viewer-bar';
import '../../leaderboard/[guildId]/twitch/leaderboard.css';
import '../../c/[channel]/rewards.css';

/**
 * DEV ONLY: the viewer site's TTS page (/c/<channel>/tts) with static mock
 * data, so its look can be checked without a database, Redis or Twitch. The
 * same gate as /dev-preview. Options: ?signedout=1, ?offline=1, ?vip=1,
 * ?mod=1, ?one=1 (only the main voice), and ?state=waiting|cooldown|short|full
 * (why Send is off). Send itself needs a database.
 */
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'TTS preview' };
export const viewport: Viewport = { themeColor: '#fbf3e4' };

const GUILD_ID = '100000000000000001';
const NOW = Date.UTC(2026, 11, 16, 20, 0);

const config = (oneVoice: boolean) =>
  twitchChatConfigSchema.parse({
    channel: 'thesleepyfroggo',
    points: { enabled: true, name: 'Ribbits' },
    rewards: {
      viewerSite: true,
      pricing: { vipDiscount: 20, modsFree: true },
      rewards: [{ id: 'hydrate', title: 'Hydrate🫗', command: 'hydrate', cost: 250, allowWeb: true }],
    },
    tts: {
      enabled: true,
      voice: 'polly-brian',
      maxChars: 200,
      command: { enabled: true, cost: 2000 },
      web: { enabled: true, voices: oneVoice ? [] : ['en_US-joe-medium', 'polly-amy', 'polly-ivy'] },
    },
  });

const HISTORY: TtsHistoryRow[] = ([
  {
    id: 't1',
    text: 'hello froggo, love the stream!',
    voice: 'polly-brian',
    cost: 2000,
    status: 'CHECKING',
    refundReason: null,
    refundDetail: null,
    createdAt: new Date(NOW - 20_000),
    message: null,
  },
  {
    id: 't2',
    text: 'ribbit ribbit',
    voice: 'polly-amy',
    cost: 2000,
    status: 'QUEUED',
    refundReason: null,
    refundDetail: null,
    createdAt: new Date(NOW - 9 * 60_000),
    // Read by the built-in voice: Polly was down.
    message: { status: 'played', voice: 'en_US-joe-medium' },
  },
  {
    id: 't3',
    text: 'is this thing on',
    voice: 'en_US-joe-medium',
    cost: 2000,
    status: 'REFUNDED',
    refundReason: 'refused',
    refundDetail: 'Text to speech is on cooldown for 42s.',
    createdAt: new Date(NOW - 50 * 60_000),
    message: null,
  },
  {
    id: 't4',
    text: 'skip me',
    voice: 'polly-brian',
    cost: 2000,
    status: 'QUEUED',
    refundReason: null,
    refundDetail: null,
    createdAt: new Date(NOW - 3 * 3_600_000),
    message: { status: 'skipped', voice: 'polly-brian' },
  },
  {
    id: 't5',
    text: 'hi from a new account',
    voice: 'polly-brian',
    cost: 2000,
    status: 'REFUNDED',
    refundReason: 'followers_only',
    refundDetail: null,
    createdAt: new Date(NOW - 5 * 3_600_000),
    message: null,
  },
] satisfies (Omit<TtsHistoryRow, 'voiceLabel'> & { voice: string })[]).map((row) => ({
  ...row,
  voiceLabel: ttsHistoryVoice(row),
}));

export default async function TtsPreviewPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (process.env.DASHBOARD_PREVIEW !== '1' || process.env.NODE_ENV === 'production') notFound();
  const query = await searchParams;
  const CONFIG = config(query.one === '1');
  const signedIn = query.signedout !== '1';
  const live = query.offline !== '1';
  const roles = { broadcaster: false, moderator: query.mod === '1', vip: query.vip === '1' };
  const price = ttsPrice(CONFIG, roles);
  const balance = query.state === 'short' ? 600 : 5370;
  const usage = {
    active: query.state === 'full' ? CONFIG.tts.maxQueue : 2,
    mine: query.state === 'waiting' ? 1 : 0,
    lastAt: query.state === 'cooldown' ? new Date(NOW - 15_000) : null,
  };
  const state = ttsSendState({
    viewer: signedIn ? { balance, ignored: false, staff: roles.moderator } : null,
    price,
    liveOnly: CONFIG.tts.liveOnly,
    live,
    usage: signedIn ? usage : null,
    maxQueue: CONFIG.tts.maxQueue,
    userCooldown: CONFIG.tts.userCooldown,
    now: NOW,
  });

  return (
    <PublicChannelShell
      page="tts"
      guild={{ id: GUILD_ID, name: 'Ribbit Retreat', icon: null }}
      channel="thesleepyfroggo"
      config={CONFIG}

      home={homepageChannel()}
      eyebrow={
        <>
          <Mic aria-hidden className="h-3.5 w-3.5" />
          Text to speech
        </>
      }
    >
      <ViewerBar
        guildId={GUILD_ID}
        channel="thesleepyfroggo"
        page="tts"
        viewer={signedIn ? { name: 'FrogFan', login: 'frogfan' } : null}
        balance={balance}
        currency="Ribbits"
        notice={null}
        ttsOpen
      />
      <div className="trw-toolbar">
        <span className="trw-live" data-live={live || undefined}>
          <Radio aria-hidden className="trw-icon" />
          {live ? 'Live now' : 'Offline'}
        </span>
        <span className="trw-perks">
          {[rewardPerks(CONFIG.rewards.pricing), 'Only while live', 'Announced in chat'].join(' · ')}
        </span>
      </div>
      <TtsForm
        guildId={GUILD_ID}
        state={state}
        voices={ttsVoiceOptions(CONFIG.tts)}
        price={price}
        basePrice={CONFIG.tts.command.cost}
        currency="Ribbits"
        balance={signedIn ? balance : null}
        maxChars={CONFIG.tts.maxChars}
        announceName={CONFIG.tts.announceName}
        signInHref={viewerLoginHref(GUILD_ID, 'tts')}
        serverNow={NOW}
        shortVoiceNote
      />
      {signedIn && <TtsHistory rows={HISTORY} currency="Ribbits" now={NOW} />}
    </PublicChannelShell>
  );
}
