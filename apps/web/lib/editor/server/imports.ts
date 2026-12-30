import { prisma, type Prisma } from '@refx/database';
import {
  BufferSource,
  Conversion,
  CustomPathedSource,
  FilePathTarget,
  HLS_FORMATS,
  Input,
  Mp4OutputFormat,
  Output,
} from 'mediabunny';
import { z } from 'zod';
import { writeAuditLog } from '../../audit';
import { ensureGuildRow } from '../../guild-row';
import {
  ASSET_NAME_MAX,
  clock,
  idSchema,
  newId,
  TAKE_MAX,
  TAKE_MAX_BYTES,
  TAKE_MIN,
  TICKS,
  WHOLE,
  type PartImport,
} from '../model';
import { EditorError, notFound } from './access';
import { assertDiskSpace, filePath, removeFile, renameFile } from './disk';
import { listOf, openVod, piecesFor, type Piece } from './playback';
import { probeVideo } from './probe';
import { asAsset, assertRoom, parse, reserve, vodData } from './store';
import { twitchAccount, vodOf } from './twitch';

/**
 * Bringing in a part of a past stream: the pieces it is made of are copied into
 * one MP4, exactly as they are. It goes on by itself once asked for. After a
 * restart, the next look at it starts it again.
 */

type Row = Prisma.EditorImportGetPayload<object>;
interface Shared {
  /** How far each one is, 0 to 1. */
  going: Map<string, number>;
  /** One at a time: the server has a stream to look after as well. */
  turn: Promise<unknown>;
}

// One list for the whole server, however its routes are bundled.
const KEY = Symbol.for('refx:editor-imports');
const shared = ((globalThis as Record<symbol, unknown>)[KEY] ??= {
  going: new Map(),
  turn: Promise.resolve(),
}) as Shared;

const MOST_AT_ONCE = 10;
/** Bytes a second at most, so the bot, the alerts and the other sites never notice. */
const PACE = 12 * 1024 ** 2;
const PIECE_MAX_BYTES = 64 * 1024 ** 2;
const PIECE_FOR = 60_000;
const TRIES = 4;
/** One that is in stays in, whatever an older look at it goes on to do. */
const notDone = (id: string) => ({ id, state: { not: 'done' } });

const MUTED = 'Twitch muted some of the sound in it, usually because of music.';
const FAILED =
  'This part couldn’t be fetched from Twitch. Try again, or download the whole stream on Twitch and use the file.';

const asImport = (row: Row, asset: PartImport['asset'] = null): PartImport => ({
  id: row.id,
  vod: {
    id: row.vodId,
    title: row.vodTitle,
    at: row.vodAt.toISOString(),
    from: row.from,
  },
  length: row.length,
  title: row.title,
  state: row.state as PartImport['state'],
  done: shared.going.get(row.id) ?? 0,
  message: row.message,
  asset,
});

const importSchema = z
  .object({
    // The browser picks it, so asking again after a lost answer can't bring it in twice.
    id: idSchema.max(32),
    vod: z.string().regex(/^\d{1,20}$/),
    from: z.number().int().min(0),
    length: z.number().int().min(TAKE_MIN).max(TAKE_MAX),
  })
  .strict();

/** "1:02:30 · Spooky swamp night": the time first, because long titles get cut off. */
export const nameOf = (title: string, from: number): string =>
  `${clock(from * TICKS)} · ${title}`.slice(0, ASSET_NAME_MAX).trim();

const lengthOf = (pieces: Piece[]) => pieces.reduce((sum, piece) => sum + piece.length, 0);

async function find(vodId: string, from: number, length: number) {
  const { pieces, rate } = await openVod(vodId);
  const picked = piecesFor(pieces, from, from + length);
  const last = picked.at(-1);
  if (!last || last.from + last.length < from + length - 1) {
    throw new EditorError(400, 'That part goes past the end of the stream.');
  }
  // The rate is the most it can be, so this is on the safe side.
  const bytes = Math.ceil(lengthOf(picked) * rate);
  await assertDiskSpace(bytes);
  await assertRoom(bytes);
  return picked;
}

