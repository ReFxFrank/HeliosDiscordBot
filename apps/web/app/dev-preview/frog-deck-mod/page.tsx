import type { Metadata, Viewport } from 'next';
import { notFound } from 'next/navigation';
import { LayoutGrid } from 'lucide-react';
import { homepageChannel } from '../../../lib/homepage-env';
import { deckLive } from '../../../lib/frog-deck';
import type { TtsQueueAccess } from '../../../lib/tts-queue';
import { signInNotice } from '../../../lib/viewer-rewards';
import { ModDeckPage } from '../../../components/pond/mod-deck/mod-deck-page';
import { PublicShell } from '../../../components/pond/public-shell';
import { pondSite } from '../../../components/pond/site';
import { PublicChannelShell } from '../../../components/twitch/public-channel-shell';
import { DeckBody } from '../../c/[channel]/deck/deck-body';
import { ViewerBar } from '../../c/[channel]/viewer-bar';
import { PREVIEW_GUILD_ID, manyButtons, previewConfig, previewStatus } from '../frog-deck/fixtures';
import '../../leaderboard/[guildId]/twitch/leaderboard.css';
import '../../c/[channel]/rewards.css';

/**
 * DEV ONLY: the mods' Frog Deck (/deck, /c/<channel>/deck) with made-up
 * buttons and overlay state, so its look can be checked without a database,
 * Redis or Twitch. The same gate as /dev-preview. Presses answer locally.
 * Options: ?state=signedout, ?state=denied (signed in, not a mod),
 * ?state=unchecked (Twitch didn't answer), ?state=reconnect|missing (mods
 * can't be checked), ?state=empty (no buttons for mods), ?state=one,
 * ?state=many (32 buttons, long names), ?state=disconnected (the overlay
 * can't reach OBS), ?state=closed (the overlay isn't open), ?app=streamlabs
 * (the overlay talks to Streamlabs Desktop instead), ?cols=3 to 6,
 * ?press=warn|fail (how presses are answered), ?signin=expired|cancelled|failed,
 * ?channel=other (a channel without the froggo theme).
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
  const forMods = config.deck.buttons.filter((button) => button.mods);
  const buttons =
    access.kind !== 'staff'
      ? []
      : state === 'one'
        ? forMods.slice(0, 1)
        : state === 'many'
          ? manyButtons(forMods)
          : forMods;
  const columns = Number(query.cols) || config.deck.columns;
  const live = deckLive(
    state === 'closed'
      ? null
      : previewStatus(
          state === 'disconnected' ? 'unreachable' : 'connected',
          query.app === 'streamlabs' ? 'streamlabs' : 'obs',
        ),
    buttons,
    [],
  );
  const guild = { id: PREVIEW_GUILD_ID, name: 'Ribbit Retreat', icon: null };
  const viewer = state === 'signedout' ? null : { name: 'FrogFan', login: 'frogfan' };
  const notice = signInNotice(query.signin);

  if (query.channel !== 'other') {
    const channel = 'thesleepyfroggo';
    const site = await pondSite({ page: 'deck', guild, channel, config, home: homepageChannel() });
    return (
      <PublicShell site={site} className="pg-mod-deck">
        <ModDeckPage
          guildId={PREVIEW_GUILD_ID}
          channel={channel}
          access={access}
          viewer={viewer}
          notice={notice}
          rewardsOpen
          buttons={buttons}
          columns={columns}
          live={live}
          demo={query.press === 'warn' || query.press === 'fail' ? query.press : true}
        />
      </PublicShell>
    );
  }

  return (
    <PublicChannelShell
      page="deck"
      guild={guild}
      channel="otherstreamer"
      config={config}
      home={null}
      eyebrow={
        <>
          <LayoutGrid aria-hidden className="h-3.5 w-3.5" />
          Frog Deck for mods
        </>
      }
    >
      <ViewerBar
        guildId={PREVIEW_GUILD_ID}
        channel="otherstreamer"
        page="deck"
        viewer={viewer}
        balance={0}
        currency="Ribbits"
        notice={notice}
      />
      <DeckBody
        guildId={PREVIEW_GUILD_ID}
        channel="otherstreamer"
        access={access}
        buttons={buttons}
        columns={columns}
        live={live}
        demo
      />
    </PublicChannelShell>
  );
}
