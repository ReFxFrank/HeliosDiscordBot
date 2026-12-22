import type { Metadata, Viewport } from 'next';
import { cache } from 'react';
import { notFound, permanentRedirect } from 'next/navigation';
import { ShieldCheck } from 'lucide-react';
import { ModsHub } from '../../../../components/pond/mods/mods-hub';
import { PublicShell } from '../../../../components/pond/public-shell';
import { pondSite } from '../../../../components/pond/site';
import { PublicChannelShell } from '../../../../components/twitch/public-channel-shell';
import { publicTheme, publicThemeViewport } from '../../../../components/twitch/public-theme';
import { homepageChannel } from '../../../../lib/homepage-env';
import { dashboardHref } from '../../../../lib/dashboard-paths';
import { modsHubTools, modsHubView, modsHubWaitingCount } from '../../../../lib/mods-hub';
import { publicPageAllowed } from '../../../../lib/public-rate-limit';
import {
  resolveChannelRoute,
  routeChannel,
  shortPathWithQuery,
  type ChannelRoute,
  type SearchParams,
} from '../../../../lib/public-pages';
import { TTS_QUEUE_RECHECK_MS } from '../../../../lib/tts-queue';
import { signInNotice, viewerLoginHref } from '../../../../lib/viewer-rewards';
import { readViewer } from '../../../../lib/viewer-session';
import { viewerSiteByChannel, viewerSitePath } from '../../../../lib/viewer-site';
import { countPendingTts, loadTtsQueueAccess } from '../../../../lib/viewer-tts-queue';
import { SlowDown } from '../../../leaderboard/slow-down';
import { TtsQueueRefresher } from '../tts/queue/tts-queue-refresher';
import { ModsHubBody } from './mods-hub-body';

/**
 * The mods' hub, for both its addresses: the long /c/<channel>/mods
 * (page.tsx) and the homepage channel's short /mods (app/mods/page.tsx),
 * where the top bar's Mods button goes. See lib/mods-hub.ts.
 *
 * Signed in with Twitch, the channel's broadcaster or a mod gets a card for
 * each mod tool that's switched on (a kept mod answer is fine here: these
 * are only links, and each tool checks again itself). Everyone also gets
 * the streamer's dashboard link. Never indexed, never cached, not a tab and
 * not in the sitemap. A plain 404 unless the channel is set and the viewer
 * site switched on (modsHubOpen), the same as for a channel without Hopps.
 */

/** One site lookup per request for the metadata and page. */
const loadSite = cache((channel: string) => viewerSiteByChannel(channel, 'mods'));

export function modsHubViewport(route: ChannelRoute): Viewport {
  return publicThemeViewport(routeChannel(route));
}

const ROBOTS: Metadata['robots'] = { index: false, follow: false };

export async function modsHubMetadata(route: ChannelRoute): Promise<Metadata> {
  if (!(await publicPageAllowed('rewards'))) return { title: 'Mods', robots: ROBOTS };
  const site = (await resolveChannelRoute(route, loadSite))?.data;
  return { title: site ? `${site.channel} mods` : 'Mods', robots: ROBOTS };
}

export async function ModsHubPage({ route, searchParams }: { route: ChannelRoute; searchParams: SearchParams }) {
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
  if (resolved.action === 'redirect') permanentRedirect(shortPathWithQuery('mods', searchParams));
  const { guild, config, channel } = resolved.data;
  const guildId = guild.id;

  const viewer = await readViewer(guildId);
  const access = await loadTtsQueueAccess(guildId, channel, viewer);
  const view = modsHubView(access, modsHubTools(config), channel);
  // Only counted for those who can open the queue, so it says nothing to anyone else.
  const waiting = await modsHubWaitingCount(view, () => countPendingTts(guildId));
  const home = homepageChannel();
  const signin = searchParams.signin;
  // What the page shows, whichever look the channel has.
  const body = {
    channel,
    view,
    viewer: viewer ? { name: viewer.name, login: viewer.login } : null,
    notice: signInNotice(Array.isArray(signin) ? signin[0] : signin),
    loginHref: viewerLoginHref(guildId, 'mods'),
    toolHrefs: {
      deck: viewerSitePath(channel, 'deck', home),
      ttsqueue: viewerSitePath(channel, 'ttsqueue', home),
    },
    waiting,
    dashboardHref: dashboardHref(guildId, '/twitch'),
  };

  if (publicTheme(channel) === 'froggo') {
    const site = await pondSite({ page: 'mods', guild, channel, config, home });
    return (
      <PublicShell site={site} className="pg-mods">
        <ModsHub {...body} />
      </PublicShell>
    );
  }

  return (
    <PublicChannelShell
      page="mods"
      guild={guild}
      channel={channel}
      config={config}
      home={home}
      eyebrow={
        <>
          <ShieldCheck aria-hidden className="h-3.5 w-3.5" />
          For mods and the streamer
        </>
      }
    >
      <ModsHubBody {...body} />
    </PublicChannelShell>
  );
}
