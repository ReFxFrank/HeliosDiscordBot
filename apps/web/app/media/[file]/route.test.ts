import { beforeEach, describe, expect, it, vi } from 'vitest';

const findUnique = vi.fn();
vi.mock('@refx/database', () => ({ prisma: { mediaAsset: { findUnique } } }));

const { GET } = await import('./route');

/** Each test uses its own id, since the route keeps files in a module-level cache. */
let next = 0;
const newId = (): string => `media${String((next += 1)).padStart(20, '0')}`;

function get(file: string, range?: string): Promise<Response> {
  return GET(new Request(`http://localhost/media/${file}`, { headers: range ? { range } : {} }), {
    params: Promise.resolve({ file }),
  });
}

const bytes = (size: number): Uint8Array<ArrayBuffer> =>
  Uint8Array.from({ length: size }, (_, index) => index % 256);

beforeEach(() => {
  findUnique.mockReset();
});

describe('GET /media/[file]', () => {
  it('answers a byte range of a WebM video with 206', async () => {
    const id = newId();
    findUnique.mockResolvedValue({ contentType: 'video/webm', data: bytes(1000) });
    const response = await get(`${id}.webm`, 'bytes=100-199');
    expect(response.status).toBe(206);
    expect(response.headers.get('content-range')).toBe('bytes 100-199/1000');
    expect(response.headers.get('accept-ranges')).toBe('bytes');
    expect(response.headers.get('content-type')).toBe('video/webm');
    const body = new Uint8Array(await response.arrayBuffer());
    expect(body.length).toBe(100);
    expect(body[0]).toBe(100);
  });

  it('answers a range past the end of a video with 416', async () => {
    const id = newId();
    findUnique.mockResolvedValue({ contentType: 'video/webm', data: bytes(1000) });
    const response = await get(`${id}.webm`, 'bytes=5000-');
    expect(response.status).toBe(416);
    expect(response.headers.get('content-range')).toBe('bytes */1000');
  });

  it('serves the whole video, offering ranges, without a Range header', async () => {
    const id = newId();
    findUnique.mockResolvedValue({ contentType: 'video/webm', data: bytes(1000) });
    const response = await get(`${id}.webm`);
    expect(response.status).toBe(200);
    expect(response.headers.get('accept-ranges')).toBe('bytes');
    expect((await response.arrayBuffer()).byteLength).toBe(1000);
  });

  it('still answers ranges for music', async () => {
    const id = newId();
    findUnique.mockResolvedValue({ contentType: 'audio/mpeg', data: bytes(2000) });
    const response = await get(`${id}.mp3`, 'bytes=0-9');
    expect(response.status).toBe(206);
  });

  it('serves images whole, without ranges', async () => {
    const id = newId();
    findUnique.mockResolvedValue({ contentType: 'image/png', data: bytes(500) });
    const response = await get(`${id}.png`, 'bytes=0-9');
    expect(response.status).toBe(200);
    expect(response.headers.get('accept-ranges')).toBeNull();
    expect((await response.arrayBuffer()).byteLength).toBe(500);
  });

  it('keeps a 12 MB video in memory, so repeat ranges don’t read the database again', async () => {
    const id = newId();
    findUnique.mockResolvedValue({
      contentType: 'video/webm',
      data: new Uint8Array(12 * 1024 * 1024),
    });
    expect((await get(`${id}.webm`, 'bytes=0-99')).status).toBe(206);
    expect((await get(`${id}.webm`, 'bytes=100-199')).status).toBe(206);
    expect(findUnique).toHaveBeenCalledTimes(1);
  });
});
