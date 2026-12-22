import type { Metadata, Viewport } from 'next';
import { cache } from 'react';
import { notFound, permanentRedirect } from 'next/navigation';
import { ShieldCheck } from 'lucide-react';
import { viewerSiteOpen, viewerTtsOpen } from '@refx/shared';
import { QueueView } from '../../../../../components/pond/mod-queue/queue-view';
import { PublicShell } from '../../../../../components/pond/public-shell';
import { pondSite } from '../../../../../components/pond/site';
import { PublicChannelShell } from '../../../../../components/twitch/public-channel-shell';
import { publicTheme, publicThemeViewport } from '../../../../../components/twitch/public-theme';
import { homepageChannel } from '../../../../../lib/homepage-env';
import { publicPageAllowed } from '../../../../../lib/public-rate-limit';
import {
  resolveChannelRoute,
  routeChannel,
  shortPathWithQuery,
  type ChannelRoute,
  type SearchParams,
} from '../../../../../lib/public-pages';
import { TTS_QUEUE_RECHECK_MS, isTtsQueueStaff } from '../../../../../lib/tts-queue';
import { signInNotice, viewerLoginHref } from '../../../../../lib/viewer-rewards';
import { readViewer } from '../../../../../lib/viewer-session';
import { viewerSiteByChannel, viewerSitePath } from '../../../../../lib/viewer-site';
import { loadTtsQueue, loadTtsQueueAccess } from '../../../../../lib/viewer-tts-queue';
import { SlowDown } from '../../../../leaderboard/slow-down';
import { ViewerBar } from '../../viewer-bar';
import { TtsQueueBody } from './tts-queue-body';
import { TtsQueueRefresher } from './tts-queue-refresher';

/**
 * The mods' TTS queue, for both its addresses: the long
 * /c/<channel>/tts/queue (page.tsx) and the homepage channel's short
 * /tts/queue (app/tts/queue/page.tsx). See lib/public-pages.ts.
 *
 * Signed in with Twitch, the channel's broadcaster or a mod sees every TTS
 * message waiting for approval and approves or rejects it (the bot refunds
 * what can be refunded). Anyone else sees why they can't, and no messages.
 * Never indexed, never cached, and not a tab: the streamer shares the link
 * with their mods from the dashboard. A plain 404 unless TTS is on with a
 * channel and the viewer site switched on (ttsQueueOpen), the same as for a
 * channel without Hopps.
 */

/** One site lookup per request for the metadata and page. */
const loadSite = cache((channel: string) => viewerSiteByChannel(channel, 'ttsqueue'));

/** The mobile browser bar in the page's colour (cream on the froggo theme). */
export function ttsQueueViewport(route: ChannelRoute): Viewport {
  return publicThemeViewport(routeChannel(route));
}

const ROBOTS: Metadata['robots'] = { index: false, follow: false };

export async function ttsQueueMetadata(route: ChannelRoute): Promise<Metadata> {
  if (!(await publicPageAllowed('rewards'))) return { title: 'TTS queue', robots: ROBOTS };
  const site = (await resolveChannelRoute(route, loadSite))?.data;
  return { title: site ? `${site.channel} TTS queue` : 'TTS queue', robots: ROBOTS };
}

export async function TtsQueuePage({ route, searchParams }: { route: ChannelRoute; searchParams: SearchParams }) {
  if (!(await publicPageAllowed('rewards'))) {
    // A mod polling the queue who hit the limit once comes back by itself.
    return (
      <>
        <SlowDown />
        <TtsQueueRefresher intervalMs={TTS_QUEUE_RECHECK_MS} />
      </>
    );
  }
  const resolved = await resolveChannelRoute(route, loadSite);
  if (!resolved) notFound();
  if (resolved.action === 'redirect') permanentRedirect(shortPathWithQuery('ttsqueue', searchParams));
  const { guild, config, channel } = resolved.data;
  const guildId = guild.id;

  const viewer = await readViewer(guildId);
  // A kept mod answer (a minute at most) is fine for looking; every approve
  // or reject asks Twitch again.
  const access = await loadTtsQueueAccess(guildId, channel, viewer);
  const now = Date.now();
  const queue = isTtsQueueStaff(access) ? await loadTtsQueue(guildId, config.tts.maxAgeMinutes, now) : null;
  const signin = searchParams.signin;
  const notice = signInNotice(Array.isArray(signin) ? signin[0] : signin);
  const home = homepageChannel();

  if (publicTheme(channel) === 'froggo') {
    const site = await pondSite({ page: 'ttsqueue', guild, channel, config, home });
    return (
      <PublicShell site={site} className="pg-mod-queue">
        <QueueView
          guildId={guildId}
          channel={channel}
          access={access}
          viewer={viewer ? { name: viewer.name } : null}
          notice={notice}
          loginHref={viewerLoginHref(guildId, 'ttsqueue')}
          links={{
            // The hub opens whenever this page does (same channel and site switch).
            mods: viewerSitePath(channel, 'mods', home),
            rewards: viewerSiteOpen(config) ? viewerSitePath(channel, 'rewards', home) : null,
            tts: viewerTtsOpen(config) ? viewerSitePath(channel, 'tts', home) : null,
          }}
          currency={config.points.name}
          approval={config.tts.requireApproval}
          pending={queue?.pending ?? []}
          upNext={queue?.upNext ?? []}
          maxAgeMinutes={config.tts.maxAgeMinutes}
        />
      </PublicShell>
    );
  }

  return (
    <PublicChannelShell
      page="ttsqueue"
      guild={guild}
      channel={channel}
      config={config}
      home={home}
      eyebrow={
        <>
          <ShieldCheck aria-hidden className="h-3.5 w-3.5" />
          TTS queue for mods
        </>
      }
    >
      <ViewerBar
        guildId={guildId}
        channel={channel}
        page="ttsqueue"
        viewer={viewer ? { name: viewer.name, login: viewer.login } : null}
        balance={0}
        currency={config.points.name}
        notice={notice}
        rewardsOpen={viewerSiteOpen(config)}
        ttsOpen={viewerTtsOpen(config)}
      />
      <TtsQueueBody
        guildId={guildId}
        channel={channel}
        access={access}
        approval={config.tts.requireApproval}
        pending={queue?.pending ?? []}
        upNext={queue?.upNext ?? []}
        maxAgeMinutes={config.tts.maxAgeMinutes}
      />
    </PublicChannelShell>
  );
}
