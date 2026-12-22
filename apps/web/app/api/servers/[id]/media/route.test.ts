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
const deleteMany = vi.fn();
const findMany = vi.fn();
vi.mock('@refx/database', () => ({
  prisma: {
    mediaAsset: { create, aggregate, count, deleteMany },
    guildModuleConfig: { findMany },
  },
}));

const { POST } = await import('./route');

const GUILD = '1569957462147080303';
const USER = '222222222222222222';
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

const MB = 1024 * 1024;
/** An MP3 (an ID3 tag up front) of `size` bytes. */
function mp3(size: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(size);
  bytes.set([0x49, 0x44, 0x33, 4, 0]);
  return bytes;
}
/** An EBML header whose DocType is `docType`: "webm" is a WebM video, "matroska" an MKV. */
function ebml(docType: string, size = 64): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(size);
  const name = [...docType].map((char) => char.charCodeAt(0));
  bytes.set([
    0x1a,
    0x45,
    0xdf,
    0xa3,
    0x9f,
    0x42,
    0x86,
    0x81,
    0x01,
    0x42,
    0x82,
    0x80 | name.length,
    ...name,
  ]);
  return bytes;
}
const WEBM = ebml('webm');
function png(size: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(size);
  bytes.set(PNG);
  return bytes;
}

/** A multipart upload, serialised up front like a browser's (a buffer, not a live stream). */
async function upload(
  bytes: Uint8Array<ArrayBuffer> = PNG,
  { kind, query }: { kind?: string; query?: string } = {},
): Promise<Request> {
  const form = new FormData();
  form.set('file', new File([bytes], 'a.bin', { type: 'application/octet-stream' }));
  if (kind) form.set('kind', kind);
  const encoded = new Response(form);
  return new Request(
    `http://localhost/api/servers/${GUILD}/media${query ? `?kind=${query}` : ''}`,
    {
      method: 'POST',
      headers: { 'content-type': encoded.headers.get('content-type') ?? '' },
      body: await encoded.arrayBuffer(),
    },
  );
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
  findMany.mockResolvedValue([]);
  deleteMany.mockResolvedValue({ count: 0 });
});

const error = async (response: Response): Promise<string> =>
  ((await response.json()) as { error: string }).error;
