import Link from 'next/link';
import { headers } from 'next/headers';
import type { ReactNode } from 'react';
import { overlayLinkKey, pollyCredentials, pollyMonthlyCharLimit, prisma } from '@refx/database';
import {
  TTS_ACTIVE_STATUSES,
  TTS_ENGINE_KEY,
  TWITCH_BROADCASTER_OPTIONAL_SCOPES,
  ttsOverlayKey,
  ttsPausedKey,
  ttsPollyUsageKey,
} from '@refx/shared';
import { loadTwitchPage } from '../../../../../lib/twitch-page';
import { getRedis } from '../../../../../lib/redis';
import { parseTtsEngineStatus, ttsAgo, ttsPollyInfo } from '../../../../../lib/twitch-tts';
import { TtsEditor, type TtsRewardAccess } from '../../../../../components/twitch/tts-editor';
import { TtsQueue, type TtsQueueItem } from '../../../../../components/twitch/tts-queue';
import { PageHeader } from '../../../../../components/twitch/ui';
import { GlassCard } from '../../../../../components/ui/glass-card';
import { viewerSiteAccess, viewerSiteUrl } from '../../../../../lib/viewer-site';
import type { TtsModCheck } from '../../../../../lib/tts-queue';
import { ttsModCheck } from '../../../../../lib/viewer-tts-queue';
import { dashboardHref } from '../../../../../lib/dashboard-paths';

export const dynamic = 'force-dynamic';

