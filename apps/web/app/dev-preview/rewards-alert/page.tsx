import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { RewardAlertCardData } from '../../../components/twitch/reward-alert-card';
import { RewardSticker, RewardStickerStyles } from '../../../components/twitch/reward-sticker';
import { REWARD_ALERTS_SOURCE_SIZE } from '../../../lib/reward-alerts';
import { RewardAlertReplay } from './replay';

/**
 * DEV ONLY: the on-screen reward alert (the OBS overlay at
 * /overlay/rewards/<key>) with made-up redeems, so its look can be checked and
 * screenshotted without OBS, a database or Redis. The same gate as
 * /dev-preview. Options: ?bg=light (a light backdrop instead of OBS's
 * checkerboard), ?seconds=3 (the replay's time on screen).
 */
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Reward alert preview' };

// The icon here is a file in /public; real icons are uploads (/media/<id>.png),
// which buildRewardAlert checks before an alert is ever pushed.
const VARIANTS: { label: string; alert: RewardAlertCardData }[] = [
  {
    label: 'With an icon',
    alert: {
      viewer: 'FrogFan',
      reward: 'Hydrate🫗',
      cost: 250,
      currency: 'Ribbits',
      input: null,
      color: '#3FAE6A',
      icon: '/hopps-icon.png',
    },
  },
  {
    label: 'No icon (the points glyph), Twitch purple',
    alert: {
      viewer: 'TadpoleTim',
      reward: 'Posture check',
      cost: 100,
      currency: 'Ribbits',
      input: null,
      color: '#9147FF',
      icon: null,
    },
  },
  {
    label: 'With text',
    alert: {
      viewer: 'LilyPadLuna',
      reward: 'Choose My Survivor!🔦',
      cost: 1500,
      currency: 'Ribbits',
      input: 'Meg Thomas, and please do the gen this time',
      color: '#FF6905',
      icon: null,
    },
  },
  {
    label: 'Free (a mod)',
    alert: {
      viewer: 'ModFroggo',
      reward: 'Hydrate🫗',
      cost: 0,
      currency: 'Ribbits',
      input: null,
      color: '#00C8AF',
      icon: null,
    },
  },
  {
    label: 'Light colour, longest name and text (clamped)',
    alert: {
      viewer: 'AVeryLongTwitchName12345',
      reward: 'A reward with the longest name you can give',
      cost: 1000000,
      currency: 'Ribbits',
      input:
        'This is a long message that goes on and on to show how the card cuts the text after two lines so it never grows past the size of the OBS source, whatever a viewer types into the box…',
      color: '#FFD000',
      icon: null,
    },
  },
];

export default async function RewardAlertPreview({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (process.env.DASHBOARD_PREVIEW !== '1' || process.env.NODE_ENV === 'production') notFound();
  const query = await searchParams;
  const light = query.bg === 'light';
  const seconds = Math.min(20, Math.max(3, Number(query.seconds) || 4));

  return (
    <main
      className="min-h-screen p-8"
      style={{ background: light ? '#f4f1e8' : '#0e0e10', color: light ? '#18181b' : '#efeff1' }}
    >
      <RewardStickerStyles />
      <div className="mx-auto flex max-w-3xl flex-col gap-8">
        <header className="flex flex-col gap-1">
          <h1 className="text-xl font-semibold">Reward alert</h1>
          <p className="text-sm opacity-70">
            The OBS overlay’s card. Above: the overlay’s own timing, in a{' '}
            {REWARD_ALERTS_SOURCE_SIZE.width} × {REWARD_ALERTS_SOURCE_SIZE.height} source. Below:
            each variant, still.
          </p>
        </header>

        <RewardAlertReplay
          alerts={VARIANTS.map((variant) => variant.alert)}
          seconds={seconds}
          light={light}
        />

        {VARIANTS.map((variant) => (
          <section key={variant.label} className="flex flex-col gap-2">
            <h2 className="text-sm font-medium opacity-70">{variant.label}</h2>
            <RewardSticker alert={variant.alert} still />
          </section>
        ))}
      </div>
    </main>
  );
}
