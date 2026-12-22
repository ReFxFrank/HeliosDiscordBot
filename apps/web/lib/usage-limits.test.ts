import { describe, expect, it, vi } from 'vitest';
import { allowanceKey, envLimit, takeAllowances, type AllowanceStore } from './usage-limits';
import {
  MAX_BODY_BYTES,
  mediaMaxTotalBytes,
  uploadAllowances,
  uploadBytesPerUserPerDay,
  uploadsPerUserPerHour,
} from './media-upload-limits';

function fakeStore(start: Record<string, number> = {}) {
  const values = new Map(Object.entries(start));
  return {
    values,
    incrby: vi.fn(async (key: string, n: number) => {
      const next = (values.get(key) ?? 0) + n;
      values.set(key, next);
      return next;
    }),
    decrby: vi.fn(async (key: string, n: number) => {
      const next = (values.get(key) ?? 0) - n;
      values.set(key, next);
      return next;
    }),
    expire: vi.fn(async () => 1),
  } satisfies AllowanceStore & { values: Map<string, number> };
}

const NOW = 1_700_000_000_000;

describe('takeAllowances', () => {
  it('takes every allowance and expires a window once', async () => {
    const store = fakeStore();
    const allowances = [
      { key: 'a', limit: 2, windowSeconds: 60 },
      { key: 'b', limit: 100, windowSeconds: 3600, amount: 40 },
    ];
    expect(await takeAllowances(store, allowances, NOW)).toBeNull();
    expect(store.values.get(allowanceKey(allowances[0]!, NOW))).toBe(1);
    expect(store.values.get(allowanceKey(allowances[1]!, NOW))).toBe(40);
    expect(store.expire).toHaveBeenCalledTimes(2);
    expect(await takeAllowances(store, allowances, NOW)).toBeNull();
    expect(store.expire).toHaveBeenCalledTimes(2);
  });

  it('gives everything back and says which one ran out', async () => {
    const store = fakeStore();
    const allowances = [
      { key: 'a', limit: 5, windowSeconds: 60 },
      { key: 'b', limit: 50, windowSeconds: 3600, amount: 40 },
    ];
    await takeAllowances(store, allowances, NOW);
    expect(await takeAllowances(store, allowances, NOW)).toBe(1);
    expect(store.values.get(allowanceKey(allowances[0]!, NOW))).toBe(1);
    expect(store.values.get(allowanceKey(allowances[1]!, NOW))).toBe(40);
  });

  it('starts again in the next window', async () => {
    const store = fakeStore();
    const one = [{ key: 'a', limit: 1, windowSeconds: 60 }];
    expect(await takeAllowances(store, one, NOW)).toBeNull();
    expect(await takeAllowances(store, one, NOW)).toBe(0);
    expect(await takeAllowances(store, one, NOW + 60_000)).toBeNull();
  });

  it('throws when Redis does, leaving nothing taken', async () => {
    const store = fakeStore();
    store.incrby.mockImplementationOnce(async (key: string, n: number) => {
      store.values.set(key, n);
      return n;
    });
    store.incrby.mockRejectedValueOnce(new Error('down'));
    await expect(
      takeAllowances(
        store,
        [
          { key: 'a', limit: 5, windowSeconds: 60 },
          { key: 'b', limit: 5, windowSeconds: 60 },
        ],
        NOW,
      ),
    ).rejects.toThrow('down');
    expect(store.values.get(allowanceKey({ key: 'a', limit: 5, windowSeconds: 60 }, NOW))).toBe(0);
  });
});

describe('envLimit', () => {
  it('reads whole numbers and falls back otherwise', () => {
    expect(envLimit('1,000', 5)).toBe(1000);
    expect(envLimit('0', 5)).toBe(0);
    expect(envLimit(undefined, 5)).toBe(5);
    expect(envLimit('lots', 5)).toBe(5);
  });
});

describe('upload limits', () => {
  it('reads past the biggest file by only the form around it', () => {
    // The biggest file is a 16 MiB WebM video.
    expect(MAX_BODY_BYTES).toBe(16 * 1024 * 1024 + 64 * 1024);
  });
  it('has sensible defaults and env overrides', () => {
    expect(uploadsPerUserPerHour({})).toBe(30);
    expect(uploadBytesPerUserPerDay({})).toBe(250 * 1024 * 1024);
    expect(mediaMaxTotalBytes({})).toBe(5 * 1024 ** 3);
    expect(uploadsPerUserPerHour({ MEDIA_UPLOADS_PER_USER_PER_HOUR: '5' })).toBe(5);
  });
  it('counts one upload and its bytes per person', () => {
    const [count, bytes] = uploadAllowances('42', 1234, {});
    expect(count).toMatchObject({ key: 'upload:count:user:42', windowSeconds: 3600 });
    expect(bytes).toMatchObject({ key: 'upload:bytes:user:42', amount: 1234 });
  });
});