function Status({
  tone,
  title,
  children,
}: {
  tone: 'good' | 'bad' | 'warn';
  title: string;
  children?: ReactNode;
}) {
  const dot =
    tone === 'good'
      ? 'bg-[var(--color-success)]'
      : tone === 'bad'
        ? 'bg-[var(--color-danger)]'
        : 'bg-[var(--color-warning)]';
  return (
    <div className="flex min-w-0 items-start gap-2.5">
      <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${dot}`} />
      <div className="min-w-0">
        <p className="text-sm text-[var(--color-fg)]">{title}</p>
        {children && <p className="text-xs text-[var(--color-fg-muted)]">{children}</p>}
      </div>
    </div>
  );
}

export default async function TwitchTtsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { config } = await loadTwitchPage(id);
  const redis = getRedis();
  const select = {
    id: true,
    source: true,
    status: true,
    userLogin: true,
    userName: true,
    text: true,
    durationMs: true,
    cost: true,
    createdAt: true,
  } as const;
  const [active, history, engineRaw, overlayBeat, paused, owner, pollyUsed, siteAccess, queueModCheck] = await Promise.all([
    prisma.twitchTtsMessage.findMany({
      where: { guildId: id, status: { in: [...TTS_ACTIVE_STATUSES] } },
      orderBy: { createdAt: 'asc' },
      take: 100,
      select,
    }),
    prisma.twitchTtsMessage.findMany({
      where: { guildId: id, status: { notIn: [...TTS_ACTIVE_STATUSES] } },
      orderBy: { createdAt: 'desc' },
      take: 20,
      select,
    }),
    redis.get(TTS_ENGINE_KEY).catch(() => null),
    redis.exists(ttsOverlayKey(id)).catch(() => 0),
    redis
      .get(ttsPausedKey(id))
      .then((v) => v === '1')
      .catch(() => false),
    config.channel
      ? prisma.twitchAccount.findFirst({
          where: { id: { startsWith: 'broadcaster:' }, login: config.channel },
          select: { scopes: true },
        })
      : Promise.resolve(null),
    // Amazon Polly characters used this month (bot and previews), live.
    redis
      .get(ttsPollyUsageKey())
      .then((v) => (v === null ? 0 : Math.max(0, Number(v) || 0)))
      .catch(() => null),
    // Whether the bot can check website TTS (bans, AutoMod) and price it by role.
    viewerSiteAccess(id, config.channel),
    // Whether the mods' approval page can recognise mods (its own, smaller check).
    config.channel
      ? ttsModCheck(id, config.channel).catch((): TtsModCheck => 'missing')
      : Promise.resolve<TtsModCheck>('missing'),
  ]);

  const now = new Date();
  const item = (row: (typeof active)[number]): TtsQueueItem => ({
    id: row.id,
    source: row.source,
    status: row.status,
    userLogin: row.userLogin,
    userName: row.userName,
    text: row.text,
    durationMs: row.durationMs,
    cost: row.cost,
    ago: ttsAgo(row.createdAt, now),
  });
  const playing = active.find((row) => row.status === 'playing');
  const engine = parseTtsEngineStatus(engineRaw);
  // Only whether a key is set and the limit leave this server, never the key.
  const polly = ttsPollyInfo(
    engine,
    { configured: pollyCredentials() !== null, limit: pollyMonthlyCharLimit() },
    pollyUsed,
  );
  const rewardAccess: TtsRewardAccess = !owner
    ? 'missing'
    : TWITCH_BROADCASTER_OPTIONAL_SCOPES.every((scope) => owner.scopes.includes(scope))
      ? 'ok'
      : 'reconnect';
  const host = (await headers()).get('host') ?? '';
  const base = (process.env.AUTH_URL ?? `https://${host}`).replace(/\/+$/, '');
  const overview = (
    <Link href={dashboardHref(id, '/twitch')} className="text-[var(--color-fg-secondary)] hover:underline">
      Overview page
    </Link>
  );

  return (
    <div className="flex flex-col gap-5">
      <PageHeader title="Text to Speech">
        Viewers’ messages are read aloud on stream by a free voice that runs on this server or a
        classic Amazon Polly voice like Brian: with !tts (paid with points), the viewer website, a
        channel point reward, bits cheers or resub messages. Mods can type !tts skip, pause, resume or clear in chat.
      </PageHeader>

      <GlassCard className="grid gap-3 p-4 sm:grid-cols-3">
        {engine?.ok ? (
          <Status tone="good" title="Voice engine online">
            {engine.voices.length > 0
              ? `${engine.voices.length} voice${engine.voices.length === 1 ? '' : 's'} ready`
              : undefined}
          </Status>
        ) : (
          <Status tone="bad" title="Voice engine offline">
            {polly.configured && polly.ok !== false
              ? 'The free voices need the tts container running next to the bot. Amazon Polly voices still work.'
              : 'TTS needs the tts container running next to the bot.'}
          </Status>
        )}
        {overlayBeat > 0 ? (
          <Status tone="good" title="Overlay connected">
            OBS checked in within the last 30 seconds.
          </Status>
        ) : (
          <Status tone="warn" title="Overlay not connected">
            Add the OBS link below as a browser source.
          </Status>
        )}
        {rewardAccess === 'ok' ? (
          <Status tone="good" title="Bot can manage rewards">
            Channel point TTS refunds automatically.
          </Status>
        ) : rewardAccess === 'reconnect' ? (
          <Status tone="warn" title="Can’t manage rewards">
            Reconnect the broadcaster on the {overview} to allow it.
          </Status>
        ) : (
          <Status tone="warn" title="No broadcaster connected">
            Connect the broadcaster on the {overview} for channel point TTS.
          </Status>
        )}
      </GlassCard>

      <TtsQueue
        guildId={id}
        enabled={config.tts.enabled}
        paused={paused}
        currency={config.points.name.trim() || 'points'}
        playing={playing ? item(playing) : null}
        pending={active.filter((row) => row.status === 'pending').map(item)}
        queued={active.filter((row) => row.status === 'queued').map(item)}
        history={history.map(item)}
      />

      <TtsEditor
        guildId={id}
        config={config}
        overlayUrl={`${base}/overlay/tts/${await overlayLinkKey(id, 'tts')}`}
        rewardAccess={rewardAccess}
        polly={polly}
        siteUrl={config.channel ? viewerSiteUrl(config.channel, host || null, process.env, 'tts') : null}
        queueUrl={config.channel ? viewerSiteUrl(config.channel, host || null, process.env, 'ttsqueue') : null}
        siteAccess={siteAccess}
        queueModCheck={queueModCheck}
      />

      <p className="text-center text-xs text-[var(--color-fg-subtle)]">
        Voices by Piper (GPL-3.0). Cori voice: Hi-Fi TTS dataset, CC BY 4.0. Brian and the other
        classic voices are Amazon Polly.
      </p>
    </div>
  );
}
