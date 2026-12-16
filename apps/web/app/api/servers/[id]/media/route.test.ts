import { beforeEach, describe, expect, it, vi } from 'vitest';

const requireSession = vi.fn();
const assertCanManage = vi.fn();
vi.mock('../../../../../lib/auth-guards', () => ({ requireSession, assertCanManage }));

const BOT_NOT_IN_GUILD = 'Forbidden: the bot isn’t in this server. Invite it first.';
const ensureGuildRow = vi.fn();
vi.mock('../../../../../lib/guild-row', () => ({ BOT_NOT_IN_GUILD, ensureGuildRow }));

/** A Redis stand-in with the INCRBY/DECRBY/EXPIRE the allowances use. */
const counters = new Map<string, number>();
const store = {
  incrby: vi.fn(async (key: string, n: number) => {
    counters.set(key, (counters.get(key) ?? 0) + n);
    return counters.get(key) as number;
  }),
  decrby: vi.fn(async (key: string, n: number) => {
    counters.set(key, (counters.get(key) ?? 0) - n);
    return counters.get(key) as number;
  }),
  expire: vi.fn(async () => 1),
};
vi.mock('../../../../../lib/redis', () => ({ getRedis: () => store }));

const create = vi.fn();
const aggregate = vi.fn();
const count = vi.fn();
vi.mock('@refx/database', () => ({
  prisma: {
    mediaAsset: { create, aggregate, count, deleteMany: vi.fn() },
    guildModuleConfig: { findUnique: vi.fn() },
  },
}));

const { POST } = await import('./route');

const GUILD = '1569957462147080303';
const USER = '222222222222222222';
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

/** A multipart upload, serialised up front like a browser's (a buffer, not a live stream). */
async function upload(bytes: Uint8Array<ArrayBuffer> = PNG): Promise<Request> {
  const form = new FormData();
  form.set('file', new File([bytes], 'a.png', { type: 'image/png' }));
  const encoded = new Response(form);
  return new Request(`http://localhost/api/servers/${GUILD}/media`, {
    method: 'POST',
    headers: { 'content-type': encoded.headers.get('content-type') ?? '' },
    body: await encoded.arrayBuffer(),
  });
}
const params = { params: Promise.resolve({ id: GUILD }) };
const used = (prefix: string) =>
  [...counters].filter(([key]) => key.startsWith(prefix)).reduce((sum, [, n]) => sum + n, 0);

beforeEach(() => {
  counters.clear();
  vi.clearAllMocks();
  delete process.env.MEDIA_UPLOADS_PER_USER_PER_HOUR;
  requireSession.mockResolvedValue({ user: { id: USER } });
  assertCanManage.mockResolvedValue(undefined);
  ensureGuildRow.mockResolvedValue(undefined);
  aggregate.mockResolvedValue({ _sum: { byteSize: 0 } });
  count.mockResolvedValue(0);
  create.mockResolvedValue({ id: 'abc' });
});

describe('POST /api/servers/[id]/media', () => {
  it('stores a valid image and counts it against the uploader', async () => {
    const response = await POST(await upload(), params);
    expect(response.status).toBe(200);
    expect(used('upload:count')).toBe(1);
    expect(used('upload:bytes')).toBe(PNG.length);
  });

  it('says the bot isn’t in the server, not that Manage Server is missing', async () => {
    assertCanManage.mockRejectedValue(new Error(BOT_NOT_IN_GUILD));
    const response = await POST(await upload(), params);
    expect(response.status).toBe(403);
    expect((await response.json()).error).toMatch(/bot isn’t in this server/);

    ensureGuildRow.mockRejectedValue(new Error(BOT_NOT_IN_GUILD));
    assertCanManage.mockResolvedValue(undefined);
    const again = await POST(await upload(), params);
    expect((await again.json()).error).toMatch(/bot isn’t in this server/);
  });

  it('still names Manage Server for someone who lacks it', async () => {
    assertCanManage.mockRejectedValue(
      new Error('Forbidden: you do not have Manage Server on this guild.'),
    );
    const response = await POST(await upload(), params);
    expect((await response.json()).error).toMatch(/Manage Server/);
  });

  it('refuses someone over their hourly limit before reading the body', async () => {
    process.env.MEDIA_UPLOADS_PER_USER_PER_HOUR = '0';
    const request = await upload();
    const read = vi.spyOn(request, 'formData');
    const response = await POST(request, params);
    expect(response.status).toBe(429);
    expect(request.bodyUsed).toBe(false);
    expect(read).not.toHaveBeenCalled();
    expect(used('upload:count')).toBe(0);
  });

  it('gives the allowance back when the file is refused', async () => {
    const response = await POST(await upload(new Uint8Array([1, 2, 3, 4])), params);
    expect(response.status).toBe(415);
    expect(used('upload:count')).toBe(0);
    expect(used('upload:bytes')).toBe(0);
  });

  it('gives everything back when the database can’t save it', async () => {
    create.mockRejectedValue(new Error('db down'));
    const response = await POST(await upload(), params);
    expect(response.status).toBe(503);
    expect(used('upload:count')).toBe(0);
    expect(used('upload:bytes')).toBe(0);
  });

  it('keeps the size cap', async () => {
    const big = new Uint8Array(20 * 1024 * 1024);
    big.set(PNG);
    const response = await POST(await upload(big), params);
    expect(response.status).toBe(413);
    expect(used('upload:count')).toBe(0);
    expect(create).not.toHaveBeenCalled();
  });
});
