import { z } from 'zod';
import { EditorError } from './access';

/**
 * Where the video of a past stream is. Twitch has no official way to get a part
 * of one without making a public clip, so this asks what the player on Twitch's
 * own page asks: as anybody watching, without the channel's login and without
 * the dashboard's own Twitch app. Only for the connected channel's own public
 * streams (`vodOf` in ./twitch.ts sees to that).
 *
 * Twitch can change this at any time. Everything that depends on it is in this
 * file, and the editor then points to downloading the stream by hand.
 */

/** What Twitch's own web page calls itself. Public: it is in the page. */
const PAGE = 'kimne78kx3ncx6brgo4mv6wki5h1ko';
const ASK = `query PlaybackAccessToken($vodID: ID!, $playerType: String!) {
  videoPlaybackAccessToken(id: $vodID, params: {platform: "web", playerBackend: "mediaplayer", playerType: $playerType}) { value signature }
}`;

const BY_HAND = 'You can still download the whole stream on Twitch and use that file.';
const CHANGED = `Twitch didn’t hand over this stream. ${BY_HAND}`;
const CLOSED = `Only some viewers may watch this stream, so the editor can’t fetch it. ${BY_HAND}`;
const AWAY = 'Twitch can’t be reached right now. Try again in a moment.';

/** The stream is made of pieces of about 10 seconds. */
export interface Piece {
  url: string;
  /** Where it begins in the stream, and how long it is, in seconds. */
  from: number;
  length: number;
  /** Twitch took the sound out, for music. */
  muted: boolean;
  /** Lines of the list that belong to this piece and have to go along. */
  tags: string[];
}
export interface Playback {
  pieces: Piece[];
  /** Bytes a second, at most. */
  rate: number;
}

const HOSTS = ['.cloudfront.net', '.ttvnw.net', '.twitch.tv', '.jtvnw.net'];
/** Addresses come from Twitch's lists, and are only followed to where Twitch keeps videos. */
export function videoUrl(address: string, base?: string): string | null {
  try {
    const url = new URL(address, base);
    const fine = url.protocol === 'https:' && !url.port && !url.username;
    return fine && HOSTS.some((host) => url.hostname.endsWith(host)) ? url.href : null;
  } catch {
    return null;
  }
}

const MOST_TEXT = 8 * 1024 ** 2;
async function ask(url: string, init: RequestInit = {}): Promise<{ status: number; text: string }> {
  try {
    const res = await fetch(url, {
      ...init,
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(20_000),
    });
    if (Number(res.headers.get('content-length') ?? 0) > MOST_TEXT) throw new Error('too long');
    return { status: res.status, text: await res.text() };
  } catch {
    throw new EditorError(502, AWAY);
  }
}

const tokenSchema = z.object({
  data: z.object({
    videoPlaybackAccessToken: z.object({ value: z.string(), signature: z.string() }).nullable(),
  }),
});

function json(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** The best picture the list offers that every part of the editor can work with (H.264). */
export function bestOf(list: string): { url: string; rate: number } | null {
  const lines = list.split(/\r?\n/);
  let best: { url: string; rate: number; score: number } | null = null;
  lines.forEach((line, i) => {
    if (!line.startsWith('#EXT-X-STREAM-INF:')) return;
    const [, width, height] = /RESOLUTION=(\d+)x(\d+)/.exec(line) ?? [];
    const rate = Number(/[:,]BANDWIDTH=(\d+)/.exec(line)?.[1] ?? 0) / 8;
    const fps = Number(/FRAME-RATE=([\d.]+)/.exec(line)?.[1] ?? 30);
    if (!width || !height || !rate || !/CODECS="[^"]*avc1/.test(line)) return;
    const url = videoUrl(lines.slice(i + 1).find((next) => next && !next.startsWith('#')) ?? '');
    const score = Number(width) * Number(height) * fps;
    if (url && score > (best?.score ?? 0)) best = { url, rate, score };
  });
  return best;
}

