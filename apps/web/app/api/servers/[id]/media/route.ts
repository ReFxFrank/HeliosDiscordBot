import { prisma } from '@refx/database';
import {
  formatBytes,
  formatBytesOver,
  MEDIA_AUDIO_MAX_BYTES,
  MEDIA_AUDIO_MAX_PER_GUILD,
  MEDIA_AUDIO_TYPES,
  MEDIA_MAX_BYTES,
  MEDIA_MAX_PER_GUILD,
  MEDIA_MAX_TOTAL_BYTES_PER_GUILD,
  MEDIA_MUSIC_MAX_BYTES,
  MEDIA_MUSIC_MAX_PER_GUILD,
  MEDIA_TYPES,
  MEDIA_VIDEO_MAX_BYTES,
  MEDIA_VIDEO_MAX_PER_GUILD,
  MEDIA_VIDEO_TYPES,
  mediaAudioKind,
  mediaPath,
  referencedMediaIds,
  sniffAudioType,
  sniffImageType,
  sniffVideoType,
  type MediaAudioType,
  type MediaType,
  type MediaVideoType,
} from '@refx/shared';
import { assertCanManage, requireSession } from '../../../../../lib/auth-guards';
import { BOT_NOT_IN_GUILD, ensureGuildRow } from '../../../../../lib/guild-row';
import { readLimitedBody } from '../../../../../lib/limited-body';
import {
  MAX_BODY_BYTES,
  mediaMaxTotalBytes,
  uploadAllowances,
} from '../../../../../lib/media-upload-limits';
import { getRedis } from '../../../../../lib/redis';
import {
  giveBackAllowances,
  takeAllowances,
  type Allowance,
} from '../../../../../lib/usage-limits';

export const dynamic = 'force-dynamic';

function fail(status: number, error: string): Response {
  return Response.json({ ok: false, error }, { status });
}

const BOT_NOT_IN_SERVER =
  'The bot isn’t in this server, so files can’t be uploaded for it. Invite it first.';
const UPLOADS_PAUSED = 'Uploads are paused for a moment. Try again in a minute.';
const TOO_MANY_THIS_HOUR =
  'You’ve uploaded a lot of files in the last hour. Wait a while and try again.';
const TOO_MUCH_TODAY = 'You’ve uploaded a lot today. Try again tomorrow.';
const UNREADABLE = 'That upload couldn’t be read. Try choosing the file again.';
const INCOMPLETE = 'That file didn’t all arrive. Try uploading it again.';

/** The web Redis client waits forever for a reconnect; an upload shouldn't. */
const REDIS_TIMEOUT_MS = 3_000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timed out')), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err: unknown) => {
        clearTimeout(timer);
        reject(err instanceof Error ? err : new Error(String(err)));
      },
    );
  });
}

/** The right refusal for a failed sign-in or permission check. */
function authFailure(err: unknown): Response {
  const message = err instanceof Error ? err.message : '';
  if (message === 'Unauthorized') return fail(401, 'Your session ended. Sign in again.');
  if (message.startsWith('Forbidden: the bot')) return fail(403, BOT_NOT_IN_SERVER);
  if (message.startsWith('Forbidden')) {
    return fail(403, 'You need Manage Server on this server to upload files.');
  }
  return fail(429, 'Too many changes at once. Wait a moment and try again.');
}

/** Where uploaded images are served from: the dashboard's public address. */
function publicBase(request: Request): string {
  const configured = process.env.AUTH_URL ?? process.env.DASHBOARD_URL;
  return (configured ?? new URL(request.url).origin).replace(/\/+$/, '');
}

type StoredType = MediaType | MediaAudioType | MediaVideoType;

const IMAGE_TYPES = Object.keys(MEDIA_TYPES);
const AUDIO_TYPES = Object.keys(MEDIA_AUDIO_TYPES);
const VIDEO_TYPES = Object.keys(MEDIA_VIDEO_TYPES);

