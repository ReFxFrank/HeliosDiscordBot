import type { Metadata, Viewport } from 'next';
import { notFound } from 'next/navigation';
import { publicPagePath, twitchChatConfigSchema } from '@refx/shared';
import { ModsHub } from '../../../components/pond/mods/mods-hub';
import { PublicShell } from '../../../components/pond/public-shell';
import { pondSite } from '../../../components/pond/site';
import { modsHubDashboardHref, modsHubTools, modsHubView } from '../../../lib/mods-hub';
import type { TtsQueueAccess } from '../../../lib/tts-queue';
import { signInNotice, viewerLoginHref } from '../../../lib/viewer-rewards';

/**
 * DEV ONLY: the mods' hub (/mods, /c/<channel>/mods) in made-up states, so
 * its look can be checked without a database, Redis or Twitch. The same gate
 * as /dev-preview. Drawn as on the homepage channel's own site, whatever
 * HOMEPAGE_CHANNEL says.
 *
 * Options: ?state=mod (the default: a mod, both tools on, 3 TTS waiting),
 * ?state=streamer (the broadcaster), ?state=signedout, ?state=denied (signed
 * in, not a mod), ?state=none (a mod, but no mod tool switched on),
 * ?state=unchecked (Twitch didn't answer), ?state=reconnect|missing (mods
 * can't be checked), ?tools=deck|tts (only that tool), ?waiting=0 (any
 * number; "unknown" when the count didn't answer), ?name=long,
 * ?notice=expired|failed (a sign-in that didn't work), ?live=1.
 */
export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Mods’ hub preview', robots: { index: false } };
export const viewport: Viewport = { themeColor: '#fbf3e4' };

const GUILD_ID = '100000000000000001';
const CHANNEL = 'thesleepyfroggo';

const config = (deck: boolean, tts: boolean) =>
  twitchChatConfigSchema.parse({
    channel: CHANNEL,
    points: { enabled: true, name: 'Ribbits', publicLeaderboard: true },
    rewards: {
      viewerSite: true,
      rewards: [{ id: 'hug', title: 'Hug', command: 'hug', cost: 250, allowWeb: true }],
    },
    tts: { enabled: tts, web: { enabled: tts } },
    deck: { modsEnabled: deck },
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
  const tools = one('tools');
  const settings = config(
    state !== 'none' && tools !== 'tts',
    state !== 'none' && tools !== 'deck',
  );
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
        : one('name') === 'long'
          ? { name: 'Sir_Ribbits_A_LotOfLily', login: 'sir_ribbits_a_lotoflily' }
          : { name: 'LilyPadLarry', login: 'lilypadlarry' };
  const path = (page: 'deck' | 'ttsqueue') => publicPagePath(page, GUILD_ID, CHANNEL, CHANNEL);
  const count = one('waiting');
  const counted = view.kind === 'tools' && view.tools.includes('ttsqueue') && count !== 'unknown';
  const site = await pondSite({
    page: 'mods',
    guild: { id: GUILD_ID, name: 'Ribbit Retreat' },
    channel: CHANNEL,
    config: settings,
    home: CHANNEL,
  });

  return (
    <PublicShell
      className="pg-mods"
      site={{
        ...site,
        homeHref: '/',
        minecraft: true,
        mods: { href: '/mods', current: true },
        live: one('live') === '1',
        about: 'Cozy Canadian frog VTuber',
        credits: ['Frog VTuber by MarinkiArt', 'Emotes by AnimationsByK & SupuDigital'],
        community: 'Tadpoles',
        dashboardHref: '/dashboard',
      }}
    >
      <ModsHub
        channel={CHANNEL}
        view={view}
        viewer={viewer}
        notice={signInNotice(one('notice'))}
        loginHref={viewerLoginHref(GUILD_ID, 'mods')}
        toolHrefs={{ deck: path('deck'), ttsqueue: path('ttsqueue') }}
        waiting={counted ? (count === '' ? 3 : Number(count)) : null}
        dashboardHref={modsHubDashboardHref(GUILD_ID)}
        demo
      />
    </PublicShell>
  );
}