/** The pieces in a list, in order. */
export function piecesOf(list: string, base: string): Piece[] {
  const pieces: Piece[] = [];
  let from = 0;
  let length = 0;
  let tags: string[] = [];
  for (const line of list.split(/\r?\n/)) {
    if (line.startsWith('#EXTINF:')) length = parseFloat(line.slice(8));
    else if (line.startsWith('#EXT-X-DISCONTINUITY') && !line.includes('-SEQUENCE')) {
      tags.push('#EXT-X-DISCONTINUITY');
    } else if (line.startsWith('#EXT-X-MAP:')) {
      const url = videoUrl(/URI="([^"]+)"/.exec(line)?.[1] ?? '', base);
      if (!url) return [];
      tags.push(`#EXT-X-MAP:URI="${url}"`);
    } else if (line && !line.startsWith('#')) {
      // Twitch lists some muted pieces under the name of the one with sound, which nobody may have.
      const url = videoUrl(line.replace(/-unmuted\.(\w+)$/, '-muted.$1'), base);
      if (!url || !(length > 0)) return [];
      pieces.push({ url, from, length, muted: /-muted\.\w+$/.test(url), tags });
      from += length;
      length = 0;
      tags = [];
    }
  }
  return pieces;
}

/** The pieces a part needs, with a little to spare so its ends can still be moved. */
export function piecesFor(pieces: Piece[], from: number, to: number, spare = 2): Piece[] {
  const picked = pieces.filter(
    (piece) => piece.from + piece.length > from - spare && piece.from < to + spare,
  );
  const [first] = picked;
  // Newer kinds of pieces need the start of the list they are in.
  const map = pieces
    .slice(0, first ? pieces.indexOf(first) + 1 : 0)
    .flatMap((piece) => piece.tags)
    .findLast((tag) => tag.startsWith('#EXT-X-MAP'));
  if (!first) return [];
  return [{ ...first, tags: map ? [map] : [] }, ...picked.slice(1)];
}

/** A list of just these pieces. */
export const listOf = (pieces: Piece[]): string =>
  [
    '#EXTM3U',
    '#EXT-X-VERSION:7',
    `#EXT-X-TARGETDURATION:${Math.ceil(Math.max(1, ...pieces.map((piece) => piece.length)))}`,
    '#EXT-X-PLAYLIST-TYPE:VOD',
    ...pieces.flatMap((piece) => [...piece.tags, `#EXTINF:${piece.length.toFixed(3)},`, piece.url]),
    '#EXT-X-ENDLIST',
    '',
  ].join('\n');

export async function openVod(id: string): Promise<Playback> {
  const token = await ask('https://gql.twitch.tv/gql', {
    method: 'POST',
    headers: { 'Client-ID': PAGE, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: ASK, variables: { vodID: id, playerType: 'embed' } }),
  });
  if (token.status >= 500 || token.status === 429) throw new EditorError(502, AWAY);
  const read = tokenSchema.safeParse(json(token.text));
  const pass = read.success ? read.data.data.videoPlaybackAccessToken : null;
  if (!pass) {
    console.error('[editor] twitch playback: no token,', token.status);
    throw new EditorError(502, CHANGED);
  }
  const query = new URLSearchParams({
    sig: pass.signature,
    token: pass.value,
    allow_source: 'true',
    supported_codecs: 'h264',
    playlist_include_framerate: 'true',
  });
  const all = await ask(`https://usher.ttvnw.net/vod/${id}.m3u8?${query}`);
  if (all.status === 403) throw new EditorError(403, CLOSED);
  if (all.status >= 500) throw new EditorError(502, AWAY);
  const best = all.status === 200 ? bestOf(all.text) : null;
  const list = best ? await ask(best.url) : null;
  const pieces = best && list?.status === 200 ? piecesOf(list.text, best.url) : [];
  if (!best || !pieces.length) {
    console.error('[editor] twitch playback: no pieces,', all.status, list?.status ?? '-');
    throw new EditorError(502, CHANGED);
  }
  return { pieces, rate: best.rate };
}