/**
 * One group of stored files that share a size limit and a per-server count.
 * Sounds and music are both stored as audio and told apart by size alone
 * (mediaAudioKind), so their counts filter on `byteSize` too.
 */
interface Bucket {
  noun: string;
  plural: string;
  maxBytes: number;
  maxCount: number;
  tooBigHint: string;
  /** The stored rows that count toward `maxCount`. */
  where: {
    contentType: { in: string[] };
    byteSize?: { lte: number } | { gt: number };
  };
  /** Unused files of this group are cleared after a while (never images). */
  swept: boolean;
}

const IMAGES: Bucket = {
  noun: 'image',
  plural: 'images',
  maxBytes: MEDIA_MAX_BYTES,
  maxCount: MEDIA_MAX_PER_GUILD,
  tooBigHint: 'save it smaller',
  where: { contentType: { in: IMAGE_TYPES } },
  swept: false,
};

const SOUNDS: Bucket = {
  noun: 'sound',
  plural: 'sounds',
  maxBytes: MEDIA_AUDIO_MAX_BYTES,
  maxCount: MEDIA_AUDIO_MAX_PER_GUILD,
  tooBigHint: 'trim it or save it as an MP3',
  where: { contentType: { in: AUDIO_TYPES }, byteSize: { lte: MEDIA_AUDIO_MAX_BYTES } },
  swept: true,
};

const MUSIC: Bucket = {
  noun: 'music file',
  plural: 'music files',
  maxBytes: MEDIA_MUSIC_MAX_BYTES,
  maxCount: MEDIA_MUSIC_MAX_PER_GUILD,
  tooBigHint: 'trim it or save it as an MP3 at a lower bitrate',
  where: { contentType: { in: AUDIO_TYPES }, byteSize: { gt: MEDIA_AUDIO_MAX_BYTES } },
  swept: true,
};

const VIDEOS: Bucket = {
  noun: 'video',
  plural: 'videos',
  maxBytes: MEDIA_VIDEO_MAX_BYTES,
  maxCount: MEDIA_VIDEO_MAX_PER_GUILD,
  tooBigHint: 'make it shorter or smaller',
  where: { contentType: { in: VIDEO_TYPES } },
  swept: true,
};

/** Which group a stored file belongs to. */
function bucketFor(type: StoredType, bytes: number): Bucket {
  if (type in MEDIA_TYPES) return IMAGES;
  if (type in MEDIA_VIDEO_TYPES) return VIDEOS;
  return mediaAudioKind(bytes) === 'music' ? MUSIC : SOUNDS;
}

/** What one kind of upload (the form's `kind` field) accepts, and how it's described. */
interface UploadKind {
  /** The biggest file this kind takes; each group then has its own limit. */
  maxBytes: number;
  /** The stored type from the file's first bytes, or null when it isn't one this kind takes. */
  sniff: (bytes: Uint8Array) => StoredType | null;
  /** How the kind is named when a file is too big before its type is known. */
  noun: string;
  tooBigHint: string;
  choose: string;
  wrongType: string;
}

const IMAGE: UploadKind = {
  maxBytes: MEDIA_MAX_BYTES,
  sniff: sniffImageType,
  noun: IMAGES.noun,
  tooBigHint: IMAGES.tooBigHint,
  choose: 'Choose an image to upload.',
  wrongType: 'Only PNG, JPEG, GIF and WebP images can be uploaded.',
};

const SOUND: UploadKind = {
  maxBytes: MEDIA_AUDIO_MAX_BYTES,
  sniff: sniffAudioType,
  noun: SOUNDS.noun,
  tooBigHint: SOUNDS.tooBigHint,
  choose: 'Choose a sound to upload.',
  wrongType: 'Only MP3, OGG and WAV sounds can be uploaded.',
};

