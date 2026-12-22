import type { Metadata, Viewport } from 'next';
import { cache } from 'react';
import { notFound, permanentRedirect } from 'next/navigation';
import Link from 'next/link';
import { Mic, Radio, ShieldCheck } from 'lucide-react';
import { balanceOf, openTwitchStream, prisma, ttsWebUsage, viewerTtsRequests } from '@refx/database';
import { BRAND, publicPagePath, rewardPerks, ttsPrice, viewerSiteOpen } from '@refx/shared';
import { pondSite } from '../../../../components/pond/site';
import { SpeakPage } from '../../../../components/pond/speak/speak-page';
import { PublicChannelShell } from '../../../../components/twitch/public-channel-shell';
import { publicTheme, publicThemeViewport } from '../../../../components/twitch/public-theme';
import { homepageChannel } from '../../../../lib/homepage-env';
import { publicPageAllowed } from '../../../../lib/public-rate-limit';
import {
  publicCanonical,
  resolveChannelRoute,
  routeChannel,
  shortPathWithQuery,
  type ChannelRoute,
  type SearchParams,
} from '../../../../lib/public-pages';
import { NO_ROLES, viewerRewardRoles } from '../../../../lib/viewer-roles';
import { loginIgnored, signInNotice, viewerLoginHref } from '../../../../lib/viewer-rewards';
import { readViewer } from '../../../../lib/viewer-session';
import { viewerSiteByChannel, viewerSitePath } from '../../../../lib/viewer-site';
import { ttsHistoryStatus, ttsHistoryVoice, ttsSendState, ttsVoiceOptions } from '../../../../lib/viewer-tts';
import { sendTtsAction } from '../../../../lib/viewer-tts-actions';
import { SlowDown } from '../../../leaderboard/slow-down';
import { ViewerBar } from '../viewer-bar';
import { TtsForm } from './tts-form';
import { TtsHistory } from './tts-history';
import { TtsRefresh } from './tts-refresh';

/**
 * The viewer site's TTS page, for both its addresses: the long
 * /c/<channel>/tts (page.tsx) and the homepage channel's short /tts
 * (app/tts/page.tsx). See lib/public-pages.ts.
 */

/** One site lookup per request for the metadata and page. */
const loadSite = cache((channel: string) => viewerSiteByChannel(channel, 'tts'));

/** The mobile browser bar in the page's colour (cream on the froggo theme). */
export function ttsViewport(route: ChannelRoute): Viewport {
  return publicThemeViewport(routeChannel(route));
}

/** How many of the viewer's own website TTS messages are listed. */
const HISTORY_SIZE = 20;

export async function ttsMetadata(route: ChannelRoute): Promise<Metadata> {
  if (!(await publicPageAllowed('rewards'))) return { title: 'Text to speech', robots: { index: false } };
  const site = (await resolveChannelRoute(route, loadSite))?.data;
  if (!site) return { title: 'Text to speech', robots: { index: false } };
  return {
    title: `${site.channel} text to speech`,
    description: `Send a message to be read aloud on twitch.tv/${site.channel} with your ${site.config.points.name}. Powered by ${BRAND.name}.`,
    ...publicCanonical(publicPagePath('tts', site.guild.id, site.channel, homepageChannel())),
  };
}

/**
 * The viewer site's TTS page: signed in with Twitch, a viewer types a
 * message, picks one of the voices the streamer allows and pays what !tts
 * costs them (role pricing). It goes through the same checks and queue as
 * !tts, and they see how each of their messages is doing. A plain 404 unless
 * TTS, its website option and the viewer site are on (viewerTtsOpen), the
 * same as for a channel without Hopps.
 */
