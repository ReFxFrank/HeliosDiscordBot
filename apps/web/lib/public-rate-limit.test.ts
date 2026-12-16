import { describe, expect, it, vi } from 'vitest';

vi.mock('./redis', () => ({ getRedis: () => ({}) }));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));

const { clientIp, countPublicView, publicViewKey } = await import('./public-rate-limit');

function counterStore() {
  const counts = new Map<string, number>();
  return {
    counts,
    incr: vi.fn(async (key: string) => {
      counts.set(key, (counts.get(key) ?? 0) + 1);
      return counts.get(key) as number;
    }),
    expire: vi.fn(async () => 1),
  };
}

describe('clientIp', () => {
  it('prefers Cloudflare’s header, then the usual proxy headers', () => {
    expect(
      clientIp(new Headers({ 'cf-connecting-ip': '1.2.3.4', 'x-forwarded-for': '9.9.9.9' })),
    ).toBe('1.2.3.4');
    expect(clientIp(new Headers({ 'x-forwarded-for': '5.6.7.8, 10.0.0.1' }))).toBe('5.6.7.8');
    expect(clientIp(new Headers())).toBeNull();
  });
});

describe('countPublicView', () => {
  it('allows views up to the limit, then refuses until the next minute', async () => {
    const store = counterStore();
    const now = 1_700_000_000_000;
    for (let i = 0; i < 3; i++)
      expect(await countPublicView(store, 'lb', '1.2.3.4', 3, now)).toBe(true);
    expect(await countPublicView(store, 'lb', '1.2.3.4', 3, now)).toBe(false);
    expect(await countPublicView(store, 'lb', '5.6.7.8', 3, now)).toBe(true);
    expect(await countPublicView(store, 'lb', '1.2.3.4', 3, now + 60_000)).toBe(true);
  });

  it('never stores the IP itself', () => {
    expect(publicViewKey('lb', '1.2.3.4')).not.toContain('1.2.3.4');
  });

  it('lets the page through when Redis fails or there is no IP', async () => {
    const broken = { incr: vi.fn(async () => Promise.reject(new Error('down'))), expire: vi.fn() };
    expect(await countPublicView(broken, 'lb', '1.2.3.4', 0)).toBe(true);
    expect(await countPublicView(counterStore(), 'lb', null, 0)).toBe(true);
  });
});
