import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FROG_REDIS_TIMEOUT_MS } from '@refx/shared';

/**
 * The frog box overlay's poll: the key is the only auth, a failed or hanging
 * read is a 503 (so the overlay keeps its place), and it answers whether the
 * frog box is on or off.
 */

const GUILD = '1569957462147080303';
const KEY = `${GUILD}-${'a'.repeat(32)}`;

const verifyOverlayLinkKey = vi.fn();
const findUnique = vi.fn();
vi.mock('@refx/database', () => ({
  verifyOverlayLinkKey,
  prisma: { guildModuleConfig: { findUnique } },
}));
/** A Redis stand-in: the poll is one script. */
const evalScript = vi.fn();
vi.mock('../../../../lib/redis', () => ({ getRedis: () => ({ eval: evalScript }) }));

const { POST } = await import('./route');

const line = (seq: number, extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    type: 'box',
    seq,
    at: Date.now() - 1_000,
    id: `b${seq}`,
    source: 'chat',
    viewer: 'Lily',
    frog: { id: 1, name: 'Puddle', rarity: 'common' },
    isNew: true,
    copies: 1,
    shinies: 0,
    merged: false,
    owned: 1,
    total: 24,
    ...extra,
  });
const good = { played: 1, instance: 'abc-123', obs: true, after: 1 };

function poll(body: unknown, headers: Record<string, string> = {}): Promise<Response> {
  return POST(
    new Request(`http://localhost/api/frog-box/${KEY}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
    { params: Promise.resolve({ key: KEY }) },
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  verifyOverlayLinkKey.mockResolvedValue(GUILD);
  findUnique.mockResolvedValue({
    config: { frogBox: { enabled: false, volume: 20, position: 'left', size: 55 } },
  });
  evalScript.mockResolvedValue(['3', '1', 1, line(1), line(2), line(3)]);
});
afterEach(() => vi.useRealTimers());

describe('POST /api/frog-box/[key]', () => {
  it('needs a valid key for the frog overlay', async () => {
    verifyOverlayLinkKey.mockResolvedValue(null);
    expect((await poll(good)).status).toBe(404);
    expect(verifyOverlayLinkKey).toHaveBeenCalledWith(KEY, 'frogs');
    expect(evalScript).not.toHaveBeenCalled();
  });

  it('refuses bodies that aren’t a poll or are too big', async () => {
    expect((await poll('not json')).status).toBe(400);
    expect((await poll({ ...good, instance: 'a:b' })).status).toBe(400);
    expect((await poll({ ...good, played: -1 })).status).toBe(400);
    expect((await poll({ ...good, pad: 'x'.repeat(2_000) })).status).toBe(400);
    expect((await poll(good, { 'content-length': '5000' })).status).toBe(400);
    expect(evalScript).not.toHaveBeenCalled();
  });

  it('answers with what is new and the saved settings, also while switched off', async () => {
    const res = await poll(good);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = await res.json();
    expect(body).toMatchObject({
      seq: 3,
      cleared: 1,
      settings: { volume: 20, position: 'left', size: 55 },
    });
    expect(body.events.map((event: { id: string }) => event.id)).toEqual(['b2', 'b3']);
    // Every key is this server's, and the report goes along.
    const args = evalScript.mock.calls[0]!.slice(2);
    expect(args.slice(0, 7).every((key) => String(key).endsWith(`:${GUILD}`))).toBe(true);
    expect(args.slice(7, 10)).toEqual([1, 'abc-123', 1]);
  });

  it('replays nothing when just opened, but gives the place to start from', async () => {
    const body = await (await poll({ ...good, played: 0, after: null })).json();
    expect(body.events).toEqual([]);
    expect(body.seq).toBe(3);
  });

  it('passes a missing counter on as null, never as 0', async () => {
    evalScript.mockResolvedValue(['', '', 1]);
    const body = await (await poll(good)).json();
    expect(body).toMatchObject({ seq: null, cleared: null, events: [] });
  });

  it('uses the defaults for a server without saved settings', async () => {
    findUnique.mockResolvedValue(null);
    const body = await (await poll(good)).json();
    expect(body.settings).toEqual({ volume: 60, position: 'right', size: 70 });
  });

  it('answers 503 when Redis or the database fails', async () => {
    evalScript.mockRejectedValueOnce(new Error('redis down'));
    expect((await poll(good)).status).toBe(503);
    findUnique.mockRejectedValueOnce(new Error('db down'));
    expect((await poll(good)).status).toBe(503);
  });

  it('answers 503 in time when Redis hangs', async () => {
    vi.useFakeTimers();
    evalScript.mockReturnValue(new Promise(() => {}));
    let status = 0;
    const answer = poll(good).then((res) => (status = res.status));
    await vi.advanceTimersByTimeAsync(FROG_REDIS_TIMEOUT_MS - 1);
    expect(status).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    await answer;
    expect(status).toBe(503);
  });
});
