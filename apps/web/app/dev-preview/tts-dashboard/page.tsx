import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { twitchChatConfigSchema } from '@refx/shared';
import { DashboardShell } from '../../../components/dashboard-shell';
import { TtsEditor } from '../../../components/twitch/tts-editor';
import { PageHeader } from '../../../components/twitch/ui';

/**
 * DEV ONLY: the dashboard's TTS settings with the "Viewer website" card, with
 * static mock settings, so its look can be checked without a database. The
 * same gate as /dev-preview. Options: ?web=off, ?site=off (the viewer site
 * switched off on the Rewards page), ?access=reconnect|missing (the
 * broadcaster can't be asked about bans or AutoMod), ?approval=1 (mods approve
 * each message: shows the mod approval page link, or with ?site=off why there
 * is none), ?modcheck=reconnect|missing (the approval page can't recognise
 * mods). Saving needs a database.
 */
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'TTS dashboard preview' };

const GUILD_ID = '100000000000000001';

export default async function TtsDashboardPreview({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (process.env.DASHBOARD_PREVIEW !== '1' || process.env.NODE_ENV === 'production') notFound();
  const query = await searchParams;
  const config = twitchChatConfigSchema.parse({
    channel: 'thesleepyfroggo',
    points: { enabled: true, name: 'Ribbits' },
    rewards: { viewerSite: query.site !== 'off', pricing: { vipDiscount: 20, modsFree: true } },
    tts: {
      enabled: true,
      voice: 'polly-brian',
      requireApproval: query.approval === '1',
      command: { enabled: true, cost: 2000 },
      web: { enabled: query.web !== 'off', voices: ['en_US-joe-medium', 'polly-amy'] },
    },
  });

  return (
    <DashboardShell
      guildId={GUILD_ID}
      current={{ name: 'Ribbit Retreat', icon: null }}
      guilds={[{ id: GUILD_ID, name: 'Ribbit Retreat', icon: null }]}
      globallyOff={new Set()}
      mode="twitch"
      activeHref={`/servers/${GUILD_ID}/twitch/tts`}
    >
      <div className="flex flex-col gap-5">
        <PageHeader title="Text to speech">
          Viewers’ messages are read aloud on stream: with !tts, the viewer website, a channel point
          reward, bits cheers or resub messages.
        </PageHeader>
        <TtsEditor
          guildId={GUILD_ID}
          config={config}
          overlayUrl="https://thesleepyfroggo.com/overlay/tts/preview"
          rewardAccess="ok"
          polly={{ configured: true, ok: true, monthChars: 12_345, limit: 1_000_000 }}
          siteUrl="https://thesleepyfroggo.com/tts"
          queueUrl="https://thesleepyfroggo.com/tts/queue"
          siteAccess={query.access === 'reconnect' || query.access === 'missing' ? query.access : 'ok'}
          queueModCheck={query.modcheck === 'reconnect' || query.modcheck === 'missing' ? query.modcheck : 'ok'}
        />
      </div>
    </DashboardShell>
  );
}
