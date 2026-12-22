import type { Metadata, Viewport } from 'next';
import { notFound } from 'next/navigation';
import { TWITCH_TTS_VOICES, ttsPrice, twitchChatConfigSchema } from '@refx/shared';
import { pondSite } from '../../../components/pond/site';
import type { SpeakMessage } from '../../../components/pond/speak/messages';
import { SpeakPage } from '../../../components/pond/speak/speak-page';
import { homepageChannel } from '../../../lib/homepage-env';
import { signInNotice, viewerLoginHref } from '../../../lib/viewer-rewards';
import { ttsSendMessage, ttsSendState } from '../../../lib/viewer-tts';
import type { ViewerTtsOutcome } from '../../../lib/viewer-tts-actions';

/**
 * DEV ONLY: the text to speech page (/tts) from fixtures, so it can be checked
 * without a database, Redis or Twitch. The same gate as /dev-preview.
 *
 * Who: ?signedout=1, ?vip=1, ?mod=1, ?ignored=1, ?long=1 (long name, big
 * balance), ?signin=expired|cancelled|failed.
 * Why Send is off: ?offline=1, ?state=waiting|cooldown|short|full.
 * The channel: ?approve=1 (mods approve every message), ?voices=one|all,
 * ?free=1, ?noname=1 (no name read first), ?always=1 (not only while live).
 * The messages: ?messages=0, 1 or long.
 * Send answers after a moment without sending anything: ?send=short makes it
 * refuse, ?send=down breaks the connection.
 */
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'TTS preview', robots: { index: false } };
export const viewport: Viewport = { themeColor: '#fbf3e4' };

const GUILD = { id: '100000000000000001', name: 'Ribbit Retreat' };
const CHANNEL = 'thesleepyfroggo';
const NOW = Date.UTC(2026, 11, 16, 20, 0);

async function pretendSend(): Promise<ViewerTtsOutcome> {
  'use server';
  if (process.env.DASHBOARD_PREVIEW !== '1' || process.env.NODE_ENV === 'production') notFound();
  await new Promise((resolve) => setTimeout(resolve, 500));
  return {
    ok: true,
    message: ttsSendMessage({ ok: true, price: 2000, currency: 'Ribbits', balance: 28_131 }),
  };
}

async function pretendRefuse(): Promise<ViewerTtsOutcome> {
  'use server';
  return {
    ok: false,
    message: ttsSendMessage({ ok: false, reason: 'short', currency: 'Ribbits', maxChars: 200 }),
  };
}

async function pretendDown(): Promise<ViewerTtsOutcome> {
  'use server';
  throw new Error('Preview: the send broke on purpose.');
}

const message = (
  id: string,
  text: string,
  minutes: number,
  rest: Partial<SpeakMessage> = {},
): SpeakMessage => ({
  id,
  text,
  voice: 'polly-brian',
  cost: 2000,
  status: 'QUEUED',
  refundReason: null,
  refundDetail: null,
  createdAt: new Date(NOW - minutes * 60_000),
  message: { status: 'played' },
  ...rest,
});

const MESSAGES: SpeakMessage[] = [
  message('t1', 'hello froggo, love the stream!', 0.3, { status: 'CHECKING', message: null }),
  message('t2', 'one for the queue', 2, { message: { status: 'pending' }, cost: 0 }),
  message('t3', 'can you hear me', 4, { message: { status: 'playing' }, voice: 'polly-ivy' }),
  // Read by the built-in voice: Polly was down.
  message('t4', 'ribbit ribbit', 9, {
    voice: 'polly-amy',
    message: { status: 'played', voice: 'en_US-joe-medium' },
  }),
  message('t5', 'is this thing on', 50, {
    voice: 'en_US-joe-medium',
    status: 'REFUNDED',
    refundReason: 'refused',
    refundDetail: 'Text to speech is on cooldown for 42s.',
    message: null,
  }),
  message('t6', 'skip me', 180, { message: { status: 'skipped' } }),
  message('t7', 'hi from a new account', 300, {
    voice: 'polly-amy',
    status: 'REFUNDED',
    refundReason: 'followers_only',
    message: null,
  }),
];
const LONG = [
  message('l1', `${'a very long message about frogs '.repeat(12)}${'ribbit'.repeat(18)}`, 3),
  ...MESSAGES,
];

export default async function TtsPreviewPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  if (process.env.DASHBOARD_PREVIEW !== '1' || process.env.NODE_ENV === 'production') notFound();
  const query = await searchParams;
  const on = (key: string) => query[key] === '1';
  const config = twitchChatConfigSchema.parse({
    channel: CHANNEL,
    points: { enabled: true, name: 'Ribbits' },
    rewards: {
      enabled: true,
      viewerSite: true,
      pricing: { vipDiscount: 20, modsFree: true },
      rewards: [{ id: 'hydrate', title: 'Hydrate', command: 'hydrate', cost: 250, allowWeb: true }],
    },
    tts: {
      enabled: true,
      voice: 'polly-brian',
      maxChars: 200,
      announceName: !on('noname'),
      liveOnly: !on('always'),
      requireApproval: on('approve'),
      command: { enabled: true, cost: on('free') ? 0 : 2000 },
      web: {
        enabled: true,
        voices:
          query.voices === 'one'
            ? []
            : query.voices === 'all'
              ? TWITCH_TTS_VOICES.map((voice) => voice.id)
              : ['en_US-joe-medium', 'polly-amy', 'polly-ivy'],
      },
    },
  });
  const { tts } = config;
  const signedIn = !on('signedout');
  const live = !on('offline');
  const roles = { broadcaster: false, moderator: on('mod'), vip: on('vip') };
  const price = ttsPrice(config, roles);
  const balance = query.state === 'short' ? 1370 : on('long') ? 1_234_567_890 : 30_131;
  const state = ttsSendState({
    viewer: signedIn ? { balance, ignored: on('ignored'), staff: roles.moderator } : null,
    price,
    liveOnly: tts.liveOnly,
    live,
    usage: signedIn
      ? {
          active: query.state === 'full' ? tts.maxQueue : 2,
          mine: query.state === 'waiting' ? 1 : 0,
          lastAt: query.state === 'cooldown' ? new Date(NOW - 15_000) : null,
        }
      : null,
    maxQueue: tts.maxQueue,
    userCooldown: tts.userCooldown,
    now: NOW,
  });
  const messages =
    query.messages === '0'
      ? []
      : query.messages === '1'
        ? MESSAGES.slice(3, 4)
        : query.messages === 'long'
          ? LONG
          : MESSAGES;
  const site = await pondSite({
    page: 'tts',
    guild: GUILD,
    channel: CHANNEL,
    config,
    home: homepageChannel(),
  });

  return (
    <SpeakPage
      site={{ ...site, live }}
      guildId={GUILD.id}
      config={config}
      viewer={
        signedIn ? { name: on('long') ? 'WWWWWWWWWWWWWWWWWWWWWWWWW' : 'FrogFan', balance } : null
      }
      notice={signInNotice(query.signin)}
      ignored={signedIn && on('ignored')}
      state={state}
      price={price}
      live={live}
      messages={signedIn ? messages : []}
      now={NOW}
      signInHref={viewerLoginHref(GUILD.id, 'tts')}
      rewardsHref="/rewards"
      queueHref={tts.requireApproval && roles.moderator ? '/tts/queue' : null}
      send={
        query.send === 'short' ? pretendRefuse : query.send === 'down' ? pretendDown : pretendSend
      }
    />
  );
}
