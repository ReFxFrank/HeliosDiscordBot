/**
 * Reads a request body with a hard size cap, so a huge upload is turned away
 * before it's held in memory: by its Content-Length when it says one, and
 * while it streams in when it doesn't (or lies).
 */

export type LimitedBody =
  { ok: true; bytes: Uint8Array<ArrayBuffer> } | { ok: false; reason: 'too-large' };

/** True when the request says up front that its body is over `maxBytes`. */
export function declaredTooLarge(headers: Headers, maxBytes: number): boolean {
  const raw = headers.get('content-length');
  if (raw === null) return false;
  const length = Number(raw);
  return !Number.isFinite(length) || length < 0 || length > maxBytes;
}

export async function readLimitedBody(request: Request, maxBytes: number): Promise<LimitedBody> {
  if (declaredTooLarge(request.headers, maxBytes)) return { ok: false, reason: 'too-large' };
  if (!request.body) return { ok: true, bytes: new Uint8Array(0) };
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return { ok: false, reason: 'too-large' };
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, bytes };
}
