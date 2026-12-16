/**
 * One HTTP byte range (`Range: bytes=…`), for serving uploaded sounds: Safari's
 * <audio> won't play a file unless the server answers range requests with 206.
 */
export type ByteRange =
  /** Serve bytes `start`..`end` (inclusive) with 206. */
  | { start: number; end: number }
  /** The range is past the end of the file: answer 416. */
  | 'unsatisfiable';

/**
 * The single range asked for, or null to serve the whole file with 200 (no
 * header, a malformed one, or several ranges, which a 200 also answers
 * correctly).
 */
export function parseByteRange(header: string | null, size: number): ByteRange | null {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) return null;
  const [, from = '', to = ''] = match;
  if (from === '' && to === '') return null;
  if (size <= 0) return 'unsatisfiable';

  if (from === '') {
    // The last `to` bytes.
    const length = Number(to);
    if (!Number.isSafeInteger(length)) return null;
    if (length === 0) return 'unsatisfiable';
    return { start: Math.max(0, size - length), end: size - 1 };
  }

  const start = Number(from);
  if (!Number.isSafeInteger(start)) return null;
  if (start >= size) return 'unsatisfiable';
  const last = to === '' ? size - 1 : Number(to);
  if (!Number.isSafeInteger(last)) return null;
  if (last < start) return null;
  return { start, end: Math.min(last, size - 1) };
}
