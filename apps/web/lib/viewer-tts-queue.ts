import { TWITCH_BROADCASTER_ID_PREFIX, prisma } from '@refx/database';
import { ttsAudioKey } from '@refx/shared';
import {
  TTS_QUEUE_PENDING_MAX,
  TTS_QUEUE_UP_NEXT_MAX,
  ttsModCheckFor,
  ttsQueueAccess,
  ttsQueueItem,
  type TtsModCheck,
  type TtsQueueAccess,
  type TtsQueueItem,
} from './tts-queue';
import { getRedis } from './redis';
import { viewerRewardRolesChecked, type ViewerRolesDeps } from './viewer-roles';
import type { ViewerSession } from './viewer-session';

/**
 * Server side of the mods' TTS queue page: who may see it, what's waiting,
 * and a waiting message's audio for the preview. Server only.
 *
 * The page is a separate trust domain from the dashboard: a viewer session
 * (Twitch sign-in) never passes the dashboard's checks, and the queue never
 * looks at the dashboard session. Who is a mod is asked of Twitch with the
 * broadcaster's token (viewer-roles.ts), checked on every page render and
 * again, fresh, on every approve or reject.
 */

/** What the broadcaster account bound to this server can check (the one viewer-roles uses). */
export async function ttsModCheck(guildId: string, channel: string): Promise<TtsModCheck> {
  const row = await prisma.twitchAccount.findFirst({
    where: {
      id: { startsWith: TWITCH_BROADCASTER_ID_PREFIX },
      guildId,
      login: { equals: channel, mode: 'insensitive' },
    },
    select: { scopes: true },
  });
  return ttsModCheckFor(row?.scopes ?? null);
}

export interface TtsQueueAccessDeps {
  roles?: typeof viewerRewardRolesChecked;
  modCheck?: typeof ttsModCheck;
}

/**
 * Whether this viewer may use the queue. `fresh` for anything that changes a
 * message: a kept "mod" answer isn't trusted then, Twitch is asked again.
 * Never throws. No answer from Twitch means no access ('unchecked', which the
 * page retries by itself rather than calling the viewer "not a mod").
 */
export async function loadTtsQueueAccess(
  guildId: string,
  channel: string,
  viewer: Pick<ViewerSession, 'sub'> | null,
  options: { fresh?: boolean } & TtsQueueAccessDeps & Pick<ViewerRolesDeps, 'redis' | 'fetch' | 'account'> = {},
): Promise<TtsQueueAccess> {
  if (!viewer) return { kind: 'signin' };
  const { roles: rolesOf = viewerRewardRolesChecked, modCheck: checkOf = ttsModCheck, fresh, ...deps } = options;
  const [roles, modCheck] = await Promise.all([
    rolesOf(guildId, channel, viewer.sub, { ...deps, fresh }).catch(() => null),
    checkOf(guildId, channel).catch((): TtsModCheck => 'missing'),
  ]);
  return ttsQueueAccess({ signedIn: true, roles, modCheck });
}

/**
 * How many messages are waiting for a mod, for the mods' hub's TTS card: one
 * indexed count, and null when the database doesn't answer (the card then
 * just leaves the number out rather than failing the page).
 */
export async function countPendingTts(guildId: string): Promise<number | null> {
  return prisma.twitchTtsMessage.count({ where: { guildId, status: 'pending' } }).catch(() => null);
}

/** What's waiting for a mod (oldest first) and what's already approved, as page rows. */
export async function loadTtsQueue(
  guildId: string,
  maxAgeMinutes: number,
  now: number = Date.now(),
): Promise<{ pending: TtsQueueItem[]; upNext: TtsQueueItem[] }> {
  const select = {
    id: true,
    status: true,
    source: true,
    userName: true,
    userLogin: true,
    text: true,
    voice: true,
    durationMs: true,
    createdAt: true,
    cost: true,
    redemptionId: true,
    rewardId: true,
  } as const;
  const [pending, playing, queued] = await Promise.all([
    prisma.twitchTtsMessage.findMany({
      where: { guildId, status: 'pending' },
      orderBy: { createdAt: 'asc' },
      take: TTS_QUEUE_PENDING_MAX,
      select,
    }),
    // What's on stream now, on its own so older approved messages can't push
    // it off the list (one at a time; two only mid-handover).
    prisma.twitchTtsMessage.findMany({
      where: { guildId, status: 'playing' },
      orderBy: { createdAt: 'asc' },
      take: 2,
      select,
    }),
    // The overlay plays queued messages oldest first, the same order here.
    prisma.twitchTtsMessage.findMany({
      where: { guildId, status: 'queued' },
      orderBy: { createdAt: 'asc' },
      take: TTS_QUEUE_UP_NEXT_MAX,
      select,
    }),
  ]);
  const upNext = [...playing, ...queued];
  return {
    pending: pending.map((row) => ttsQueueItem(row, maxAgeMinutes, now)),
    upNext: upNext.map((row) => ttsQueueItem(row, maxAgeMinutes, now)),
  };
}

/**
 * The WAV of a message still waiting for approval, for the preview. The bot
 * renders it before the message is queued and keeps it in Redis until it's
 * settled, so nothing is synthesized for a preview. Null once it isn't
 * waiting any more or the clip is gone.
 */
export async function pendingTtsAudio(guildId: string, id: string): Promise<Buffer | null> {
  const row = await prisma.twitchTtsMessage.findFirst({
    where: { id, guildId, status: 'pending' },
    select: { id: true },
  });
  if (!row) return null;
  const audio = await getRedis()
    .getBuffer(ttsAudioKey(id))
    .catch(() => null);
  return audio && audio.length > 0 ? audio : null;
}
