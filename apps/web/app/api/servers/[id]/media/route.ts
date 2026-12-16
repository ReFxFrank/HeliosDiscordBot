import { prisma } from '@refx/database';
import {
  formatBytes,
  MEDIA_AUDIO_MAX_BYTES,
  MEDIA_AUDIO_MAX_PER_GUILD,
  MEDIA_AUDIO_TYPES,
  MEDIA_MAX_BYTES,
  MEDIA_TYPES,
  parseMediaFileName,
  MEDIA_MAX_PER_GUILD,
  MEDIA_MAX_TOTAL_BYTES_PER_GUILD,
  mediaPath,
  sniffAudioType,
  sniffImageType,
  type MediaAudioType,
  type MediaType,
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

/** What one kind of upload accepts, and how it's described to the user. */
interface UploadKind {
  maxBytes: number;
  /** How many of this kind a server may keep, and the stored types that count. */
  maxCount: number;
  types: string[];
  /** The stored type from the file's first bytes, or null when it isn't one this kind takes. */
  sniff: (bytes: Uint8Array) => MediaType | MediaAudioType | null;
  noun: string;
  choose: string;
  tooBigHint: string;
  wrongType: string;
}

const IMAGE: UploadKind = {
  maxBytes: MEDIA_MAX_BYTES,
  maxCount: MEDIA_MAX_PER_GUILD,
  types: Object.keys(MEDIA_TYPES),
  sniff: sniffImageType,
  noun: 'image',
  choose: 'Choose an image to upload.',
  tooBigHint: 'save it smaller',
  wrongType: 'Only PNG, JPEG, GIF and WebP images can be uploaded.',
};

const AUDIO: UploadKind = {
  maxBytes: MEDIA_AUDIO_MAX_BYTES,
  maxCount: MEDIA_AUDIO_MAX_PER_GUILD,
  types: Object.keys(MEDIA_AUDIO_TYPES),
  sniff: sniffAudioType,
  noun: 'sound',
  choose: 'Choose a sound to upload.',
  tooBigHint: 'trim it or save it as an MP3',
  wrongType: 'Only MP3, OGG and WAV sounds can be uploaded.',
};

/**
 * Upload an image for this server (multipart form, field `file`), or a short
 * sound with `kind=audio` (the Bonk overlay's hit sounds). Returns the public
 * URL to put in the field. Only server managers can upload, the file must
 * really be a PNG, JPEG, GIF or WebP (or, for a sound, an MP3, OGG or WAV),
 * and each server has a cap shared by images and sounds. Without `kind=audio`
 * only images are accepted, so an image field can never end up with a sound.
 * The bot must be in the server, the body is never read past the biggest
 * allowed file, and each person may only upload so much an hour and a day,
 * under a cap on everything uploaded to this bot.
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
  if (!body) return refuse(400, "That upload couldn't be read. Try choosing the file again.");
  if (!body.ok) {
    return refuse(
      413,
      `That file is too big. Images can be up to ${formatBytes(MEDIA_MAX_BYTES)} and sounds up to ${formatBytes(MEDIA_AUDIO_MAX_BYTES)}.`,
    );
  }

  let file: File | null = null;
  let kind = IMAGE;
  try {
    const form = await new Response(body.bytes, {
      headers: { 'Content-Type': request.headers.get('content-type') ?? '' },
    }).formData();
    const value = form.get('file');
    file = value instanceof File ? value : null;
    if (form.get('kind') === 'audio') kind = AUDIO;
  } catch {
    return refuse(400, "That upload couldn't be read. Try choosing the file again.");
  }
  if (!file || file.size === 0) return refuse(400, kind.choose);
  if (file.size > kind.maxBytes) {
    return refuse(
      413,
      `That ${kind.noun} is ${formatBytes(file.size)}. The limit is ${formatBytes(kind.maxBytes)}; ${kind.tooBigHint} and try again.`,
    );
  }

  const data = new Uint8Array(await file.arrayBuffer());
  const type = kind.sniff(data);
  if (!type) return refuse(415, kind.wrongType);

  if (kind === AUDIO) await sweepUnusedSounds(guildId);

  const [usage, sameKind, everything] = await Promise.all([
    prisma.mediaAsset.aggregate({ where: { guildId }, _sum: { byteSize: true } }),
    prisma.mediaAsset.count({ where: { guildId, contentType: { in: kind.types } } }),
    prisma.mediaAsset.aggregate({ _sum: { byteSize: true } }),
  ]).catch(() => [null, null, null] as const);
  if (!usage || sameKind === null || !everything) return refuse(503, UPLOADS_PAUSED);
  // Uploads share the database's disk with everything else on the server.
  if ((everything._sum.byteSize ?? 0) + data.length > mediaMaxTotalBytes()) {
    return refuse(507, 'Uploads are full on this bot right now. Ask the bot’s owner to make room.');
  }
  if (sameKind >= kind.maxCount) {
    return refuse(
      409,
      `This server already has ${kind.maxCount} uploaded ${kind.noun}s, the most it can hold.`,
    );
  }
  if ((usage._sum.byteSize ?? 0) + data.length > MEDIA_MAX_TOTAL_BYTES_PER_GUILD) {
    return refuse(
      409,
      `This server's uploads would go over ${formatBytes(MEDIA_MAX_TOTAL_BYTES_PER_GUILD)}.`,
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

/** Sounds get tried out and thrown away, so unused ones are cleared after a while. */
const UNUSED_SOUND_GRACE_MS = 60 * 60_000;

/**
 * Delete this server's uploaded sounds that the saved Bonk settings no longer
 * use. Only ones over an hour old, so a sound uploaded (or removed) in an
 * editor that hasn't been saved yet is left alone. Never fails the upload.
 */
async function sweepUnusedSounds(guildId: string): Promise<void> {
  try {
    const row = await prisma.guildModuleConfig.findUnique({
      where: { guildId_module: { guildId, module: 'TWITCH_CHAT' } },
      select: { config: true },
    });
    const sounds = (row?.config as { bonk?: { sounds?: unknown } } | null)?.bonk?.sounds;
    const used = (Array.isArray(sounds) ? sounds : [])
      .map((sound) => (sound as { url?: unknown } | null)?.url)
      .filter((url): url is string => typeof url === 'string')
      .map((url) => parseMediaFileName(url.split('/').pop() ?? ''))
      .filter((id): id is string => id !== null);
    await prisma.mediaAsset.deleteMany({
      where: {
        guildId,
        contentType: { in: Object.keys(MEDIA_AUDIO_TYPES) },
        id: { notIn: used },
        createdAt: { lt: new Date(Date.now() - UNUSED_SOUND_GRACE_MS) },
      },
    });
  } catch {
    // Housekeeping only.
  }
}