export async function TtsPage({ route, searchParams }: { route: ChannelRoute; searchParams: SearchParams }) {
  if (!(await publicPageAllowed('rewards'))) return <SlowDown />;
  const resolved = await resolveChannelRoute(route, loadSite);
  if (!resolved) notFound();
  if (resolved.action === 'redirect') permanentRedirect(shortPathWithQuery('tts', searchParams));
  const { guild, config, channel } = resolved.data;
  const guildId = guild.id;
  const currency = config.points.name;
  const { tts } = config;

  const viewer = await readViewer(guildId);
  const stream = await openTwitchStream(guildId);
  const [balance, roles, usage, rows] = await Promise.all([
    viewer ? balanceOf(guildId, viewer.sub) : Promise.resolve(0),
    viewer ? viewerRewardRoles(guildId, channel, viewer.sub) : Promise.resolve(NO_ROLES),
    viewer ? ttsWebUsage(prisma, guildId, viewer.sub) : Promise.resolve(null),
    viewer ? viewerTtsRequests(guildId, viewer.sub, HISTORY_SIZE) : Promise.resolve([]),
  ]);
  const now = Date.now();
  const login = viewer?.login.toLowerCase() ?? '';
  const ignored = Boolean(viewer && (loginIgnored(config.points.ignored, login) || tts.blockedUsers.includes(login)));
  const price = ttsPrice(config, roles);
  const state = ttsSendState({
    viewer: viewer ? { balance, ignored, staff: roles.broadcaster || roles.moderator } : null,
    price,
    liveOnly: tts.liveOnly,
    live: stream.live,
    usage,
    maxQueue: tts.maxQueue,
    userCooldown: tts.userCooldown,
    now,
  });
  const signin = searchParams.signin;
  const notice = signInNotice(Array.isArray(signin) ? signin[0] : signin);
  const signInHref = viewerLoginHref(guildId, 'tts');
  // Only for the people who can use it (kept roles: it's just a link).
  const queueHref =
    tts.requireApproval && (roles.broadcaster || roles.moderator)
      ? viewerSitePath(channel, 'ttsqueue')
      : null;
  const refresh = <TtsRefresh active={rows.some((row) => !ttsHistoryStatus(row).final)} />;

  if (publicTheme(channel) === 'froggo') {
    return (
      <>
        {refresh}
        <SpeakPage
          site={await pondSite({ page: 'tts', guild, channel, config, home: homepageChannel() })}
          guildId={guildId}
          config={config}
          viewer={viewer ? { name: viewer.name, balance } : null}
          notice={notice}
          ignored={ignored}
          state={state}
          price={price}
          live={stream.live}
          messages={rows}
          now={now}
          signInHref={signInHref}
          rewardsHref={viewerSiteOpen(config) ? viewerSitePath(channel) : null}
          queueHref={queueHref}
          send={sendTtsAction}
        />
      </>
    );
  }

  const history = rows.map((row) => ({
    ...row,
    voiceLabel: ttsHistoryVoice(row),
  }));
  const perks = rewardPerks(config.rewards.pricing);

  return (
    <PublicChannelShell
      page="tts"
      guild={guild}
      channel={channel}
      config={config}
      home={homepageChannel()}
      eyebrow={
        <>
          <Mic aria-hidden className="h-3.5 w-3.5" />
          Text to speech
        </>
      }
    >
      {refresh}
      <ViewerBar
        guildId={guildId}
        channel={channel}
        page="tts"
        viewer={viewer ? { name: viewer.name, login: viewer.login } : null}
        balance={balance}
        currency={currency}
        notice={notice}
        ignored={ignored}
        rewardsOpen={viewerSiteOpen(config)}
        ttsOpen
      />

      <div className="trw-toolbar">
        <span className="trw-live" data-live={stream.live || undefined}>
          <Radio aria-hidden className="trw-icon" />
          {stream.live ? 'Live now' : 'Offline'}
        </span>
        <span className="trw-perks">
          {[
            perks,
            tts.liveOnly ? 'Only while live' : null,
            tts.requireApproval ? 'A mod approves each message' : null,
            'Announced in chat',
          ]
            .filter(Boolean)
            .join(' · ')}
        </span>
        {queueHref && (
          <Link href={queueHref} prefetch={false} className="trw-link-button">
            <ShieldCheck aria-hidden className="trw-icon" />
            Approve messages
          </Link>
        )}
      </div>

      <TtsForm
        guildId={guildId}
        state={state}
        voices={ttsVoiceOptions(tts)}
        price={price}
        basePrice={tts.command.cost}
        currency={currency}
        balance={viewer ? balance : null}
        maxChars={tts.maxChars}
        announceName={tts.announceName}
        signInHref={signInHref}
        serverNow={now}
      />

      {viewer && <TtsHistory rows={history} currency={currency} now={now} />}
    </PublicChannelShell>
  );
}
