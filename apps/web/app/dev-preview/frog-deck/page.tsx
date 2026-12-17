import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { DashboardShell } from '../../../components/dashboard-shell';
import { DeckEditor } from '../../../components/twitch/deck/deck-editor';
import { DeckScreen } from '../../../components/twitch/deck/deck-screen';
import { PageHeader } from '../../../components/twitch/ui';
import { PREVIEW_GUILD_ID, previewConfig, previewStatus } from './fixtures';

/**
 * DEV ONLY: the dashboard's Frog Deck with made-up buttons and a made-up
 * overlay (OBS connected with the scenes Starting Soon, Live, BRB and Ending,
 * Mic/Aux muted, BGM playing, streaming; VTube Studio with Cry, Hearts and
 * Angry), so its look can be checked without a database, OBS or VTube
 * Studio. The same gate as /dev-preview. Presses, Test and Save answer
 * locally. Options: ?state=empty (no buttons: the starter offer),
 * ?state=disconnected (the overlay can't reach OBS), ?state=nooverlay (the
 * overlay isn't open), ?edit=1 (opens in edit mode), ?screen=1 (the
 * full-screen page), ?mods=off (mods' deck switched off),
 * ?modcheck=reconnect|missing, ?app=streamlabs (the overlay talks to
 * Streamlabs Desktop instead of OBS: Streamlabs pills, no media, and the
 * Connect your streaming app card on its Streamlabs steps).
 */
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Frog Deck preview', robots: { index: false } };

export default async function FrogDeckPreview({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (process.env.DASHBOARD_PREVIEW !== '1' || process.env.NODE_ENV === 'production') notFound();
  const query = await searchParams;
  const state = typeof query.state === 'string' ? query.state : '';
  const config = previewConfig({ empty: state === 'empty', modsEnabled: query.mods !== 'off' });
  const status =
    state === 'nooverlay'
      ? null
      : previewStatus(
          state === 'disconnected' ? 'unreachable' : 'connected',
          query.app === 'streamlabs' ? 'streamlabs' : 'obs',
        );
  const base = 'https://thesleepyfroggo.com';

  if (query.screen === '1') {
    return (
      <DeckScreen
        guildId={PREVIEW_GUILD_ID}
        deck={config.deck}
        initialStatus={status}
        backHref="/dev-preview/frog-deck"
        demo
      />
    );
  }

  return (
    <DashboardShell
      guildId={PREVIEW_GUILD_ID}
      current={{ name: 'Ribbit Retreat', icon: null }}
      guilds={[{ id: PREVIEW_GUILD_ID, name: 'Ribbit Retreat', icon: null }]}
      globallyOff={new Set()}
      mode="twitch"
      activeHref={`/servers/${PREVIEW_GUILD_ID}/twitch/deck`}
    >
      <div className="flex flex-col gap-5">
        <PageHeader title="Frog Deck">
          Your own stream deck: buttons that switch OBS scenes, mute your mic, end the stream, play
          your model’s expressions and more. Press them here, full screen on a tablet or phone, or
          in an OBS dock. Your mods can have a deck too.
        </PageHeader>
        <DeckEditor
          guildId={PREVIEW_GUILD_ID}
          config={config}
          initialStatus={status}
          overlayUrl={`${base}/overlay/bonk/preview-key`}
          screenUrl="/dev-preview/frog-deck?screen=1"
          modDeckUrl={`${base}/deck`}
          modCheck={
            query.modcheck === 'reconnect' || query.modcheck === 'missing' ? query.modcheck : 'ok'
          }
          demo
          startEditing={query.edit === '1'}
        />
      </div>
    </DashboardShell>
  );
}