/** An alert's sound: it streams like music, so it may be as big. */
const ALERT_SOUND: UploadKind = { ...SOUND, maxBytes: MEDIA_MUSIC_MAX_BYTES };

const MUSIC_KIND: UploadKind = {
  maxBytes: MEDIA_MUSIC_MAX_BYTES,
  sniff: sniffAudioType,
  noun: MUSIC.noun,
  tooBigHint: MUSIC.tooBigHint,
  choose: 'Choose a music file to upload.',
  wrongType: 'Only MP3, OGG and WAV music can be uploaded.',
};

const VIDEO: UploadKind = {
  maxBytes: MEDIA_VIDEO_MAX_BYTES,
  sniff: sniffVideoType,
  noun: VIDEOS.noun,
  tooBigHint: VIDEOS.tooBigHint,
  choose: 'Choose a video to upload.',
  wrongType: 'Only WebM videos can be uploaded.',
};

/** A picture or a WebM video, for alert and raid party visuals. */
const VISUAL: UploadKind = {
  maxBytes: Math.max(MEDIA_MAX_BYTES, MEDIA_VIDEO_MAX_BYTES),
  sniff: (bytes) => sniffImageType(bytes) ?? sniffVideoType(bytes),
  noun: 'file',
  tooBigHint: 'make it smaller',
  choose: 'Choose a picture or video to upload.',
  wrongType: 'Only PNG, JPEG, GIF and WebP pictures, or WebM videos, can be uploaded.',
};

/** The form's `kind` values. No kind (or an unknown one) means an image. */
const KINDS: ReadonlyMap<string, UploadKind> = new Map([
  ['image', IMAGE],
  ['audio', SOUND],
  ['sound', ALERT_SOUND],
  ['music', MUSIC_KIND],
  ['video', VIDEO],
  ['visual', VISUAL],
]);

function uploadKind(value: unknown): UploadKind {
  return (typeof value === 'string' && KINDS.get(value)) || IMAGE;
}

/**
 * The refusal for a body over the biggest allowed upload, before the form is
 * read. The `?kind=` in the address (the dashboard sends it) names the limit
 * that applies; without it every limit is listed.
 */
function bodyTooBig(request: Request): string {
  const kind = KINDS.get(new URL(request.url).searchParams.get('kind') ?? '');
  if (kind) {
    if (kind === VISUAL) {
      return `That file is too big. Pictures can be up to ${formatBytes(MEDIA_MAX_BYTES)} and WebM videos up to ${formatBytes(MEDIA_VIDEO_MAX_BYTES)}.`;
    }
    return `That ${kind.noun} is too big. The limit is ${formatBytes(kind.maxBytes)}; ${kind.tooBigHint} and try again.`;
  }
  return `That file is too big. Images can be up to ${formatBytes(MEDIA_MAX_BYTES)}, Bonk sounds up to ${formatBytes(MEDIA_AUDIO_MAX_BYTES)}, music and alert sounds up to ${formatBytes(MEDIA_MUSIC_MAX_BYTES)} and WebM videos up to ${formatBytes(MEDIA_VIDEO_MAX_BYTES)}.`;
}

/** True when fewer bytes arrived than the request said it would send (part of it got lost). */
function cutShort(request: Request, received: number): boolean {
  const declared = Number(request.headers.get('content-length'));
  return Number.isFinite(declared) && declared > received;
}