export async function startImport(
  guildId: string,
  userId: string,
  body: unknown,
): Promise<PartImport> {
  const { id, vod: vodId, from, length } = parse(importSchema, body);
  const had = await prisma.editorImport.findUnique({ where: { id } });
  if (had?.guildId === guildId) return getImport(guildId, id);
  if (shared.going.size >= MOST_AT_ONCE) {
    throw new EditorError(429, 'A lot of parts are still coming in. Wait for one to finish first.');
  }
  const vod = await vodOf(await twitchAccount(guildId), vodId);
  // What is wrong with it is better heard now than from a list later.
  await find(vodId, from, length);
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
      title: nameOf(vod.title, from),
      state: 'waiting',
      createdBy: userId,
    },
  });
  await writeAuditLog({
    guildId,
    userId,
    action: 'editor.twitch.import',
    module: 'TWITCH_CHAT',
    after: { vod: vodId, from, length },
  }).catch(() => undefined);
  goOn(row);
  return asImport(row);
}

const note = (err: unknown) =>
  console.error('[editor] twitch import:', err instanceof Error ? err.message : 'failed');

const fail = (id: string, message: string) =>
  prisma.editorImport.updateMany({ where: notDone(id), data: { state: 'failed', message } });

/** Brings it in when it is its turn, unless that is already going on. */
function goOn(row: Row): void {
  if (shared.going.has(row.id)) return;
  shared.going.set(row.id, 0);
  shared.turn = shared.turn
    .then(() => bringIn(row))
    .catch(async (err: unknown) => {
      if (!(err instanceof EditorError)) note(err);
      await fail(row.id, err instanceof EditorError ? err.message : FAILED).catch(() => undefined);
    })
    .finally(() => shared.going.delete(row.id));
}

/** Whether it is still wanted: it may have been taken off the list meanwhile. */
const wanted = async (id: string) =>
  (await prisma.editorImport.count({ where: { id, state: { in: ['waiting', 'saving'] } } })) > 0;

async function bringIn(row: Row): Promise<void> {
  if (!(await wanted(row.id))) return;
  await prisma.editorImport.updateMany({ where: notDone(row.id), data: { state: 'saving' } });
  const pieces = await find(row.vodId, row.from, row.length);
  // Always the same name until it is whole: after a restart it is written over, not left behind.
  const half = `half${row.id}`;
  const file = newId();
  try {
    const size = await copy(pieces, half, row.id);
    if (size === null) return await removeFile(half);
    const meta = await probeVideo(half);
    if (!meta) throw new Error('the copy can’t be read');
    // A stream whose clock starts over without saying so would come in with a hole.
    const expected = lengthOf(pieces);
    if (Math.abs(meta.duration - expected) > 3) {
      throw new Error(`the copy is ${meta.duration.toFixed(1)} s long, not ${expected.toFixed(1)}`);
    }
    await renameFile(half, file);
    // Whole pieces came in, so it begins a little before the part that was picked.
    const begins = pieces[0]!.from;
    const pick = { from: Math.max(0, row.from - begins), length: row.length };
    const make = async (db: Prisma.TransactionClient) => {
      const asset = newId();
      const { count } = await db.editorImport.updateMany({
        where: notDone(row.id),
        data: {
          state: 'done',
          assetId: asset,
          message: pieces.some((piece) => piece.muted) ? MUTED : null,
        },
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
          meta: { ...meta, pick },
          stored: 'whole',
          createdBy: row.createdBy,
          ...vodData({
            id: row.vodId,
            title: row.vodTitle,
            at: row.vodAt.toISOString(),
            from: begins,
          }),
          files: {
            create: { id: file, cell: WHOLE, size, received: size, contentType: 'video/mp4' },
          },
        },
        include: { files: true },
      });
    };
    await reserve(size, make, true);
  } catch (err) {
    await Promise.all([half, file].map(removeFile));
    throw err;
  }
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** One piece of the stream. Nothing goes along that says who asks. */
async function fetchPiece(url: string): Promise<Uint8Array> {
  for (let tries = 1; ; tries++) {
    try {
      const res = await fetch(url, {
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(PIECE_FOR),
      });
      if (!res.ok) throw new Error(`a piece of the stream answered ${res.status}`);
      if (Number(res.headers.get('content-length') ?? 0) > PIECE_MAX_BYTES) {
        throw new EditorError(413, 'This stream is too big to bring in.');
      }
      return new Uint8Array(await res.arrayBuffer());
    } catch (err) {
      if (err instanceof EditorError || tries >= TRIES) throw err;
      await wait(1000 * tries);
    }
  }
}

