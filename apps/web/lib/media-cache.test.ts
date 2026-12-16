import { describe, expect, it, vi } from 'vitest';
import { MediaCache, etagMatches } from './media-cache';

const file = (bytes: number) => ({ contentType: 'audio/mpeg', data: new Uint8Array(bytes) });

describe('MediaCache', () => {
  it('reads a file from the database once', async () => {
    const cache = new MediaCache(100, 50);
    const load = vi.fn(async () => file(10));
    await cache.get('a', load);
    await cache.get('a', load);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('shares one read between requests that arrive together', async () => {
    const cache = new MediaCache(100, 50);
    const load = vi.fn(async () => file(10));
    await Promise.all([cache.get('a', load), cache.get('a', load), cache.get('a', load)]);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('serves files too big to keep without keeping them', async () => {
    const cache = new MediaCache(100, 50);
    const load = vi.fn(async () => file(60));
    expect((await cache.get('big', load))?.data.length).toBe(60);
    await cache.get('big', load);
    expect(load).toHaveBeenCalledTimes(2);
    expect(cache.size).toBe(0);
  });

  it('drops the least recently used once full', async () => {
    const cache = new MediaCache(100, 50);
    await cache.get('a', async () => file(40));
    await cache.get('b', async () => file(40));
    await cache.get('a', async () => file(40)); // a is now the newest
    await cache.get('c', async () => file(40));
    expect(cache.size).toBe(80);
    const loadB = vi.fn(async () => file(40));
    await cache.get('b', loadB);
    expect(loadB).toHaveBeenCalledTimes(1);
  });

  it('doesn’t keep a missing file', async () => {
    const cache = new MediaCache(100, 50);
    const load = vi.fn(async () => null);
    expect(await cache.get('gone', load)).toBeNull();
    await cache.get('gone', load);
    expect(load).toHaveBeenCalledTimes(2);
  });
});

describe('etagMatches', () => {
  it('matches the id, weak forms, lists and *', () => {
    expect(etagMatches('"abc"', '"abc"')).toBe(true);
    expect(etagMatches('W/"abc"', '"abc"')).toBe(true);
    expect(etagMatches('"x", "abc"', '"abc"')).toBe(true);
    expect(etagMatches('*', '"abc"')).toBe(true);
    expect(etagMatches('"x"', '"abc"')).toBe(false);
    expect(etagMatches(null, '"abc"')).toBe(false);
  });
});
