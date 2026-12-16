import { describe, expect, it } from 'vitest';
import { declaredTooLarge, readLimitedBody } from './limited-body';

function streamOf(chunks: number[], headers: Record<string, string> = {}): Request {
  let pulled = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      const size = chunks[pulled++];
      if (size === undefined) controller.close();
      else controller.enqueue(new Uint8Array(size).fill(1));
    },
  });
  return new Request('http://local/upload', {
    method: 'POST',
    body,
    headers,
    // Node needs this for a streamed body.
    duplex: 'half',
  } as RequestInit);
}

describe('declaredTooLarge', () => {
  it('trusts a Content-Length only to turn things away', () => {
    expect(declaredTooLarge(new Headers({ 'content-length': '11' }), 10)).toBe(true);
    expect(declaredTooLarge(new Headers({ 'content-length': '10' }), 10)).toBe(false);
    expect(declaredTooLarge(new Headers({ 'content-length': 'x' }), 10)).toBe(true);
    expect(declaredTooLarge(new Headers(), 10)).toBe(false);
  });
});

describe('readLimitedBody', () => {
  it('reads a body under the cap', async () => {
    const body = await readLimitedBody(streamOf([3, 4]), 10);
    expect(body.ok && body.bytes.length).toBe(7);
  });
  it('stops reading once a body without a length goes over', async () => {
    const body = await readLimitedBody(streamOf([6, 6, 6]), 10);
    expect(body).toEqual({ ok: false, reason: 'too-large' });
  });
  it('refuses by Content-Length before reading anything', async () => {
    const request = new Request('http://local/upload', {
      method: 'POST',
      body: new Uint8Array(20),
    });
    expect(await readLimitedBody(request, 10)).toEqual({ ok: false, reason: 'too-large' });
  });
});
