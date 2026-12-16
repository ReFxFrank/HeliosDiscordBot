/**
 * Images uploaded from the dashboard (welcome banners, card backgrounds, embed
 * images), plus short sounds for the Bonk overlay. The dashboard stores them
 * and serves them at /media/<id>.<ext>, a public address Discord and the bot
 * can both load.
 */

/** Discord shows embed images up to this size without trouble; bigger ones are rarely needed. */
export const MEDIA_MAX_BYTES = 8 * 1024 * 1024;
/** Per server: enough for banners and backgrounds without letting one server fill the database. */
export const MEDIA_MAX_PER_GUILD = 100;
export const MEDIA_MAX_TOTAL_BYTES_PER_GUILD = 200 * 1024 * 1024;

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

/** Hit sounds are a second or two; this leaves room for an uncompressed WAV. */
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

/** The public path an uploaded image or sound is served at. */
export function mediaPath(id: string, type: MediaType | MediaAudioType): string {
  const ext =
    type in MEDIA_TYPES
      ? MEDIA_TYPES[type as MediaType]
      : MEDIA_AUDIO_TYPES[type as MediaAudioType];
  return `/media/${id}.${ext}`;
}

/** Split `/media/<id>.<ext>`'s last part back into the id. Null when it isn't one of ours. */
export function parseMediaFileName(file: string): string | null {
  const match = /^([a-z0-9]{20,40})\.(png|jpg|gif|webp|mp3|ogg|wav)$/.exec(file);
  return match?.[1] ?? null;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
