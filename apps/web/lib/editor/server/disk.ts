import { mkdir, open, readdir, rename, stat, statfs, unlink } from 'node:fs/promises';
import path from 'node:path';
import { parseByteRange } from '../../byte-range';
import { EditorError } from './access';

/**
 * The editor's private folder: a Docker volume of its own, never served as it
 * is. Files are named by their id, so nothing from outside ends up in a path.
 */

const GB = 1024 ** 3;
const gb = (raw: string | undefined, fallback: number) => {
  const n = Number(raw);
  return (raw && Number.isFinite(n) && n >= 0 ? n : fallback) * GB;
};
/** The most the editor's files may take together. */
export const maxBytes = () => gb(process.env.EDITOR_MAX_GB, 25);
/** Uploads stop when the server's disk has less than this left: a full one takes the bot down. */
const minFreeBytes = () => gb(process.env.EDITOR_MIN_FREE_GB, 15);

function dir(): string {
  const set = process.env.EDITOR_FILES_DIR;
  if (!set) throw new EditorError(503, 'This server has no place for the editor’s files yet.');
  return set;
}

export function filePath(id: string): string {
  if (!/^[a-z0-9]{6,40}$/.test(id)) throw new EditorError(404, 'That isn’t here any more.');
  return path.join(dir(), id);
}

/** Refuses when the server's disk would get too full. */
export async function assertDiskSpace(bytes: number): Promise<void> {
  await mkdir(dir(), { recursive: true });
  const disk = await statfs(dir());
  if (disk.bavail * disk.bsize - bytes < minFreeBytes()) {
    throw new EditorError(507, 'The server’s disk is nearly full, so uploads are paused.');
  }
}

/**
 * Writes a request's body into a file from `at` on, straight to the disk.
 * Gives back how many bytes came; never more than `most`.
 */
export async function writeAt(
  id: string,
  at: number,
  body: AsyncIterable<Uint8Array>,
  most: number,
): Promise<number> {
  const file = await open(filePath(id), at === 0 ? 'w' : 'r+');
  let written = 0;
  try {
    for await (const chunk of body) {
      if (written + chunk.length > most)
        throw new EditorError(413, 'That is more than was announced.');
      await file.write(chunk, 0, chunk.length, at + written);
      written += chunk.length;
    }
  } finally {
    await file.close();
  }
  return written;
}

export async function readStart(id: string, bytes: number): Promise<Uint8Array> {
  const file = await open(filePath(id), 'r');
  try {
    const buffer = new Uint8Array(bytes);
    const { bytesRead } = await file.read(buffer, 0, bytes, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await file.close();
  }
}

export const renameFile = (id: string, to: string): Promise<void> =>
  rename(filePath(id), filePath(to));

export const removeFile = (id: string): Promise<void> =>
  unlink(filePath(id)).catch((err: NodeJS.ErrnoException) => {
    if (err.code !== 'ENOENT') console.error('[editor] a file couldn’t be removed:', err.code);
  });

/** Files in the folder that are over a day old and that `known` doesn't have. */
export async function strays(known: (ids: string[]) => Promise<Set<string>>): Promise<string[]> {
  const names = await readdir(dir()).catch(() => []);
  const old: string[] = [];
  for (const name of names) {
    if (!/^[a-z0-9]{6,40}$/.test(name)) continue;
    const info = await stat(path.join(dir(), name)).catch(() => null);
    if (info?.isFile() && Date.now() - info.mtimeMs > 24 * 60 * 60_000) old.push(name);
  }
  const keep = old.length ? await known(old) : new Set<string>();
  return old.filter((name) => !keep.has(name));
}

/** How much of a file is read at a time. */
const READ_BYTES = 256 * 1024;

/**
 * Bytes `start` to `end` of a file, read as they are asked for. Jumping around in a
 * video breaks off many of these. Node 20's own Readable.toWeb then still hands on
 * what it had ready, to a stream that is closed, and throws where nothing can catch it.
 */
async function stretchOf(
  id: string,
  start: number,
  end: number,
  signal: AbortSignal,
): Promise<ReadableStream<Uint8Array>> {
  const file = await open(filePath(id), 'r').catch(() => {
    throw new EditorError(404, 'That file is missing on the server.');
  });
  let closing: Promise<void> | null = null;
  const close = () => (closing ??= file.close().catch(() => undefined));
  // Broken off before anything was read: nobody may ask for the rest.
  signal.addEventListener('abort', () => void close(), { once: true });
  if (signal.aborted) void close();
  let at = start;
  return new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        try {
          const buffer = new Uint8Array(Math.min(READ_BYTES, end + 1 - at));
          const { bytesRead } = await file.read(buffer, 0, buffer.length, at);
          if (closing) return;
          if (!bytesRead) throw new Error('The file is shorter than it should be.');
          at += bytesRead;
          controller.enqueue(buffer.subarray(0, bytesRead));
          if (at > end) {
            controller.close();
            await close();
          }
        } catch (err) {
          const over = closing !== null;
          await close();
          if (!over) controller.error(err);
        }
      },
      cancel: close,
    },
    { highWaterMark: 0 },
  );
}

/**
 * Serves a file, or the part of it that was asked for. Only to the signed-in
 * people the editor is for, and their browser may keep it: files never change,
 * and every byte that isn't sent again is one less through the tunnel.
 */
export async function serveFile(
  request: Request,
  file: { id: string; size: number; contentType: string },
): Promise<Response> {
  const headers: Record<string, string> = {
    'Content-Type': file.contentType,
    'Cache-Control': 'private, max-age=31536000, immutable',
    ETag: `"${file.id}"`,
    'Accept-Ranges': 'bytes',
    'X-Content-Type-Options': 'nosniff',
    'Content-Disposition': 'attachment',
    'Cross-Origin-Resource-Policy': 'same-origin',
  };
  const range = parseByteRange(request.headers.get('range'), file.size);
  if (range === 'unsatisfiable') {
    return new Response(null, {
      status: 416,
      headers: { ...headers, 'Content-Range': `bytes */${file.size}` },
    });
  }
  const { start, end } = range ?? { start: 0, end: file.size - 1 };
  return new Response(await stretchOf(file.id, start, end, request.signal), {
    status: range ? 206 : 200,
    headers: {
      ...headers,
      'Content-Length': String(end - start + 1),
      ...(range ? { 'Content-Range': `bytes ${start}-${end}/${file.size}` } : {}),
    },
  });
}