const AUDIO = ['audio/mpeg', 'audio/ogg', 'audio/wav'];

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

  describe('kinds', () => {
    it('stores music over the sound limit and counts it apart from sounds', async () => {
      const response = await POST(await upload(mp3(2 * MB), { kind: 'music' }), params);
      expect(response.status).toBe(200);
      expect(((await response.json()) as { url: string }).url).toMatch(/\/media\/abc\.mp3$/);
      expect(count).toHaveBeenCalledWith({
        where: { guildId: GUILD, contentType: { in: AUDIO }, byteSize: { gt: MB } },
      });
      expect(create.mock.calls[0]?.[0].data.contentType).toBe('audio/mpeg');
    });

    it('counts a short sound among sounds only', async () => {
      const response = await POST(await upload(mp3(4096), { kind: 'audio' }), params);
      expect(response.status).toBe(200);
      expect(count).toHaveBeenCalledWith({
        where: { guildId: GUILD, contentType: { in: AUDIO }, byteSize: { lte: MB } },
      });
    });

    it('counts a short file uploaded as music as a sound, the way it is stored', async () => {
      await POST(await upload(mp3(4096), { kind: 'music' }), params);
      expect(count).toHaveBeenCalledWith({
        where: { guildId: GUILD, contentType: { in: AUDIO }, byteSize: { lte: MB } },
      });
    });

    it('refuses more music once a server holds the most, naming music', async () => {
      count.mockResolvedValue(45);
      const response = await POST(await upload(mp3(2 * MB), { kind: 'music' }), params);
      expect(response.status).toBe(409);
      expect(await error(response)).toMatch(/45 uploaded music files/);
      expect(create).not.toHaveBeenCalled();
      expect(used('upload:count')).toBe(0);
    });

    it('still takes a sound when music is full, since the counts are separate', async () => {
      count.mockImplementation(async ({ where }: { where: { byteSize?: { gt?: number } } }) =>
        where.byteSize?.gt ? 45 : 0,
      );
      const response = await POST(await upload(mp3(4096), { kind: 'audio' }), params);
      expect(response.status).toBe(200);
    });

    it('stores a WebM video and refuses an MKV', async () => {
      const response = await POST(await upload(WEBM, { kind: 'video' }), params);
      expect(response.status).toBe(200);
      expect(((await response.json()) as { url: string }).url).toMatch(/\/media\/abc\.webm$/);
      expect(count).toHaveBeenCalledWith({
        where: { guildId: GUILD, contentType: { in: ['video/webm'] } },
      });

      const mkv = await POST(await upload(ebml('matroska'), { kind: 'video' }), params);
      expect(mkv.status).toBe(415);
      expect(await error(mkv)).toMatch(/WebM/);
    });

    it('takes a picture or a video as a visual, each counted with its own kind', async () => {
      expect((await POST(await upload(PNG, { kind: 'visual' }), params)).status).toBe(200);
      expect(count).toHaveBeenLastCalledWith({
        where: { guildId: GUILD, contentType: { in: expect.arrayContaining(['image/png']) } },
      });
      expect((await POST(await upload(WEBM, { kind: 'visual' }), params)).status).toBe(200);
      expect(count).toHaveBeenLastCalledWith({
        where: { guildId: GUILD, contentType: { in: ['video/webm'] } },
      });
      const sound = await POST(await upload(mp3(4096), { kind: 'visual' }), params);
      expect(sound.status).toBe(415);
    });

    it('never lets a sound into an image field, or a video into a sound field', async () => {
      expect((await POST(await upload(mp3(4096)), params)).status).toBe(415);
      expect((await POST(await upload(WEBM), params)).status).toBe(415);
      expect((await POST(await upload(WEBM, { kind: 'audio' }), params)).status).toBe(415);
      expect((await POST(await upload(PNG, { kind: 'music' }), params)).status).toBe(415);
    });
  });

  describe('size limits per kind', () => {
    it('names the sound limit for a sound that is too big', async () => {
      const response = await POST(await upload(mp3(2 * MB), { kind: 'audio' }), params);
      expect(response.status).toBe(413);
      expect(await error(response)).toMatch(/That sound is 2\.0 MB\. The limit is 1\.0 MB/);
      expect(used('upload:count')).toBe(0);
    });

    it('takes an alert sound far over the Bonk limit, up to the music one', async () => {
      expect((await POST(await upload(mp3(12 * MB), { kind: 'sound' }), params)).status).toBe(200);
      const response = await POST(await upload(mp3(16 * MB + 1), { kind: 'sound' }), params);
      expect(response.status).toBe(413);
      expect(await error(response)).toMatch(
        /That sound is just over 16\.0 MB\. The limit is 16\.0 MB/,
      );
    });

    it('names the music limit for music that is too big', async () => {
      const response = await POST(await upload(mp3(16 * MB + 1), { kind: 'music' }), params);
      expect(response.status).toBe(413);
      expect(await error(response)).toMatch(
        /That music file is just over 16\.0 MB\. The limit is 16\.0 MB/,
      );
    });

    it('holds a picture to the image limit even when videos may be bigger', async () => {
      const response = await POST(await upload(png(9 * MB), { kind: 'visual' }), params);
      expect(response.status).toBe(413);
      expect(await error(response)).toMatch(/That image is 9\.0 MB\. The limit is 8\.0 MB/);
      expect(create).not.toHaveBeenCalled();
    });

    it('takes a 12 MB WebM, over the image limit but under the video one', async () => {
      const response = await POST(await upload(ebml('webm', 12 * MB), { kind: 'video' }), params);
      expect(response.status).toBe(200);
    });

    it('names the right limit for a body too big to read, from ?kind=', async () => {
      const big = mp3(20 * MB);
      const music = await POST(await upload(big, { kind: 'music', query: 'music' }), params);
      expect(music.status).toBe(413);
      expect(await error(music)).toMatch(/That music file is too big\. The limit is 16\.0 MB/);

      const unnamed = await POST(await upload(big, { kind: 'music' }), params);
      expect(unnamed.status).toBe(413);
      expect(await error(unnamed)).toMatch(
        /Bonk sounds up to 1\.0 MB, music and alert sounds up to 16\.0 MB/,
      );
      expect(used('upload:count')).toBe(0);
    });

    it.each([
      ['its end', (bytes: Uint8Array<ArrayBuffer>) => bytes.slice(0, 1000)],
      // What's left still reads as a form, just without the file.
      ['its start', (bytes: Uint8Array<ArrayBuffer>) => bytes.slice(3000)],
    ])('says a body that lost %s didn’t all arrive, not that it’s too big', async (_, cut) => {
      const whole = await upload(mp3(4096), { kind: 'music' });
      const bytes = new Uint8Array(await whole.arrayBuffer());
      const request = new Request(whole.url, {
        method: 'POST',
        headers: {
          'content-type': whole.headers.get('content-type') ?? '',
          'content-length': String(bytes.length),
        },
        body: cut(bytes),
      });
      const response = await POST(request, params);
      expect(response.status).toBe(400);
      expect(await error(response)).toMatch(/didn’t all arrive/);
      expect(create).not.toHaveBeenCalled();
      expect(used('upload:count')).toBe(0);
    });
  });

  describe('sweeping unused sounds, music and videos', () => {
    const KEPT_A = 'a'.repeat(25);
    const KEPT_B = 'b'.repeat(25);
    const KEPT_C = 'c'.repeat(25);

    it('keeps every file any module config of the server uses', async () => {
      findMany.mockResolvedValue([
        { config: { bonk: { sounds: [{ url: `https://x.test/media/${KEPT_A}.mp3` }] } } },
        {
          config: {
            streamAlerts: {
              alerts: [{ design: { sound: { url: `/media/${KEPT_B}.ogg` } } }],
              raidParty: { music: { tracks: [{ url: `/media/${KEPT_C}.webm` }] } },
            },
          },
        },
        { config: null },
      ]);
      const response = await POST(await upload(mp3(2 * MB), { kind: 'music' }), params);
      expect(response.status).toBe(200);
      expect(findMany).toHaveBeenCalledWith({
        where: { guildId: GUILD },
        select: { config: true },
      });
      const where = deleteMany.mock.calls[0]?.[0].where as {
        guildId: string;
        contentType: { in: string[] };
        id: { notIn: string[] };
        createdAt: { lt: Date };
      };
      expect(where.guildId).toBe(GUILD);
      expect(where.id.notIn.sort()).toEqual([KEPT_A, KEPT_B, KEPT_C]);
      expect(where.contentType.in).toEqual([...AUDIO, 'video/webm']);
      expect(Date.now() - where.createdAt.lt.getTime()).toBeGreaterThanOrEqual(
        24 * 60 * 60_000 - 1000,
      );
    });

    it('sweeps on sound and video uploads but never on image uploads', async () => {
      await POST(await upload(mp3(4096), { kind: 'audio' }), params);
      await POST(await upload(WEBM, { kind: 'video' }), params);
      expect(deleteMany).toHaveBeenCalledTimes(2);
      await POST(await upload(PNG), params);
      await POST(await upload(PNG, { kind: 'visual' }), params);
      expect(deleteMany).toHaveBeenCalledTimes(2);
    });

    it('deletes nothing when the configs can’t be read, and still uploads', async () => {
      findMany.mockRejectedValue(new Error('db down'));
      const response = await POST(await upload(WEBM, { kind: 'video' }), params);
      expect(response.status).toBe(200);
      expect(deleteMany).not.toHaveBeenCalled();
    });
  });
});
