import Link from 'next/link';
import { LayoutGrid, Megaphone } from 'lucide-react';
import {
  TWITCH_BOT_ACCOUNT_ID,
  guildBroadcasterAccount,
  pendingRedemptionCount,
  pendingRedemptions,
  prisma,
} from '@refx/database';
import { auth } from '../../../../auth';
import { isOwner } from '../../../../lib/auth-guards';
import { loadTwitchPage } from '../../../../lib/twitch-page';
import { twitchConfigured } from '../../../../lib/twitch-oauth';
import { TwitchOverview } from '../../../../components/twitch/overview';
import { PageHeader } from '../../../../components/ui/page-header';
import { buttonClass } from '../../../../components/ui/button';
import { dashboardHref } from '../../../../lib/dashboard-paths';
import { redemptionChecking } from '../../../../lib/twitch-rewards';
import { ttsAgo, ttsSourceLabel } from '../../../../lib/twitch-tts';

export const dynamic = 'force-dynamic';

const WAITING_SHOWN = 3;

const NOTICES: Record<string, { ok: boolean; text: string }> = {
  'bot-connected': { ok: true, text: 'Bot account connected. It joins chat within a few seconds.' },
  'broadcaster-connected': {
    ok: true,
    text: 'Broadcaster connected: sub/bits/hype alerts and !settitle / !setgame are unlocked.',
  },
  'broadcaster-wrong-account': {
    ok: false,
    text: 'That isn’t the channel the bot serves. Sign in to Twitch as the streamer and try again.',
  },
  'broadcaster-taken': {
    ok: false,
    text: 'That Twitch channel belongs to another server on this bot (the streamer connected it there, or that server named it first). Remove it from the other server, then connect again here.',
  },
  'bot-owner-only': {
    ok: false,
    text: 'Only the bot’s owner can change the Twitch account it chats as, because every server on this bot shares it.',
  },
};

function notice(code: string | undefined) {
  if (!code) return null;
  if (NOTICES[code]) return NOTICES[code];
  const reason = code.replace(/^(bot|broadcaster)-/, '');
  const text: Record<string, string> = {
    cancelled: 'The Twitch sign-in was cancelled.',
    expired: 'That Twitch sign-in took too long or was opened twice. Try again.',
    forbidden: 'You need Manage Server on this server to connect Twitch.',
    failed: 'Twitch didn’t accept the sign-in. Try again.',
    'missing-scopes': 'Some permissions weren’t granted. Connect again and approve everything.',
    'not-configured': 'This bot has no Twitch app set up on the server.',
    'owner-only': 'Only the bot’s owner can change that Twitch account.',
    taken: 'That Twitch channel belongs to another server on this bot.',
  };
  return { ok: false, text: text[reason] ?? 'Something went wrong connecting Twitch.' };
}

export default async function TwitchOverviewPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ twitch?: string }>;
}) {
  const { id } = await params;
  const { twitch } = await searchParams;
  const { config, enabled } = await loadTwitchPage(id);
  // The bot's Twitch account is shared by every server on this instance, so
  // only the owner sees its Connect / Disconnect buttons (the routes and
  // actions check this again server-side).
  const session = await auth();
  const canChangeBot = Boolean(session && isOwner(session));
  const [bot, broadcaster, stream, voice, voiceTotal, rewards, rewardTotal] = await Promise.all([
    prisma.twitchAccount.findUnique({
      where: { id: TWITCH_BOT_ACCOUNT_ID },
      select: { login: true, displayName: true },
    }),
    // Only the broadcaster account connected for THIS server, never one
    // another server connected for the same channel name.
    guildBroadcasterAccount(prisma, id, config.channel ?? null).then((row) =>
      row ? { login: row.login, displayName: row.displayName } : null,
    ),
    // The stream that is on, or else the last one.
    prisma.twitchStream.findFirst({ where: { guildId: id }, orderBy: { startedAt: 'desc' } }),
    prisma.twitchTtsMessage.findMany({
      where: { guildId: id, status: 'pending' },
      orderBy: { createdAt: 'asc' },
      take: WAITING_SHOWN,
    }),
    prisma.twitchTtsMessage.count({ where: { guildId: id, status: 'pending' } }),
    pendingRedemptions(id, WAITING_SHOWN),
    pendingRedemptionCount(id),
  ]);
  const now = new Date();
  const categories = (stream?.categories as { name: string }[] | null) ?? [];

  return (
    <div className="pg-overview flex flex-col gap-6">
      <PageHeader
        // The buttons wrap on a narrow phone instead of running off the side.
        className="[&>div]:max-w-full"
        title="Tonight"
        description="What’s on air and anything waiting for you."
        actions={
          <>
            <Link
              href={dashboardHref(id, '/twitch/controls')}
              className={buttonClass('secondary', 'md')}
            >
              <Megaphone aria-hidden className="h-4 w-4" /> Shout someone out
            </Link>
            <Link href={dashboardHref(id, '/twitch/deck')} className={buttonClass('primary', 'md')}>
              <LayoutGrid aria-hidden className="h-4 w-4" /> Open Frog Deck
            </Link>
          </>
        }
      />
      <TwitchOverview
        guildId={id}
        enabled={enabled}
        channel={config.channel}
        bot={bot}
        canChangeBot={canChangeBot}
        broadcaster={broadcaster}
        twitchReady={twitchConfigured()}
        notice={notice(twitch)}
        stream={
          stream && {
            startedAt: stream.startedAt.getTime(),
            ended: stream.endedAt !== null,
            title: stream.title,
            category: categories[categories.length - 1]?.name ?? null,
            samples: (stream.samples as [number, number][] | null) ?? [],
            avgViewers: stream.avgViewers,
            peakViewers: stream.peakViewers,
            messages: stream.messages,
            follows: stream.follows,
          }
        }
        waiting={{
          voice: voice.map((row) => ({
            id: row.id,
            who: row.userName,
            meta: `${ttsSourceLabel(row.source)}, ${ttsAgo(row.createdAt, now)}`,
            text: row.text,
          })),
          voiceTotal,
          rewards: rewards.map((row) => ({
            id: row.id,
            who: row.displayName,
            meta: ttsAgo(row.createdAt, now),
            text: row.input ? `${row.rewardTitle}: ${row.input}` : row.rewardTitle,
            cost: row.cost,
            checking: redemptionChecking(row),
          })),
          rewardTotal,
          currency: config.points.name.trim() || 'points',
        }}
        counts={{
          commands: config.commands.length,
          keywords: config.keywords.length,
          timers: config.timers.length,
          terms: config.blockedTerms.terms.length,
          filters: Object.values(config.filters).filter(
            (f) => typeof f === 'object' && f !== null && 'enabled' in f && f.enabled === true,
          ).length,
          alerts: Object.values(config.alerts).filter((a) => a.enabled).length,
        }}
      />
    </div>
  );
}
