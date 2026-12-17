import type { Metadata, Viewport } from 'next';
import { notFound } from 'next/navigation';
import { ShieldCheck } from 'lucide-react';
import { publicPagePath, twitchChatConfigSchema } from '@refx/shared';
import { channelTabs } from '../../../components/twitch/channel-tabs';
import { PondShell } from '../../../components/twitch/pond-shell';
import { modsHubDashboardHref, modsHubTools, modsHubView } from '../../../lib/mods-hub';
import type { TtsQueueAccess } from '../../../lib/tts-queue';
import { signInNotice, viewerLoginHref } from '../../../lib/viewer-rewards';
import { ModsHubBody } from '../../c/[channel]/mods/mods-hub-body';
import '../../leaderboard/[guildId]/twitch/leaderboard.css';
import '../../c/[channel]/rewards.css';

/**
 * DEV ONLY: the mods' hub (/mods, /c/<channel>/mods) in made-up states, so
 * its look can be checked without a database, Redis or Twitch. The same gate
 * as /dev-preview. Drawn as on the homepage channel's own site (the cream
 * frame with the top bar's Mods button, short links), whatever
 * HOMEPAGE_CHANNEL says. The homepage's own top bar is /dev-preview/home.
 *
 * Options: ?state=mod (the default: a mod, both tools on, 3 TTS waiting),
 * ?state=streamer (the broadcaster), ?state=signedout, ?state=denied (signed
 * in, not a mod), ?state=none (a mod, but no mod tool switched on),
 * ?state=unchecked (Twitch didn't answer), ?state=reconnect|missing (mods
 * can't be checked), ?waiting=0 (nothing waiting), ?notice=expired|failed
 * (a sign-in that didn't work).
 */
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Mods’ hub preview', robots: { index: false } };
export const viewport: Viewport = { themeColor: '#fbf3e4' };

const GUILD_ID = '100000000000000001';
const CHANNEL = 'thesleepyfroggo';

const config = (tools: boolean) =>
  twitchChatConfigSchema.parse({
    channel: CHANNEL,
    points: { enabled: true, name: 'Ribbits', publicLeaderboard: true },
    rewards: {
      viewerSite: true,
      rewards: [{ id: 'hug', title: 'Hug', command: 'hug', cost: 250, allowWeb: true }],
    },
    tts: { enabled: tools, web: { enabled: tools } },
    deck: { modsEnabled: tools },
    defaults: { emotes: { enabled: true } },
  });

export default async function ModsHubPreview({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  if (process.env.DASHBOARD_PREVIEW !== '1' || process.env.NODE_ENV === 'production') notFound();
  const query = await searchParams;
  const one = (key: string) => (typeof query[key] === 'string' ? (query[key] as string) : '');
  const state = one('state');
  const settings = config(state !== 'none');
  const access: TtsQueueAccess =
    state === 'signedout'
      ? { kind: 'signin' }
      : state === 'denied'
        ? { kind: 'denied' }
        : state === 'unchecked'
          ? { kind: 'unchecked' }
          : state === 'reconnect' || state === 'missing'
            ? { kind: 'no-mod-check', check: state }
            : { kind: 'staff', role: state === 'streamer' ? 'broadcaster' : 'moderator' };
  const view = modsHubView(access, modsHubTools(settings), CHANNEL);
  const viewer =
    state === 'signedout'
      ? null
      : state === 'streamer'
        ? { name: 'thesleepyfroggo', login: 'thesleepyfroggo' }
        : { name: 'LilyPadLarry', login: 'lilypadlarry' };
  const path = (page: 'deck' | 'ttsqueue' | 'mods') => publicPagePath(page, GUILD_ID, CHANNEL, CHANNEL);

  return (
    <PondShell
      channel={CHANNEL}
      community="Ribbit Retreat"
      homeHref="/dev-preview/home"
      tabs={channelTabs('mods', GUILD_ID, CHANNEL, settings, true, CHANNEL)}
      mods={{ href: path('mods'), current: true }}
      hero={{
        eyebrow: (
          <>
            <ShieldCheck aria-hidden className="h-3.5 w-3.5" />
            For mods and the streamer
          </>
        ),
        title: 'Ribbit Retreat',
        iconUrl: null,
      }}
    >
      <ModsHubBody
        channel={CHANNEL}
        view={view}
        viewer={viewer}
        notice={signInNotice(one('notice'))}
        loginHref={viewerLoginHref(GUILD_ID, 'mods')}
        toolHrefs={{ deck: path('deck'), ttsqueue: path('ttsqueue') }}
        waiting={one('waiting') === '0' ? 0 : 3}
        dashboardHref={modsHubDashboardHref(GUILD_ID)}
        demo
      />
    </PondShell>
  );
}
