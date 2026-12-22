import type { Metadata, Viewport } from 'next';
import { cache } from 'react';
import { notFound, permanentRedirect } from 'next/navigation';
import { LayoutGrid } from 'lucide-react';
import { viewerSiteOpen, viewerTtsOpen } from '@refx/shared';
import { PublicChannelShell } from '../../../../components/twitch/public-channel-shell';
import { publicTheme, publicThemeViewport } from '../../../../components/twitch/public-theme';
import { ModDeckPage } from '../../../../components/pond/mod-deck/mod-deck-page';
import { PublicShell } from '../../../../components/pond/public-shell';
import { pondSite } from '../../../../components/pond/site';
import { DECK_LIVE_NONE, deckLive } from '../../../../lib/frog-deck';
import { prismaDeckDeps } from '../../../../lib/frog-deck-press';
import { homepageChannel } from '../../../../lib/homepage-env';
import { publicPageAllowed } from '../../../../lib/public-rate-limit';
import {
  resolveChannelRoute,
  routeChannel,
  shortPathWithQuery,
  type ChannelRoute,
  type SearchParams,
} from '../../../../lib/public-pages';
import {
  TTS_QUEUE_RECHECK_MS,
  isTtsQueueStaff,
  ttsQueueRecheckMs,
} from '../../../../lib/tts-queue';
import { signInNotice } from '../../../../lib/viewer-rewards';
import { readViewer } from '../../../../lib/viewer-session';
import { viewerSiteByChannel } from '../../../../lib/viewer-site';
import { loadTtsQueueAccess } from '../../../../lib/viewer-tts-queue';
import { SlowDown } from '../../../leaderboard/slow-down';
import { TtsQueueRefresher } from '../tts/queue/tts-queue-refresher';
import { ViewerBar } from '../viewer-bar';
import { DeckBody } from './deck-body';

/**
 * The mods' Frog Deck, for both its addresses: the long /c/<channel>/deck
 * (page.tsx) and the homepage channel's short /deck (app/deck/page.tsx).
 * See lib/public-pages.ts.
 *
 * Signed in with Twitch, the channel's broadcaster or a mod sees the deck's
 * buttons marked for mods and presses them (each press asks Twitch again and
 * is logged). Anyone else sees why they can't, and no buttons. Never
 * indexed, never cached, and not a tab: the streamer shares the link with
 * their mods from the dashboard. A plain 404 unless the channel is set, the
 * viewer site is on and the deck lets mods in (deckModsOpen).
 */

/** One site lookup per request for the metadata and page. */
const loadSite = cache((channel: string) => viewerSiteByChannel(channel, 'deck'));

export function deckViewport(route: ChannelRoute): Viewport {
  return publicThemeViewport(routeChannel(route));
}

const ROBOTS: Metadata['robots'] = { index: false, follow: false };

export async function deckMetadata(route: ChannelRoute): Promise<Metadata> {
  if (!(await publicPageAllowed('rewards'))) return { title: 'Frog Deck', robots: ROBOTS };
  const site = (await resolveChannelRoute(route, loadSite))?.data;
  return { title: site ? `${site.channel} Frog Deck` : 'Frog Deck', robots: ROBOTS };
}

export async function DeckPage({
  route,
  searchParams,
}: {
  route: ChannelRoute;
  searchParams: SearchParams;
}) {
  if (!(await publicPageAllowed('rewards'))) {
    return (
      <>
        <SlowDown />
        <TtsQueueRefresher intervalMs={TTS_QUEUE_RECHECK_MS} />
      </>
    );
  }
  const resolved = await resolveChannelRoute(route, loadSite);
  if (!resolved) notFound();
  if (resolved.action === 'redirect') permanentRedirect(shortPathWithQuery('deck', searchParams));
  const { guild, config, channel } = resolved.data;
  const guildId = guild.id;

  const viewer = await readViewer(guildId);
  // A kept mod answer (a minute at most) is fine for looking; every press asks Twitch again.
  const access = await loadTtsQueueAccess(guildId, channel, viewer);
  const buttons = isTtsQueueStaff(access)
    ? config.deck.buttons.filter((button) => button.mods)
    : [];
  // No press answers on the first render: a mod only ever gets the answers to their own presses.
  const live = isTtsQueueStaff(access)
    ? deckLive(await prismaDeckDeps.readStatus(guildId).catch(() => null), buttons, [])
    : DECK_LIVE_NONE;
  const signin = searchParams.signin;
  const notice = signInNotice(Array.isArray(signin) ? signin[0] : signin);

  if (publicTheme(channel) === 'froggo') {
    const recheckMs = ttsQueueRecheckMs(access);
    const site = await pondSite({ page: 'deck', guild, channel, config, home: homepageChannel() });
    return (
      <PublicShell site={site} className="pg-mod-deck">
        <ModDeckPage
          guildId={guildId}
          channel={channel}
          access={access}
          viewer={viewer ? { name: viewer.name } : null}
          notice={notice}
          rewardsOpen={viewerSiteOpen(config)}
          buttons={buttons}
          columns={config.deck.columns}
          live={live}
          recheck={recheckMs !== null && <TtsQueueRefresher intervalMs={recheckMs} />}
        />
      </PublicShell>
    );
  }

  return (
    <PublicChannelShell
      page="deck"
      guild={guild}
      channel={channel}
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
        guildId={guildId}
        channel={channel}
        page="deck"
        viewer={viewer ? { name: viewer.name, login: viewer.login } : null}
        balance={0}
        currency={config.points.name}
        notice={notice}
        rewardsOpen={viewerSiteOpen(config)}
        ttsOpen={viewerTtsOpen(config)}
      />
      <DeckBody
        guildId={guildId}
        channel={channel}
        access={access}
        buttons={buttons}
        columns={config.deck.columns}
        live={live}
      />
    </PublicChannelShell>
  );
}