/**
 * Upload a file for this server (multipart form, field `file`) and get back
 * the public URL to put in the field. The form's `kind` says what's wanted:
 *
 * - none or `image`: a PNG, JPEG, GIF or WebP image
 * - `audio`: a short MP3, OGG or WAV sound (the Bonk overlay)
 * - `sound`: an alert's MP3, OGG or WAV; `music`: a Raid Party track
 * - `video`: a WebM video; `visual`: an image or a WebM video
 *
 * The file's type is read from its bytes, so an image field can never end up
 * with a sound and the other way round. Only server managers can upload, and
 * the bot must be in the server. Each group (images, sounds, music, videos)
 * has its own size limit and count per server, and everything a server
 * uploads shares one cap. The body is never read past the biggest allowed
 * file, and each person may only upload so much an hour and a day, under a
 * cap on everything uploaded to this bot.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id: guildId } = await params;

  let userId: string;
  try {
    const session = await requireSession();
    await assertCanManage(session, guildId);
    userId = session.user.id;
  } catch (err) {
    return authFailure(err);
  }

  // The asset row points at the server's Guild row. Only the bot creates
  // those; ensureGuildRow refuses rather than inventing one.
  try {
    await ensureGuildRow(guildId);
  } catch (err) {
    if (err instanceof Error && err.message === BOT_NOT_IN_GUILD) {
      return fail(403, BOT_NOT_IN_SERVER);
    }
    return fail(503, UPLOADS_PAUSED);
  }

  // Count the upload against this person's hourly allowance (and check the
  // day's bytes aren't already used up) BEFORE reading the body, so someone
  // over their limit can't make the server read megabytes for nothing. Every
  // refusal after this gives the allowance back.
  const now = Date.now();
  const store = getRedis();
  const [perHour, perDay] = uploadAllowances(userId, 0);
  if (!perHour || !perDay) return fail(503, UPLOADS_PAUSED);
  const upfront: Allowance[] = [perHour, { ...perDay, amount: 0 }];
  let usedUp: number | null;
  try {
    usedUp = await withTimeout(takeAllowances(store, upfront, now), REDIS_TIMEOUT_MS);
  } catch {
    return fail(503, UPLOADS_PAUSED);
  }
  if (usedUp !== null) return fail(429, usedUp === 0 ? TOO_MANY_THIS_HOUR : TOO_MUCH_TODAY);

  let taken: Allowance[] = [perHour];
  const refuse = async (status: number, error: string): Promise<Response> => {
    await giveBackAllowances(store, taken, now).catch(() => undefined);
    return fail(status, error);
  };

  // Never hold more than the biggest allowed file (plus the form around it) in memory.
  const body = await readLimitedBody(request, MAX_BODY_BYTES).catch(() => null);
  if (!body) return refuse(400, UNREADABLE);
  if (!body.ok) return refuse(413, bodyTooBig(request));
  // Part of it went missing on the way. Checked before the form is read: what's
  // left can still look like a form, only without its file.
  if (cutShort(request, body.bytes.length)) return refuse(400, INCOMPLETE);

  let file: File | null = null;
  let kind = IMAGE;
  try {
    const form = await new Response(body.bytes, {
      headers: { 'Content-Type': request.headers.get('content-type') ?? '' },
    }).formData();
    const value = form.get('file');
    file = value instanceof File ? value : null;
    kind = uploadKind(form.get('kind'));
  } catch {
    return refuse(400, UNREADABLE);
  }
  if (!file || file.size === 0) return refuse(400, kind.choose);
  if (file.size > kind.maxBytes) {
    return refuse(
      413,
      `That ${kind.noun} is ${formatBytesOver(file.size, kind.maxBytes)}. The limit is ${formatBytes(kind.maxBytes)}; ${kind.tooBigHint} and try again.`,
    );
  }

  const data = new Uint8Array(await file.arrayBuffer());
  const type = kind.sniff(data);
  if (!type) return refuse(415, kind.wrongType);

  // A picture or video upload takes either, each with its own limit.
  const bucket = bucketFor(type, data.length);
  if (data.length > bucket.maxBytes) {
    return refuse(
      413,
      `That ${bucket.noun} is ${formatBytesOver(data.length, bucket.maxBytes)}. The limit is ${formatBytes(bucket.maxBytes)}; ${bucket.tooBigHint} and try again.`,
    );
  }

  if (bucket.swept) await sweepUnusedMedia(guildId);

  const [usage, sameKind, everything] = await Promise.all([
    prisma.mediaAsset.aggregate({ where: { guildId }, _sum: { byteSize: true } }),
    prisma.mediaAsset.count({ where: { guildId, ...bucket.where } }),
    prisma.mediaAsset.aggregate({ _sum: { byteSize: true } }),
  ]).catch(() => [null, null, null] as const);
  if (!usage || sameKind === null || !everything) return refuse(503, UPLOADS_PAUSED);
  // Uploads share the database's disk with everything else on the server.
  if ((everything._sum.byteSize ?? 0) + data.length > mediaMaxTotalBytes()) {
    return refuse(507, 'Uploads are full on this bot right now. Ask the bot’s owner to make room.');
  }
  if (sameKind >= bucket.maxCount) {
    return refuse(
      409,
      `This server already has ${bucket.maxCount} uploaded ${bucket.plural}, the most it can hold.`,
    );
  }
  if ((usage._sum.byteSize ?? 0) + data.length > MEDIA_MAX_TOTAL_BYTES_PER_GUILD) {
    return refuse(
      409,
      `This server’s uploads would go over ${formatBytes(MEDIA_MAX_TOTAL_BYTES_PER_GUILD)}.`,
    );
  }

  // The day's bytes, now that the size is known.
  const bytesToday: Allowance = { ...perDay, amount: data.length };
  try {
    usedUp = await withTimeout(takeAllowances(store, [bytesToday], now), REDIS_TIMEOUT_MS);
  } catch {
    return refuse(503, UPLOADS_PAUSED);
  }
  if (usedUp !== null) return refuse(429, TOO_MUCH_TODAY);
  taken = [perHour, bytesToday];

  let asset: { id: string };
  try {
    asset = await prisma.mediaAsset.create({
      data: { guildId, contentType: type, byteSize: data.length, data, uploadedBy: userId },
      select: { id: true },
    });
  } catch {
    // Nothing was stored, so nothing counts against this person.
    return refuse(503, 'That upload couldn’t be saved. Try again in a minute.');
  }
  return Response.json({
    ok: true,
    url: `${publicBase(request)}${mediaPath(asset.id, type)}`,
  });
}

/**
 * Sounds, music and videos get tried out and thrown away, so unused ones are
 * cleared after a day: long enough for an editor left open unsaved, short
 * enough that tries don't hold the server's storage for long.
 */
