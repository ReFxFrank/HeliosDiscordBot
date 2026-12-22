/**
 * Images uploaded from the dashboard (welcome banners, card backgrounds, embed
 * images), plus short sounds for the Bonk overlay, music and transparent WebM
 * videos for Stream Alerts and the Raid Party. The dashboard stores them and
 * serves them at /media/<id>.<ext>, a public address Discord and the bot can
 * both load.
 */

/** Discord shows embed images up to this size without trouble; bigger ones are rarely needed. */
export const MEDIA_MAX_BYTES = 8 * 1024 * 1024;
/** Per server: enough for banners and backgrounds without letting one server fill the database. */
export const MEDIA_MAX_PER_GUILD = 100;
export const MEDIA_MAX_TOTAL_BYTES_PER_GUILD = 500 * 1024 * 1024;

export const MEDIA_TYPES = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
} as const;
export type MediaType = keyof typeof MEDIA_TYPES;

/** What the file chooser accepts. */
export const MEDIA_ACCEPT = Object.keys(MEDIA_TYPES).join(',');

/**
 * The image type from the file's first bytes, ignoring its name and the type the
 * browser claimed. Anything that isn't a PNG, JPEG, GIF or WebP returns null, so
 * an HTML or SVG file can never be served from the media address.
 */
export function sniffImageType(bytes: Uint8Array): MediaType | null {
  const at = (index: number): number => bytes[index] ?? -1;
  const ascii = (start: number, text: string): boolean =>
    [...text].every((char, offset) => at(start + offset) === char.charCodeAt(0));

  if (at(0) === 0x89 && ascii(1, 'PNG') && at(4) === 0x0d && at(5) === 0x0a) return 'image/png';
  if (at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return 'image/jpeg';
  if (ascii(0, 'GIF87a') || ascii(0, 'GIF89a')) return 'image/gif';
  if (ascii(0, 'RIFF') && ascii(8, 'WEBP')) return 'image/webp';
  return null;
}

/**
 * Short sounds (the Bonk overlay's hit sounds). Uploaded with `kind=audio`,
 * so an image field can never end up holding a sound or the other way round.
 */
export const MEDIA_AUDIO_TYPES = {
  'audio/mpeg': 'mp3',
  'audio/ogg': 'ogg',
  'audio/wav': 'wav',
} as const;
export type MediaAudioType = keyof typeof MEDIA_AUDIO_TYPES;

/**
 * Bonk's hit sounds are a second or two; this leaves room for an uncompressed
 * WAV. Kept small because Bonk decodes every sound into memory up front.
 */
export const MEDIA_AUDIO_MAX_BYTES = 1024 * 1024;
/**
 * Sounds a server may keep, counted apart from images so trying sounds out
 * never blocks image uploads (unused ones are cleared after an hour).
 */
export const MEDIA_AUDIO_MAX_PER_GUILD = 60;

/** What the sound file chooser accepts. */
export const MEDIA_AUDIO_ACCEPT = ['.mp3', '.ogg', '.wav', ...Object.keys(MEDIA_AUDIO_TYPES)].join(
  ',',
);

/**
 * The sound type from the file's first bytes: MP3 (with or without an ID3
 * tag), Ogg (Vorbis/Opus) or WAV. Anything else returns null.
 */
export function sniffAudioType(bytes: Uint8Array): MediaAudioType | null {
  const at = (index: number): number => bytes[index] ?? -1;
  const ascii = (start: number, text: string): boolean =>
    [...text].every((char, offset) => at(start + offset) === char.charCodeAt(0));

  if (ascii(0, 'ID3')) return 'audio/mpeg';
  // An MPEG audio frame header: 11 sync bits, then a layer that isn't "reserved"
  // (which also rules out AAC's ADTS header, whose layer bits are 00).
  if (at(0) === 0xff && at(1) >= 0 && (at(1) & 0xe0) === 0xe0 && (at(1) & 0x06) !== 0) {
    return 'audio/mpeg';
  }
  if (ascii(0, 'OggS')) return 'audio/ogg';
  if (ascii(0, 'RIFF') && ascii(8, 'WAVE')) return 'audio/wav';
  return null;
}

/**
 * Music (the Raid Party's tracks) and alert sounds: the same MP3, Ogg and WAV
 * types as Bonk's sounds, uploaded with `kind=music` or `kind=sound`. They
 * stream, so they may be far bigger than a Bonk sound. Stored as audio, so it is
 * told apart from a sound by size alone (no new column): an audio file over
 * MEDIA_AUDIO_MAX_BYTES is music (see mediaAudioKind).
 */
export const MEDIA_MUSIC_MAX_BYTES = 16 * 1024 * 1024;
/**
 * Audio files over the Bonk size a server may keep: one for each of the 40
 * alerts and 5 raid party songs. Counted apart so they never crowd out Bonk sounds.
 */
export const MEDIA_MUSIC_MAX_PER_GUILD = 45;
/** What the music file chooser accepts (the same types as sounds). */
export const MEDIA_MUSIC_ACCEPT = MEDIA_AUDIO_ACCEPT;

/** Whether a stored audio file counts as a sound or as music, by its size. */
export function mediaAudioKind(byteSize: number): 'sound' | 'music' {
  return byteSize > MEDIA_AUDIO_MAX_BYTES ? 'music' : 'sound';
}

/**
 * Short videos for Stream Alerts and the Raid Party: WebM only, since OBS's
 * browser can't play H.264 and MP4 has no transparency.
 */
export const MEDIA_VIDEO_TYPES = {
  'video/webm': 'webm',
} as const;
export type MediaVideoType = keyof typeof MEDIA_VIDEO_TYPES;

/** About 10 to 15 seconds of 1080p video with transparency. */
export const MEDIA_VIDEO_MAX_BYTES = 16 * 1024 * 1024;
/** Videos a server may keep (unused ones are cleared after an hour, like sounds). */
export const MEDIA_VIDEO_MAX_PER_GUILD = 30;

/** What the video file chooser accepts. */
export const MEDIA_VIDEO_ACCEPT = '.webm,video/webm';

/** How far into the file the WebM DocType is looked for. */
const WEBM_SNIFF_BYTES = 64;

/**
 * The video type from the file's first bytes: an EBML header (1A 45 DF A3)
 * whose DocType is "webm". Matroska (.mkv) shares the header but says
 * "matroska", so it is refused, as is anything else.
 */
export function sniffVideoType(bytes: Uint8Array): MediaVideoType | null {
  const at = (index: number): number => bytes[index] ?? -1;
  if (at(0) !== 0x1a || at(1) !== 0x45 || at(2) !== 0xdf || at(3) !== 0xa3) return null;
  const end = Math.min(bytes.length, WEBM_SNIFF_BYTES);
  for (let index = 4; index + 2 < end; index += 1) {
    // The DocType element (ID 42 82), then its size as a one-byte EBML number.
    if (at(index) !== 0x42 || at(index + 1) !== 0x82) continue;
    const sizeByte = at(index + 2);
    if (sizeByte < 0 || (sizeByte & 0x80) === 0) continue;
    const size = sizeByte & 0x7f;
    const start = index + 3;
    if (start + size > end) return null;
    const docType = String.fromCharCode(...bytes.subarray(start, start + size));
    return docType === 'webm' ? 'video/webm' : null;
  }
  return null;
}

/** The public path an uploaded image, sound or video is served at. */
export function mediaPath(id: string, type: MediaType | MediaAudioType | MediaVideoType): string {
  const ext =
    type in MEDIA_TYPES
      ? MEDIA_TYPES[type as MediaType]
      : type in MEDIA_AUDIO_TYPES
        ? MEDIA_AUDIO_TYPES[type as MediaAudioType]
        : MEDIA_VIDEO_TYPES[type as MediaVideoType];
  return `/media/${id}.${ext}`;
}

/** Split `/media/<id>.<ext>`'s last part back into the id. Null when it isn't one of ours. */
export function parseMediaFileName(file: string): string | null {
  const match = /^([a-z0-9]{20,40})\.(png|jpg|gif|webp|mp3|ogg|wav|webm)$/.exec(file);
  return match?.[1] ?? null;
}

/** A /media/<id>.<ext> address anywhere in a string (with or without the host). */
const MEDIA_REFERENCE =
  /\/media\/([a-z0-9]{20,40})\.(?:png|jpg|gif|webp|mp3|ogg|wav|webm)(?![a-z0-9])/g;
/** How deep and how wide referencedMediaIds looks, so a huge or looping value can't hang it. */
const REFERENCE_MAX_DEPTH = 32;
const REFERENCE_MAX_NODES = 50_000;

/**
 * The ids of every uploaded file a config mentions: each /media/<id>.<ext>
 * found in any string, at any depth (up to a limit), in objects and arrays.
 * The unused-media sweeper keeps these, so a sound or video used anywhere is
 * never deleted.
 */
export function referencedMediaIds(value: unknown, into: Set<string> = new Set()): Set<string> {
  let nodes = 0;
  const seen = new Set<object>();
  const walk = (node: unknown, depth: number): void => {
    nodes += 1;
    if (nodes > REFERENCE_MAX_NODES || depth > REFERENCE_MAX_DEPTH) return;
    if (typeof node === 'string') {
      if (!node.includes('/media/')) return;
      for (const match of node.matchAll(MEDIA_REFERENCE)) if (match[1]) into.add(match[1]);
      return;
    }
    if (!node || typeof node !== 'object' || seen.has(node)) return;
    seen.add(node);
    const children = Array.isArray(node) ? node : Object.values(node);
    for (const child of children) walk(child, depth + 1);
  };
  walk(value, 0);
  return into;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * The size of a file that is over `limit`, for "That sound is X. The limit is
 * Y.": when both round to the same number it says "just over", so the message
 * never claims a 1.0 MB file is over a 1.0 MB limit.
 */
export function formatBytesOver(bytes: number, limit: number): string {
  const size = formatBytes(bytes);
  return size === formatBytes(limit) ? `just over ${size}` : size;
}
