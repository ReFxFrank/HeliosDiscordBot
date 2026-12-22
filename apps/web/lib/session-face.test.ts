import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const store = new Map<string, string>();
let down = false;
const redis = {
  get: vi.fn(async (key: string) => {
    if (down) throw new Error('redis is down');
    return store.get(key) ?? null;
  }),
  set: vi.fn(async (key: string, value: string) => {
    if (down) throw new Error('redis is down');
    store.set(key, value);
    return 'OK';
  }),
};
vi.mock('./redis', () => ({ getRedis: () => redis }));
const { currentFace, faceKey, rememberFace } = await import('./session-face');

const ME = '222222222222222222';
const OLD = `https://cdn.discordapp.com/avatars/${ME}/old.png`;
const fetchMock = vi.fn();
const me = (avatar: string | null, id = ME) =>
  new Response(JSON.stringify({ id, avatar }), { status: 200 });

beforeEach(() => {
  store.clear();
  down = false;
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  vi.useFakeTimers({ now: 1_800_000_000_000 });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('currentFace', () => {
  it('swaps a picture they changed on Discord for the new one, asking once', async () => {
    fetchMock.mockResolvedValue(me('new'));
    const url = `https://cdn.discordapp.com/avatars/${ME}/new.png?size=128`;
    expect(await currentFace('token', ME, OLD)).toBe(url);
    expect(await currentFace('token', ME, OLD)).toBe(url);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('uses a moving picture, and Discord’s own one when they removed theirs', async () => {
    fetchMock.mockResolvedValueOnce(me('a_moving'));
    expect(await currentFace('token', ME, OLD)).toContain('/a_moving.gif');
    store.clear();
    fetchMock.mockResolvedValueOnce(me(null));
    expect(await currentFace('token', ME, OLD)).toMatch(/embed\/avatars\/[0-5]\.png$/);
  });

  it('keeps the one it had when Discord fails, and tries again within a minute', async () => {
    for (const reply of [
      () => Promise.reject(new Error('offline')),
      () => Promise.resolve(new Response('', { status: 429 })),
      () => Promise.resolve(new Response('<html>', { status: 200 })),
      () => Promise.resolve(me('someone-elses', '333333333333333333')),
    ]) {
      store.clear();
      fetchMock.mockImplementationOnce(reply);
      expect(await currentFace('token', ME, OLD)).toBe(OLD);
      vi.advanceTimersByTime(61_000);
      fetchMock.mockResolvedValueOnce(me('new'));
      expect(await currentFace('token', ME, OLD)).toContain('/new.png');
    }
  });

  it('falls back to the last picture Discord gave, not the one from sign-in', async () => {
    fetchMock.mockResolvedValueOnce(me('new'));
    await currentFace('token', ME, OLD);
    vi.advanceTimersByTime(11 * 60_000);
    fetchMock.mockResolvedValueOnce(new Response('', { status: 503 }));
    expect(await currentFace('token', ME, OLD)).toContain('/new.png');
  });

  it('gets past something unreadable in the cache', async () => {
    store.set(faceKey(ME), 'not json');
    fetchMock.mockResolvedValueOnce(me('new'));
    expect(await currentFace('token', ME, OLD)).toContain('/new.png');
  });

  it('asks nobody and breaks nothing while Redis is down', async () => {
    down = true;
    expect(await currentFace('token', ME, OLD)).toBe(OLD);
    expect(fetchMock).not.toHaveBeenCalled();
    await expect(rememberFace(ME, OLD)).resolves.toBeUndefined();
  });

  it('a fresh sign-in replaces what was remembered', async () => {
    fetchMock.mockResolvedValueOnce(me('before'));
    await currentFace('token', ME, OLD);
    await rememberFace(ME, 'https://cdn.discordapp.com/new.png');
    expect(await currentFace('token', ME, OLD)).toBe('https://cdn.discordapp.com/new.png');
  });
});