const UNUSED_MEDIA_GRACE_MS = 24 * 60 * 60_000;

/**
 * Delete this server's uploaded sounds, music and videos that no saved
 * setting uses any more: not Bonk's sounds, not a stream alert's sound or
 * video, not a raid party track, not anything any module stores. Every module
 * config row of the server is searched for /media/<id> addresses, so a module
 * added later is safe without changes here. Only files over a day old go,
 * so one uploaded (or removed) in an editor that hasn't been saved yet is left
 * alone, and saving refuses a new sound, song or video that is no longer
 * stored here (lib/media-references.ts). Images are never swept. If the configs can't be read nothing is
 * deleted, and this never fails the upload.
 */
async function sweepUnusedMedia(guildId: string): Promise<void> {
  try {
    const rows = await prisma.guildModuleConfig.findMany({
      where: { guildId },
      select: { config: true },
    });
    const used = new Set<string>();
    // The whole row as one string: every /media/ address in it, at any depth,
    // with no node or depth limit that could let a used file slip through.
    for (const row of rows) referencedMediaIds(JSON.stringify(row.config ?? null), used);
    await prisma.mediaAsset.deleteMany({
      where: {
        guildId,
        contentType: { in: [...AUDIO_TYPES, ...VIDEO_TYPES] },
        id: { notIn: [...used] },
        createdAt: { lt: new Date(Date.now() - UNUSED_MEDIA_GRACE_MS) },
      },
    });
  } catch {
    // Housekeeping only.
  }
}
