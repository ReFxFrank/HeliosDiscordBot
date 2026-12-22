import { prisma } from '@refx/database';
import { DECK_LIVE_NONE, deckLive, deckObsLabel, deckVtsLabel } from './frog-deck';
import { prismaDeckDeps } from './frog-deck-press';
import { getRedis } from './redis';
import type { TwitchChatStatus } from './twitch-chat-actions';

/** What the dashboard's top bar and sidebar show about the stream right now. */
export interface DashStatus {
  /** Null when this server has no Twitch channel set up yet. */
  chat: { on: boolean } | null;
  /** Epoch ms of when the stream started, or null when she is offline. */
  liveSince: number | null;
  live: boolean;
  obs: DashLight;
  vts: DashLight;
  /** Things waiting for somebody to decide. */
  waiting: { tts: number; orders: number };
}
export interface DashLight {
  on: boolean;
  text: string;
}

const quietly = <T>(work: Promise<T>, instead: T): Promise<T> => work.catch(() => instead);

/** Read only, and never fails: a part that can't be read shows as off or zero. */
export async function loadDashStatus(guildId: string): Promise<DashStatus> {
  const [raw, overlay, stream, tts, orders] = await Promise.all([
    quietly(getRedis().get(`twitchchat:status:${guildId}`), null),
    quietly(prismaDeckDeps.readStatus(guildId), null),
    quietly(
      prisma.twitchStream.findFirst({
        where: { guildId, endedAt: null },
        orderBy: { startedAt: 'desc' },
        select: { startedAt: true },
      }),
      null,
    ),
    quietly(prisma.twitchTtsMessage.count({ where: { guildId, status: 'pending' } }), 0),
    quietly(prisma.twitchRewardRedemption.count({ where: { guildId, status: 'PENDING' } }), 0),
  ]);
  let chat: TwitchChatStatus | null = null;
  try {
    chat = raw ? (JSON.parse(raw) as TwitchChatStatus) : null;
  } catch {
    // Not something we wrote: as good as nothing.
  }
  const deck = overlay ? deckLive(overlay, []) : DECK_LIVE_NONE;
  const obs = deckObsLabel(deck);
  const vts = deckVtsLabel(deck);
  const live = chat?.live ?? false;
  return {
    chat: chat?.channel ? { on: chat.connected } : null,
    live,
    liveSince: live && stream ? stream.startedAt.getTime() : null,
    obs: { on: obs.tone === 'good', text: obs.text },
    vts: { on: vts.tone === 'good', text: vts.text },
    waiting: { tts, orders },
  };
}
