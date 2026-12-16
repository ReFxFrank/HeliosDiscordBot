import type { Metadata, Viewport } from 'next';
import { notFound } from 'next/navigation';
import { Mic, Radio } from 'lucide-react';
import { balanceOf, openTwitchStream, prisma, ttsWebUsage, viewerTtsRequests } from '@refx/database';
import { BRAND, rewardPerks, ttsPrice, viewerSiteOpen } from '@refx/shared';
import { PublicChannelShell } from '../../../../components/twitch/public-channel-shell';
import { publicTheme, publicThemeViewport } from '../../../../components/twitch/public-theme';
import { publicPageAllowed } from '../../../../lib/public-rate-limit';
import { NO_ROLES, viewerRewardRoles } from '../../../../lib/viewer-roles';
import { loginIgnored, signInNotice, viewerLoginHref } from '../../../../lib/viewer-rewards';
import { readViewer } from '../../../../lib/viewer-session';
import { viewerSiteByChannel } from '../../../../lib/viewer-site';
import { ttsHistoryStatus, ttsHistoryVoice, ttsSendState, ttsVoiceOptions } from '../../../../lib/viewer-tts';
import { SlowDown } from '../../../leaderboard/slow-down';
import { ViewerBar } from '../viewer-bar';
import { TtsForm } from './tts-form';
import { TtsHistory } from './tts-history';
import { TtsRefresh } from './tts-refresh';
import '../../../leaderboard/[guildId]/twitch/leaderboard.css';
import '../rewards.css';

export const dynamic = 'force-dynamic';

/** The mobile browser bar in the page's colour (cream on the froggo theme). */
export async function generateViewport({
  params,
}: {
  params: Promise<{ channel: string }>;
}): Promise<Viewport> {
  return publicThemeViewport((await params).channel);
}

/** How many of the viewer's own website TTS messages are listed. */
const HISTORY_SIZE = 20;

export async function generateMetadata({
  params,
}: {
  params: Promise<{ channel: string }>;
}): Promise<Metadata> {
  if (!(await publicPageAllowed('rewards'))) return { title: 'Text to speech', robots: { index: false } };
  const site = await viewerSiteByChannel((await params).channel, 'tts');
  if (!site) return { title: 'Text to speech', robots: { index: false } };
  return {
    title: `${site.channel} text to speech`,
    description: `Send a message to be read aloud on twitch.tv/${site.channel} with your ${site.config.points.name}. Powered by ${BRAND.name}.`,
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
export default async function ViewerTtsPage({
  params,
  searchParams,
}: {
  params: Promise<{ channel: string }>;
  searchParams: Promise<{ signin?: string | string[] }>;
}) {
  if (!(await publicPageAllowed('rewards'))) return <SlowDown />;
  const site = await viewerSiteByChannel((await params).channel, 'tts');
  if (!site) notFound();
  const { guild, config, channel } = site;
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
  const history = rows.map((row) => ({
    ...row,
    voiceLabel: ttsHistoryVoice(row),
  }));
  const signin = (await searchParams).signin;
  const perks = rewardPerks(config.rewards.pricing);

  return (
    <PublicChannelShell
      page="tts"
      guild={guild}
      channel={channel}
      config={config}
      eyebrow={
        <>
          <Mic aria-hidden className="h-3.5 w-3.5" />
          Text to speech
        </>
      }
    >
      <TtsRefresh active={history.some((row) => !ttsHistoryStatus(row).final)} />
      <ViewerBar
        guildId={guildId}
        channel={channel}
        page="tts"
        viewer={viewer ? { name: viewer.name, login: viewer.login } : null}
        balance={balance}
        currency={currency}
        notice={signInNotice(Array.isArray(signin) ? signin[0] : signin)}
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
        signInHref={viewerLoginHref(guildId, 'tts')}
        serverNow={now}
        shortVoiceNote={publicTheme(channel) === 'froggo'}
      />

      {viewer && <TtsHistory rows={history} currency={currency} now={now} />}
    </PublicChannelShell>
  );
}
