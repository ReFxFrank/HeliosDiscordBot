import { mkdtemp, readdir, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { sniffMedia } from './sniff';

vi.mock('./server/access', () => ({
  EditorError: class extends Error {
    constructor(
      readonly status: number,
      message: string,
    ) {
      super(message);
    }
  },
}));
const { removeFile, serveFile, strays, writeAt } = await import('./server/disk');

const bytes = (...parts: (string | number[])[]) =>
  new Uint8Array(parts.flatMap((p) => (typeof p === 'string' ? [...Buffer.from(p)] : p)));

describe('what a file is', () => {
  it.each([
    ['mp4', bytes([0, 0, 0, 32], 'ftypisom'), 'video/mp4', ['video', 'audio']],
    ['mov', bytes([0, 0, 0, 20], 'ftypqt  '), 'video/quicktime', ['video', 'audio']],
    ['m4a', bytes([0, 0, 0, 32], 'ftypM4A '), 'audio/mp4', ['audio']],
    ['mkv', bytes([0x1a, 0x45, 0xdf, 0xa3, 1]), 'video/x-matroska', ['video', 'audio']],
    ['mp3', bytes('ID3', [4, 0, 0]), 'audio/mpeg', ['audio']],
    ['aac', bytes([0xff, 0xf1, 0x50, 0x80]), 'audio/aac', ['audio']],
    ['flac', bytes('fLaC'), 'audio/flac', ['audio']],
    ['png', bytes([0x89], 'PNG', [0x0d, 0x0a, 0x1a, 0x0a]), 'image/png', ['image']],
  ])('%s', (_, start, type, kinds) => {
    expect(sniffMedia(start)).toEqual({ type, kinds });
  });
  it.each([
    ['a web page', bytes('<!DOCTYPE html>')],
    ['an SVG', bytes('<svg xmlns="http://www.w3.org/2000/svg">')],
    ['a program', bytes('MZ', [0x90, 0])],
    ['an AVIF', bytes([0, 0, 0, 32], 'ftypavif')],
    ['nothing', bytes()],
  ])('not %s', (_, start) => expect(sniffMedia(start)).toBeNull());
});

describe('the private folder', () => {
  let dir = '';
  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'editor-'));
    vi.stubEnv('EDITOR_FILES_DIR', dir);
  });
  afterAll(() => vi.unstubAllEnvs());
  const body = (text: string) => new Response(text).body as unknown as AsyncIterable<Uint8Array>;

  it('puts a file together from pieces and serves parts of it, privately', async () => {
    await writeAt('file0001', 0, body('hello '), 6);
    await writeAt('file0001', 6, body('frogs'), 5);
    const get = (range?: string) =>
      serveFile(new Request('http://x/', { headers: range ? { range } : {} }), {
        id: 'file0001',
        size: 11,
        contentType: 'video/mp4',
      });
    expect(await (await get()).text()).toBe('hello frogs');
    const part = await get('bytes=6-8');
    expect([part.status, await part.text()]).toEqual([206, 'fro']);
    expect(part.headers.get('cache-control')).toMatch(/^private/);
    expect((await get('bytes=11-')).status).toBe(416);
  });

  it('takes no more than was announced, and no odd names', async () => {
    await expect(writeAt('file0002', 0, body('too much'), 3)).rejects.toMatchObject({
      status: 413,
    });
    await expect(writeAt('../../etc/x', 0, body('x'), 3)).rejects.toMatchObject({ status: 404 });
  });

  it('only calls old files that nobody knows strays', async () => {
    await writeFile(path.join(dir, 'oldstray'), 'x');
    await writeFile(path.join(dir, 'oldknown'), 'x');
    await writeFile(path.join(dir, 'newstray'), 'x');
    const old = new Date(Date.now() - 2 * 24 * 60 * 60_000);
    for (const name of ['oldstray', 'oldknown']) await utimes(path.join(dir, name), old, old);
    expect(await strays(() => Promise.resolve(new Set(['oldknown'])))).toEqual(['oldstray']);
    await removeFile('oldstray');
    await removeFile('oldstray');
    expect(await readdir(dir)).not.toContain('oldstray');
  });
});
