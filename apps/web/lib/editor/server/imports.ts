import { prisma, type Prisma } from '@refx/database';
import { z } from 'zod';
import { writeAuditLog } from '../../audit';
import { ensureGuildRow } from '../../guild-row';
import {
  CLIP_MAX,
  CLIP_MIN,
  CLIP_TITLE_MAX,
  idSchema,
  newId,
  WHOLE,
  WHOLE_MAX_BYTES,
  type ClipImport,
} from '../model';
import { SNIFF_BYTES, sniffMedia } from '../sniff';
import { EditorError, notFound } from './access';
import { assertDiskSpace, readStart, removeFile, writeAt } from './disk';
import { probeVideo } from './probe';
import { asAsset, assertRoom, parse, reserve, text, vodData } from './store';
import { clipDownload, makeClip, twitchAccount, TwitchRefusal, vodOf } from './twitch';

/**
 * Bringing in a part of a past stream: Twitch makes a clip of it, and that is
 * saved here. It goes on by itself once asked for. After a restart, the next
 * look at it goes on where it was, with the clip that was already made.
 */

type Row = Prisma.EditorImportGetPayload<object>;
interface Going {
  got: number;
  size: number;
}

// One list for the whole server, however its routes are bundled.
const KEY = Symbol.for('refx:editor-imports');
const going = ((globalThis as Record<symbol, unknown>)[KEY] ??= new Map()) as Map<string, Going>;

const LOOK_EVERY = 3000;
/** Twitch says a clip is ready in seconds; long parts may take a minute or two. */
const WAIT_FOR = 4 * 60_000;
const DOWNLOAD_FOR = 5 * 60_000;
/** Asking takes seconds. After this, nobody is waiting for the answer any more. */
const ASK_FOR = 90_000;
const MOST_AT_ONCE = 5;
/** How big one is isn't known beforehand; a minute of 1080p60 takes less than this. */
const ROOM_FOR_A_CLIP = 150 * 1024 ** 2;
/** One that is in stays in, whatever an older look at it goes on to do. */
const notDone = (id: string) => ({ id, state: { not: 'done' } });

const UNSURE =
  'Twitch didn’t answer, so it may have made the clip or not. Look at your clips on Twitch before you try again.';

const asImport = (row: Row, asset: ClipImport['asset'] = null): ClipImport => {
  const now = going.get(row.id);
  return {
    id: row.id,
    vod: {
      id: row.vodId,
      title: row.vodTitle,
      at: row.vodAt.toISOString(),
      from: row.from,
    },
    length: row.length,
    title: row.title,
    state: row.state as ClipImport['state'],
    done: now?.size ? Math.min(1, now.got / now.size) : 0,
    message: row.message,
    clip: row.clipId,
    asset,
  };
};

const importSchema = z
  .object({
    // The browser picks it, so asking again after a lost answer can't make a second clip.
    id: idSchema,
    vod: z.string().regex(/^\d{1,20}$/),
    from: z.number().int().min(0),
    length: z.number().int().min(CLIP_MIN).max(CLIP_MAX),
    title: text(CLIP_TITLE_MAX),
  })
  .strict();

/** What Twitch refused, in words. */
function refused({ status, message }: TwitchRefusal): string {
  if (status === 404) return 'Twitch doesn’t have this stream any more.';
  if (status === 403) {
    return `Twitch doesn’t let the editor make clips on this channel${message ? ` (“${message}”)` : ''}. Check that clips are switched on in your Twitch settings.`;
  }
  return `Twitch didn’t take this part${message ? `: “${message}”` : ''}. Try another name or another part.`;
}

export async function startImport(
  guildId: string,
  userId: string,
  body: unknown,
): Promise<ClipImport> {
  const { id, vod: vodId, from, length, title } = parse(importSchema, body);
  const had = await prisma.editorImport.findUnique({ where: { id } });
  if (had?.guildId === guildId) return getImport(guildId, id);
  if ([...going.keys()].length >= MOST_AT_ONCE) {
    throw new EditorError(429, 'A few parts are still coming in. Wait for one to finish first.');
  }
  const account = await twitchAccount(guildId);
  const vod = await vodOf(account, vodId);
  if (from + length > vod.seconds) {
    throw new EditorError(400, 'That part goes past the end of the stream.');
  }
  // Before there is a public clip that couldn't be saved.
  await assertDiskSpace(ROOM_FOR_A_CLIP);
  await assertRoom(ROOM_FOR_A_CLIP);
  await ensureGuildRow(guildId);
  const row = await prisma.editorImport.create({
    data: {
      id,
      guildId,
      vodId,
      vodTitle: vod.title,
      vodAt: new Date(vod.at),
      from,
      length,
      title,
      state: 'asking',
      createdBy: userId,
    },
  });
  try {
    const clipId = await makeClip(account, { vodId, from, length, title });
    const made = await prisma.editorImport.update({
      where: { id },
      data: { clipId, state: 'waiting' },
    });
    await writeAuditLog({
      guildId,
      userId,
      action: 'editor.twitch.clip',
      module: 'TWITCH_CHAT',
      after: { clip: clipId, title, vod: vodId, from, length },
    }).catch(() => undefined);
    goOn(made);
    return asImport(made);
  } catch (err) {
    const message = err instanceof TwitchRefusal ? refused(err) : UNSURE;
    if (!(err instanceof TwitchRefusal)) note(err);
    return asImport(await fail(row.id, message));
  }
}

const note = (err: unknown) =>
  console.error('[editor] twitch import:', err instanceof Error ? err.message : 'failed');

async function fail(id: string, message: string): Promise<Row> {
  await prisma.editorImport.updateMany({ where: notDone(id), data: { state: 'failed', message } });
  const row = await prisma.editorImport.findUnique({ where: { id } });
  if (!row) throw notFound();
  return row;
}

