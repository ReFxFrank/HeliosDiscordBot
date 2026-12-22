import { prisma } from '@refx/database';
import { parseMediaFileName } from '@refx/shared';
import { parseByteRange } from '../../../lib/byte-range';
import { MediaCache, etagMatches } from '../../../lib/media-cache';

export const dynamic = 'force-dynamic';

const MB = 1024 * 1024;
/**
 * Popular files stay in memory: 64 MB in all, each up to 16 MB (an image's
 * 8 MB cap, music and alert sounds up to 16 MB, a WebM video up to 16 MB).
 */
const cache = new MediaCache(64 * MB, 16 * MB);

const IMMUTABLE = 'public, max-age=31536000, immutable';

/**
 * Serve an uploaded image, sound, music file or video. Public on purpose:
 * Discord has to fetch images to show them in a message, and the OBS overlays
 * play the sounds, music and videos. The id is unguessable, the stored type
 * was checked from the file's bytes at upload, and the file never changes, so
 * it can be cached for good. Sounds, music and videos also answer byte-range
 * requests (Safari's <audio> needs them, and <video> seeks and streams with them).
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ file: string }> },
): Promise<Response> {
  const { file } = await params;
  const id = parseMediaFileName(file);
  if (!id) return new Response('Not found', { status: 404 });

  // A query string changes nothing about the file, but caches (Cloudflare's
  // included) treat each one as a new address. Send them to the one address,
  // so ?r=<random> can't make every request read the file from the database.
  const url = new URL(request.url);
  if (url.search) {
    return new Response(null, {
      status: 301,
      headers: { Location: url.pathname, 'Cache-Control': IMMUTABLE },
    });
  }

  // The id names the file for good, so it is its own ETag.
  const etag = `"${id}"`;
  if (etagMatches(request.headers.get('if-none-match'), etag)) {
    return new Response(null, { status: 304, headers: { ETag: etag, 'Cache-Control': IMMUTABLE } });
  }

  const asset = await cache.get(id, () =>
    prisma.mediaAsset.findUnique({ where: { id }, select: { contentType: true, data: true } }),
  );
  if (!asset) return new Response('Not found', { status: 404 });

  const size = asset.data.byteLength;
  const ranged = asset.contentType.startsWith('audio/') || asset.contentType.startsWith('video/');
  const headers: Record<string, string> = {
    'Content-Type': asset.contentType,
    'Content-Length': String(size),
    'Cache-Control': IMMUTABLE,
    ETag: etag,
    'X-Content-Type-Options': 'nosniff',
    'Content-Disposition': `inline; filename="${file}"`,
  };
  if (!ranged) return new Response(asset.data, { headers });

  headers['Accept-Ranges'] = 'bytes';
  const range = parseByteRange(request.headers.get('range'), size);
  if (range === 'unsatisfiable') {
    return new Response(null, {
      status: 416,
      headers: { 'Content-Range': `bytes */${size}`, 'Accept-Ranges': 'bytes' },
    });
  }
  if (!range) return new Response(asset.data, { headers });

  const part = asset.data.subarray(range.start, range.end + 1);
  return new Response(part, {
    status: 206,
    headers: {
      ...headers,
      'Content-Length': String(part.byteLength),
      'Content-Range': `bytes ${range.start}-${range.end}/${size}`,
    },
  });
}
