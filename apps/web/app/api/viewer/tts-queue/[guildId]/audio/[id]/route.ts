import { clientIp, countPublicView } from '../../../../../../../lib/public-rate-limit';
import { getRedis } from '../../../../../../../lib/redis';
import { TTS_PREVIEWS_PER_MINUTE, isTtsQueueStaff } from '../../../../../../../lib/tts-queue';
import { isTtsMessageId } from '../../../../../../../lib/twitch-tts';
import { readViewer } from '../../../../../../../lib/viewer-session';
import { loadViewerSite } from '../../../../../../../lib/viewer-site';
import { loadTtsQueueAccess, pendingTtsAudio } from '../../../../../../../lib/viewer-tts-queue';

export const dynamic = 'force-dynamic';

const NO_STORE = {
  'cache-control': 'no-store',
  'x-robots-tag': 'noindex',
} as const;

const notFound = () =>
  new Response('Not found.\n', {
    status: 404,
    headers: { ...NO_STORE, 'content-type': 'text/plain; charset=utf-8' },
  });

/**
 * The mods' preview of a TTS message still waiting for approval: the WAV the
 * bot already rendered for it (nothing is synthesized here). Only for the
 * channel's broadcaster or a mod signed in on its viewer site, only while
 * the message is waiting, and never cached. Everything else, including
 * "not a mod", is the same plain 404, so the address says nothing about a
 * message to anyone else. Read only, so the per-IP limit fails open.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ guildId: string; id: string }> },
): Promise<Response> {
  const allowed = await countPublicView(
    getRedis(),
    'tts-queue-audio',
    clientIp(request.headers),
    TTS_PREVIEWS_PER_MINUTE,
  );
  if (!allowed) {
    return new Response('Too many requests.\n', {
      status: 429,
      headers: { ...NO_STORE, 'retry-after': '60', 'content-type': 'text/plain; charset=utf-8' },
    });
  }
  const { guildId, id } = await params;
  if (!/^\d{17,20}$/.test(guildId) || !isTtsMessageId(id)) return notFound();
  const site = await loadViewerSite(guildId, 'ttsqueue');
  if (!site) return notFound();
  const viewer = await readViewer(guildId);
  if (!viewer) return notFound();
  // A kept mod answer is fine here (it only plays a clip); it lasts a minute.
  const access = await loadTtsQueueAccess(guildId, site.channel, viewer);
  if (!isTtsQueueStaff(access)) return notFound();

  const audio = await pendingTtsAudio(guildId, id).catch(() => null);
  if (!audio) return notFound();
  return new Response(new Uint8Array(audio), {
    headers: {
      ...NO_STORE,
      'content-type': 'audio/wav',
      'content-length': String(audio.length),
    },
  });
}