/** Waits for the clip and saves it, unless that is already going on. */
function goOn(row: Row): void {
  if (going.has(row.id) || !row.clipId) return;
  going.set(row.id, { got: 0, size: 0 });
  void bringIn(row, row.clipId)
    .catch(async (err: unknown) => {
      if (!(err instanceof EditorError)) note(err);
      const message =
        err instanceof EditorError
          ? err.message
          : 'The clip couldn’t be saved. It is on your channel, so you can try again.';
      await fail(row.id, message).catch(() => undefined);
    })
    .finally(() => going.delete(row.id));
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function bringIn(row: Row, clipId: string): Promise<void> {
  const until = Date.now() + WAIT_FOR;
  let url: string | null = null;
  for (let bad = 0; !url;) {
    // Taken off the list meanwhile.
    if (!(await prisma.editorImport.count({ where: notDone(row.id) }))) return;
    try {
      url = await clipDownload(await twitchAccount(row.guildId), clipId);
      bad = 0;
    } catch (err) {
      if (err instanceof TwitchRefusal && err.status !== 404) {
        throw new EditorError(502, refused(err));
      }
      if (++bad >= 5) throw err instanceof TwitchRefusal ? new EditorError(502, refused(err)) : err;
    }
    if (url) break;
    if (Date.now() > until) {
      throw new EditorError(
        504,
        'Twitch didn’t have the clip ready in time. Try again in a few minutes; that won’t make a second clip.',
      );
    }
    await wait(LOOK_EVERY);
  }
  await prisma.editorImport.updateMany({ where: notDone(row.id), data: { state: 'saving' } });
  const file = newId();
  try {
    await download(url, file, row.id);
    const size = going.get(row.id)?.got ?? 0;
    const type = sniffMedia(await readStart(file, SNIFF_BYTES));
    const meta = type?.kinds.includes('video') ? await probeVideo(file) : null;
    if (!type || !meta)
      throw new EditorError(415, 'What Twitch sent isn’t a video the editor can use.');
    await reserve(size, async (db) => {
      const asset = newId();
      const { count } = await db.editorImport.updateMany({
        where: notDone(row.id),
        data: { state: 'done', assetId: asset, message: null },
      });
      // Taken off the list while it came in, or it was in already.
      if (!count) throw notFound();
      return db.editorAsset.create({
        data: {
          id: asset,
          guildId: row.guildId,
          kind: 'video',
          name: row.title,
          size,
          meta: { ...meta },
          stored: 'whole',
          createdBy: row.createdBy,
          ...vodData({
            id: row.vodId,
            title: row.vodTitle,
            at: row.vodAt.toISOString(),
            from: row.from,
          }),
          files: {
            create: { id: file, cell: WHOLE, size, received: size, contentType: type.type },
          },
        },
        include: { files: true },
      });
    });
  } catch (err) {
    await removeFile(file);
    throw err;
  }
}

/** Straight to the disk. No token goes along: the address alone is enough for Twitch. */
async function download(url: string, file: string, id: string): Promise<void> {
  const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(DOWNLOAD_FOR) });
  if (!res.ok || !res.body) throw new Error(`the clip's address answered ${res.status}`);
  const size = Number(res.headers.get('content-length') ?? 0);
  if (size > WHOLE_MAX_BYTES) throw new EditorError(413, 'This clip is too big to save.');
  await assertDiskSpace(size || WHOLE_MAX_BYTES);
  const now: Going = { got: 0, size };
  going.set(id, now);
  const counted = async function* (body: AsyncIterable<Uint8Array>) {
    for await (const chunk of body) {
      yield chunk;
      now.got += chunk.length;
    }
  };
  const body = res.body as unknown as AsyncIterable<Uint8Array>;
  await writeAt(file, 0, counted(body), size || WHOLE_MAX_BYTES);
  if (size && now.got !== size) throw new Error('part of the clip didn’t arrive');
}

async function rowOf(guildId: string, id: string): Promise<Row> {
  const row = await prisma.editorImport.findFirst({ where: { id, guildId } });
  if (!row) throw notFound();
  return row;
}

/** How an import is doing. One that was cut off by a restart goes on. */
export async function getImport(guildId: string, id: string): Promise<ClipImport> {
  let row = await rowOf(guildId, id);
  if (row.state === 'asking' && Date.now() - row.createdAt.getTime() > ASK_FOR) {
    row = await fail(id, UNSURE);
  }
  if (row.state === 'waiting' || row.state === 'saving') goOn(row);
  const asset =
    row.state === 'done' && row.assetId
      ? await prisma.editorAsset.findFirst({
          where: { id: row.assetId, guildId },
          include: { files: true },
        })
      : null;
  return asImport(row, asset && asAsset(asset));
}

/** Tries again with the clip that is already on the channel. */
export async function retryImport(guildId: string, id: string): Promise<ClipImport> {
  const row = await rowOf(guildId, id);
  if (row.state !== 'failed') return getImport(guildId, id);
  if (!row.clipId) throw new EditorError(409, 'There is no clip to go on with.');
  await twitchAccount(guildId);
  const again = await prisma.editorImport.update({
    where: { id },
    data: { state: 'waiting', message: null },
  });
  goOn(again);
  return asImport(again);
}

/** Takes one off the list. A clip that was made stays on the channel. */
export async function dropImport(guildId: string, id: string): Promise<void> {
  await prisma.editorImport.deleteMany({ where: { id, guildId } });
}

/** What is still coming in, or didn't. */
export async function openImports(guildId: string): Promise<ClipImport[]> {
  const rows = await prisma.editorImport.findMany({
    where: { guildId, state: { not: 'done' } },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });
  return rows.map((row) => asImport(row));
}
