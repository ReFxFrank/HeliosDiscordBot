import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { raidPartySchema, streamAlertDesignSchema, STROBE_WARNING } from '@refx/shared';
import { DESIGN_PRESETS } from '../../../components/twitch/stream-alerts/stream-alerts-form';
import { StreamAlertsReplay, type ReplayItem } from './replay';

/**
 * DEV ONLY: the Stream Alerts overlay (/overlay/alerts/<key>) with made-up
 * alerts and a made-up raid party, so the look can be checked and
 * screenshotted without OBS, a database or Redis. The same gate as
 * /dev-preview. Options: ?bg=light (a light backdrop), ?only=party (just the
 * party), ?only=alerts (no party), ?only=goal or ?only=bits (just that
 * alert), ?strobe=1 (switches the party's strobe on and allows it: 2 flashes
 * a second), ?full=1 (the stage fills the window, as the 1920×1080 OBS source
 * does). Audio is muted.
 */
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Stream alerts preview', robots: { index: false } };

const TITLES: Record<string, [string, string]> = {
  'pond-card': ['$(name) followed!', 'Welcome to the pond.'],
  'big-gif': ['Goal reached!', 'We hit $(target) $(metric)!'],
  'lower-third': ['$(name) subscribed!', 'Thank you for the $(tier) sub!'],
  'confetti-blast': ['$(name) gifted $(amount) subs!', 'Thank you so much!'],
  arcade: ['$(name) cheered $(amount) bits!', 'Ribbit!'],
};

export default async function StreamAlertsPreview({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (process.env.DASHBOARD_PREVIEW !== '1' || process.env.NODE_ENV === 'production') notFound();
  const query = await searchParams;
  const light = query.bg === 'light';
  const only = typeof query.only === 'string' ? query.only : '';
  const strobe = query.strobe === '1';
  const full = query.full === '1';

  const presetItems: ReplayItem[] = DESIGN_PRESETS.map((preset) => {
    const [title, message] = TITLES[preset.id] ?? ['$(name)!', ''];
    return {
      kind: 'alert',
      label: preset.label,
      design: streamAlertDesignSchema.parse({
        ...preset.design,
        text: { ...preset.design.text, title, message },
        duration: { mode: 'fixed', seconds: 5 },
      }),
      vars: { name: 'FrogFan', tier: 'Tier 1', amount: 50, target: 100, metric: 'followers' },
    };
  });

  const extraItems: ReplayItem[] = [
    {
      kind: 'alert',
      label: 'A follower goal',
      design: streamAlertDesignSchema.parse({
        ...DESIGN_PRESETS[0].design,
        text: {
          ...DESIGN_PRESETS[0].design.text,
          title: '$(goal): done!',
          message: '$(count) of $(target) $(metric). Next: $(next)',
        },
        duration: { mode: 'fixed', seconds: 5 },
      }),
      vars: { goal: 'Road to 100', count: 100, target: 100, metric: 'followers', next: 200 },
    },
    {
      kind: 'alert',
      label: 'Bits ≥ 500',
      design: streamAlertDesignSchema.parse({
        ...DESIGN_PRESETS[3].design,
        text: {
          ...DESIGN_PRESETS[3].design.text,
          title: '$(name) cheered $(amount) bits!',
          message: '$(message)',
        },
        duration: { mode: 'fixed', seconds: 5 },
      }),
      vars: { name: 'LilyPadLuna', amount: 1500, message: 'Take my bits, froggo!' },
    },
  ];

  const party = raidPartySchema.parse({
    enabled: true,
    durationSeconds: 10,
    endWithTrack: false,
    text: { title: '$(raider) is raiding!', subtitle: 'Welcome, $(viewers) raiders!' },
    lights: {
      effects: ['edgeGlow', 'beams', 'confetti'],
      palette: 'rainbow',
      strobe: { enabled: strobe, hz: 2 },
    },
  });
  const partyItem: ReplayItem = {
    kind: 'party',
    label: strobe ? 'Raid party (strobe on)' : 'Raid party',
    party,
    raider: { name: 'TadpoleTim', login: 'tadpoletim', avatar: null },
    viewers: 87,
  };

  const [goalItem, bitsItem] = extraItems as [ReplayItem, ReplayItem];
  const items =
    only === 'party'
      ? [partyItem]
      : only === 'goal'
        ? [goalItem]
        : only === 'bits'
          ? [bitsItem]
          : only === 'alerts'
            ? [...presetItems, ...extraItems]
            : [...presetItems, ...extraItems, partyItem];

  if (full) return <StreamAlertsReplay items={items} light={light} strobe={strobe} full />;

  return (
    <main
      className="min-h-screen p-8"
      style={{ background: light ? '#f4f1e8' : '#0e0e10', color: light ? '#18181b' : '#efeff1' }}
    >
      <div className="mx-auto flex max-w-5xl flex-col gap-6">
        <header className="flex flex-col gap-1">
          <h1 className="text-xl font-semibold">Stream alerts</h1>
          <p className="text-sm opacity-70">
            The OBS overlay’s alerts and raid party, looping on a checkerboard. Muted. Options:
            ?bg=light, ?only=party, ?only=alerts, ?only=goal, ?only=bits, ?strobe=1, ?full=1.
          </p>
          {strobe && <p className="text-sm text-amber-500">{STROBE_WARNING}</p>}
        </header>
        <StreamAlertsReplay items={items} light={light} strobe={strobe} />
      </div>
    </main>
  );
}
