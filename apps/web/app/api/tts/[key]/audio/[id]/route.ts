import { prisma, verifyOverlayLinkKey } from '@refx/database';
import { ttsAudioKey } from '@refx/shared';
import { getRedis } from '../../../../../../lib/redis';
import { isTtsMessageId } from '../../../../../../lib/twitch-tts';

export const dynamic = 'force-dynamic';

const NO_STORE = { 'Cache-Control': 'no-store' };

/**
 * The WAV for the message the overlay is playing right now. Only the playing
 * message of the link's own channel is served, so a key can't fetch anything
 * else, and the clip disappears once it's done.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ key: string; id: string }> },
) {
  const { key, id } = await params;
  const guildId = await verifyOverlayLinkKey(key, 'tts');
  if (!guildId || !isTtsMessageId(id)) {
    return new Response('Not found', { status: 404, headers: NO_STORE });
  }
  const row = await prisma.twitchTtsMessage.findFirst({
    where: { id, guildId, status: 'playing' },
    select: { id: true },
  });
  if (!row) return new Response('Not found', { status: 404, headers: NO_STORE });
  const audio = await getRedis()
    .getBuffer(ttsAudioKey(id))
    .catch(() => null);
  if (!audio || audio.length === 0) {
    return new Response('Not found', { status: 404, headers: NO_STORE });
  }
  return new Response(new Uint8Array(audio), {
    headers: {
      ...NO_STORE,
      'Content-Type': 'audio/wav',
      'Content-Length': String(audio.length),
    },
  });
}