/**
 * Copies the pieces into one MP4 on the disk and gives back its size; null when
 * it isn't wanted any more. A few pieces are in memory at a time, never all.
 */
async function copy(pieces: Piece[], file: string, id: string): Promise<number | null> {
  const list = new TextEncoder().encode(listOf(pieces));
  const near = new Map<string, Promise<Uint8Array>>();
  let got = 0;
  let bytes = 0;
  let trouble: unknown = null;
  let dropped = false;

  const load = async (url: string): Promise<Uint8Array> => {
    const began = Date.now();
    if (!(await wanted(id))) {
      dropped = true;
      throw new Error('not wanted any more');
    }
    await assertDiskSpace(0);
    const data = await fetchPiece(url);
    bytes += data.length;
    if (bytes > TAKE_MAX_BYTES)
      throw new EditorError(413, 'This part is too big. Pick a shorter one.');
    got++;
    shared.going.set(id, Math.min(0.99, got / pieces.length));
    await wait(Math.max(0, (data.length / PACE) * 1000 - (Date.now() - began)));
    return data;
  };
  const read = (path: string): Promise<Uint8Array> => {
    let data = near.get(path);
    if (!data) {
      data = load(path);
      data.catch((err: unknown) => (trouble ??= err));
      near.set(path, data);
      // Picture and sound are read side by side, so the last few are asked for twice.
      const [oldest] = near.keys();
      if (near.size > 3 && oldest) near.delete(oldest);
    }
    return data;
  };

  const input = new Input({
    formats: HLS_FORMATS,
    source: new CustomPathedSource(
      'list.m3u8',
      async ({ path }) => new BufferSource(path === 'list.m3u8' ? list : await read(path)),
    ),
  });
  const target = new FilePathTarget(filePath(file));
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: false }), target });
  let size = 0;
  target.on('write', ({ end }) => (size = Math.max(size, end)));
  try {
    const work = await Conversion.init({ input, output });
    if (!work.isValid) throw new Error('Twitch’s pieces can’t be copied');
    await work.execute();
    return size;
  } catch (err) {
    await output.cancel().catch(() => undefined);
    if (dropped) return null;
    throw trouble ?? err;
  } finally {
    input.dispose();
  }
}

async function rowOf(guildId: string, id: string): Promise<Row> {
  const row = await prisma.editorImport.findFirst({ where: { id, guildId } });
  if (!row) throw notFound();
  return row;
}

/** How an import is doing. One that was cut off by a restart starts again. */
export async function getImport(guildId: string, id: string): Promise<PartImport> {
  const row = await rowOf(guildId, id);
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

export async function retryImport(guildId: string, id: string): Promise<PartImport> {
  const row = await rowOf(guildId, id);
  if (row.state !== 'failed') return getImport(guildId, id);
  await twitchAccount(guildId);
  const again = await prisma.editorImport.update({
    where: { id },
    data: { state: 'waiting', message: null },
  });
  goOn(again);
  return asImport(again);
}

/**
 * Takes one off the list. One that is coming in stops at its next piece; one
 * that came in just before that is given back.
 */
export async function dropImport(guildId: string, id: string): Promise<PartImport | null> {
  const { count } = await prisma.editorImport.deleteMany({ where: { ...notDone(id), guildId } });
  return count ? null : getImport(guildId, id).catch(() => null);
}

/** What is still coming in, or didn't. */
export async function openImports(guildId: string): Promise<PartImport[]> {
  const rows = await prisma.editorImport.findMany({
    where: { guildId, state: { not: 'done' } },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });
  return rows.map((row) => asImport(row));
}
