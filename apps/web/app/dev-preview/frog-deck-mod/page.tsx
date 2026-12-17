import type { Metadata, Viewport } from 'next';
import { notFound } from 'next/navigation';
import { LayoutGrid } from 'lucide-react';
import { homepageChannel } from '../../../lib/homepage-env';
import { deckLive } from '../../../lib/frog-deck';
import type { TtsQueueAccess } from '../../../lib/tts-queue';
import { PublicChannelShell } from '../../../components/twitch/public-channel-shell';
import { DeckBody } from '../../c/[channel]/deck/deck-body';
import { ViewerBar } from '../../c/[channel]/viewer-bar';
import { PREVIEW_GUILD_ID, previewConfig, previewStatus } from '../frog-deck/fixtures';
import '../../leaderboard/[guildId]/twitch/leaderboard.css';
import '../../c/[channel]/rewards.css';

/**
 * DEV ONLY: the mods' Frog Deck (/deck, /c/<channel>/deck) with made-up
 * buttons and overlay state, so its look can be checked without a database,
 * Redis or Twitch. The same gate as /dev-preview. Presses answer locally.
 * Options: ?state=signedout, ?state=denied (signed in, not a mod),
 * ?state=unchecked (Twitch didn't answer), ?state=reconnect|missing (mods
 * can't be checked), ?state=empty (no buttons for mods),
 * ?state=disconnected (the overlay can't reach OBS), ?app=streamlabs (the
 * overlay talks to Streamlabs Desktop instead).
 */
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Mods’ Frog Deck preview', robots: { index: false } };
export const viewport: Viewport = { themeColor: '#fbf3e4' };

export default async function FrogDeckModPreview({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (process.env.DASHBOARD_PREVIEW !== '1' || process.env.NODE_ENV === 'production') notFound();
  const query = await searchParams;
  const state = typeof query.state === 'string' ? query.state : '';
  const config = previewConfig({ empty: state === 'empty' });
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
  const buttons = config.deck.buttons.filter((button) => button.mods);
  const live = deckLive(
    previewStatus(
      state === 'disconnected' ? 'unreachable' : 'connected',
      query.app === 'streamlabs' ? 'streamlabs' : 'obs',
    ),
    buttons,
    [],
  );

  return (
    <PublicChannelShell
      page="deck"
      guild={{ id: PREVIEW_GUILD_ID, name: 'Ribbit Retreat', icon: null }}
      channel="thesleepyfroggo"
      config={config}
      home={homepageChannel()}
      eyebrow={
        <>
          <LayoutGrid aria-hidden className="h-3.5 w-3.5" />
          Frog Deck for mods
        </>
      }
    >
      <ViewerBar
        guildId={PREVIEW_GUILD_ID}
        channel="thesleepyfroggo"
        page="deck"
        viewer={state === 'signedout' ? null : { name: 'FrogFan', login: 'frogfan' }}
        balance={0}
        currency="Ribbits"
        notice={null}
      />
      <DeckBody
        guildId={PREVIEW_GUILD_ID}
        channel="thesleepyfroggo"
        access={access}
        buttons={buttons}
        columns={config.deck.columns}
        live={live}
        demo
      />
    </PublicChannelShell>
  );
}
