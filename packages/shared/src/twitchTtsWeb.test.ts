import { describe, expect, it, vi } from 'vitest';
import { twitchChatConfigSchema } from './config/twitchChat';
import {
  checkWebTts,
  sendWebTts,
  ttsWebRefundLabel,
  type WebTtsInsert,
  type WebTtsRequest,
  type WebTtsRequestRef,
  type WebTtsStore,
  type WebTtsUsage,
} from './twitchTtsWeb';

/**
 * TTS from the viewer site: the checks before paying, the charge and the
 * request row, against an in-memory store with the database's rules (a
 * spend only when the balance covers it, one row per key, a failed
 * transaction rolls its spend back).
 */

const NOW = Date.UTC(2026, 11, 16, 20, 0);
const KEY = 'key-0123456789abcdef';

function fakeStore(options: { balance?: number; usage?: Partial<WebTtsUsage> } = {}) {
  let balance = options.balance ?? 5000;
  const rows: (WebTtsInsert & { id: string; status: WebTtsRequestRef['status'] })[] = [];
  const usage: WebTtsUsage = { active: 0, mine: 0, lastAt: null, ...options.usage };
  const lock = vi.fn(async () => undefined);
  const store: WebTtsStore = {
    transaction: async (fn) => {
      const before = balance;
      const count = rows.length;
      try {
        return await fn({
          lock,
          findByKey: async (guildId, key) =>
            rows.find((row) => row.guildId === guildId && row.idempotencyKey === key) ?? null,
          usage: async () => usage,
          spendPoints: async (_g, _u, amount) => {
            if (balance < amount) return null;
            balance -= amount;
            return balance;
          },
          createRequest: async (row) => {
            if (rows.some((r) => r.guildId === row.guildId && r.idempotencyKey === row.idempotencyKey)) {
              throw Object.assign(new Error('unique'), { code: 'P2002' });
            }
            const saved = { ...row, id: `w${rows.length + 1}`, status: 'CHECKING' as const };
            rows.push(saved);
            return { id: saved.id };
          },
        });
      } catch (err) {
        balance = before;
        rows.length = count;
        throw err;
      }
    },
    findByKey: async (guildId, key) =>
      rows.find((row) => row.guildId === guildId && row.idempotencyKey === key) ?? null,
    isDuplicateKey: (err) => (err as { code?: string }).code === 'P2002',
  };
  return { store, rows, usage, lock, balance: () => balance };
}

const config = (tts: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) =>
  twitchChatConfigSchema.parse({
    channel: 'thesleepyfroggo',
    points: { enabled: true, name: 'Ribbits', ignored: ['nightbot'] },
    rewards: { viewerSite: true, pricing: { vipDiscount: 20, modsFree: true } },
    tts: {
      enabled: true,
      voice: 'polly-brian',
      maxChars: 50,
      userCooldown: 60,
      maxQueue: 3,
      command: { cost: 2000 },
      blockedUsers: ['grumpyfrog'],
      web: { enabled: true, voices: ['polly-amy'] },
      ...tts,
    },
    ...extra,
  });

const NOBODY = { broadcaster: false, moderator: false, vip: false };

const request = (extra: Partial<WebTtsRequest> = {}): WebTtsRequest => ({
  guildId: 'g1',
  config: config(),
  viewer: { userId: '42', login: 'FrogFan', displayName: 'FrogFan' },
  roles: NOBODY,
  text: 'hello pond',
  voice: 'polly-brian',
  live: true,
  streamId: 's1',
  idempotencyKey: KEY,
  now: NOW,
  ...extra,
});

describe('checkWebTts (before anything is read)', () => {
  it('refuses while TTS, its website option or the site is off', () => {
    expect(checkWebTts(request({ config: config({ enabled: false }) }))).toEqual({ ok: false, reason: 'off' });
    expect(checkWebTts(request({ config: config({ web: { enabled: false } }) }))).toEqual({
      ok: false,
      reason: 'off',
    });
    expect(checkWebTts(request({ config: config({}, { rewards: { viewerSite: false } }) }))).toEqual({
      ok: false,
      reason: 'off',
    });
  });

  it('refuses ignored and TTS-blocked accounts, any case', () => {
    const viewer = (login: string) => ({ userId: '9', login, displayName: login });
    expect(checkWebTts(request({ viewer: viewer('NightBot') }))).toMatchObject({ reason: 'ignored' });
    expect(checkWebTts(request({ viewer: viewer('grumpyfrog') }))).toMatchObject({ reason: 'ignored' });
  });

  it('needs a usable key, the stream live (when live only), text that fits and an allowed voice', () => {
    expect(checkWebTts(request({ idempotencyKey: 'short' }))).toMatchObject({ reason: 'invalid_key' });
    expect(checkWebTts(request({ idempotencyKey: undefined }))).toMatchObject({ reason: 'invalid_key' });
    expect(checkWebTts(request({ live: false }))).toMatchObject({ reason: 'offline' });
    expect(checkWebTts(request({ live: false, config: config({ liveOnly: false }) })).ok).toBe(true);
    expect(checkWebTts(request({ text: 'x'.repeat(51) }))).toMatchObject({ reason: 'too_long' });
    expect(checkWebTts(request({ text: 'x'.repeat(50) })).ok).toBe(true);
    expect(checkWebTts(request({ text: ' ​ \n ' }))).toMatchObject({ reason: 'empty' });
    expect(checkWebTts(request({ voice: 'polly-joey' }))).toMatchObject({ reason: 'voice' });
    expect(checkWebTts(request({ voice: 'polly-amy' })).ok).toBe(true);
  });

  it('prices it like !tts, and marks mods as staff', () => {
    expect(checkWebTts(request())).toMatchObject({ ok: true, plan: { price: 2000, staff: false, text: 'hello pond' } });
    expect(checkWebTts(request({ roles: { ...NOBODY, vip: true } }))).toMatchObject({ plan: { price: 1600 } });
    expect(checkWebTts(request({ roles: { ...NOBODY, moderator: true } }))).toMatchObject({
      plan: { price: 0, staff: true },
    });
  });
});

describe('sendWebTts', () => {
  it('charges this viewer’s price and saves the request, under the channel’s lock', async () => {
    const fake = fakeStore();
    const result = await sendWebTts(fake.store, request({ voice: 'polly-amy', text: '  hello   pond ' }));
    expect(result).toEqual({ ok: true, request: { id: 'w1' }, price: 2000, balance: 3000 });
    expect(fake.lock).toHaveBeenCalledWith('g1');
    expect(fake.rows[0]).toMatchObject({
      guildId: 'g1',
      userId: '42',
      login: 'frogfan',
      text: 'hello pond',
      voice: 'polly-amy',
      cost: 2000,
      staff: false,
      streamId: 's1',
      idempotencyKey: KEY,
      at: new Date(NOW),
    });
  });

  it('charges VIPs less and mods nothing, and keeps what was charged as the cost', async () => {
    const vip = fakeStore();
    await sendWebTts(vip.store, request({ roles: { ...NOBODY, vip: true } }));
    expect(vip.rows[0]?.cost).toBe(1600);
    expect(vip.balance()).toBe(3400);
    const mod = fakeStore({ balance: 0 });
    const result = await sendWebTts(mod.store, request({ roles: { ...NOBODY, moderator: true } }));
    expect(result).toMatchObject({ ok: true, price: 0, balance: null });
    expect(mod.rows[0]).toMatchObject({ cost: 0, staff: true });
  });

  it('refuses when the viewer already has a message waiting, or the queue is full', async () => {
    expect(await sendWebTts(fakeStore({ usage: { mine: 1, active: 1 } }).store, request())).toEqual({
      ok: false,
      reason: 'waiting',
    });
    const full = fakeStore({ usage: { active: 3 } });
    expect(await sendWebTts(full.store, request())).toEqual({ ok: false, reason: 'queue_full' });
    expect(full.balance()).toBe(5000);
  });

  it('keeps the per-viewer cooldown, which mods skip', async () => {
    const lastAt = new Date(NOW - 45_000);
    const result = await sendWebTts(fakeStore({ usage: { lastAt } }).store, request());
    expect(result).toEqual({ ok: false, reason: 'cooldown', retryAfterMs: 15_000 });
    expect((await sendWebTts(fakeStore({ usage: { lastAt } }).store, request({ now: NOW + 15_000 }))).ok).toBe(true);
    const mod = await sendWebTts(fakeStore({ usage: { lastAt } }).store, request({ roles: { ...NOBODY, moderator: true } }));
    expect(mod.ok).toBe(true);
  });

  it('refuses a viewer who is short, charging nothing', async () => {
    const fake = fakeStore({ balance: 1999 });
    expect(await sendWebTts(fake.store, request())).toEqual({ ok: false, reason: 'short' });
    expect(fake.balance()).toBe(1999);
    expect(fake.rows).toHaveLength(0);
  });

  it('answers a repeated key with the first request and never charges twice', async () => {
    const fake = fakeStore();
    await sendWebTts(fake.store, request());
    const again = await sendWebTts(fake.store, request({ text: 'something else' }));
    expect(again).toEqual({ ok: false, reason: 'duplicate', request: { id: 'w1' } });
    expect(fake.balance()).toBe(3000);
    // Someone else's key: refused, without saying whose it was.
    const other = await sendWebTts(fake.store, request({ viewer: { userId: '7', login: 'toad', displayName: 'Toad' } }));
    expect(other).toEqual({ ok: false, reason: 'duplicate' });
  });

  it('handles the unique index stopping a racing insert (the charge rolls back)', async () => {
    const fake = fakeStore();
    await sendWebTts(fake.store, request());
    // The race: both lookups (before and inside the transaction) missed the other row.
    let lookups = 0;
    const racing: WebTtsStore = {
      ...fake.store,
      findByKey: (guildId, key) => (lookups++ === 0 ? Promise.resolve(null) : fake.store.findByKey(guildId, key)),
      transaction: (fn) =>
        fake.store.transaction((tx) => fn({ ...tx, findByKey: async () => null })),
    };
    const result = await sendWebTts(racing, request());
    expect(result).toEqual({ ok: false, reason: 'duplicate', request: { id: 'w1' } });
    expect(fake.balance()).toBe(3000);
  });

  it('answers a retry of a send that went through as duplicate, whatever changed since', async () => {
    const fake = fakeStore();
    expect((await sendWebTts(fake.store, request())).ok).toBe(true);
    // The answer was lost; meanwhile the voice was taken off the list, the
    // stream went offline and the text was edited past the limit.
    const changed = [
      request({ config: config({ web: { enabled: true, voices: [] } }), voice: 'polly-amy' }),
      request({ live: false }),
      request({ text: 'x'.repeat(80) }),
      request({ text: '' }),
    ];
    for (const retry of changed) {
      expect(await sendWebTts(fake.store, retry)).toEqual({ ok: false, reason: 'duplicate', request: { id: 'w1' } });
    }
    expect(fake.balance()).toBe(3000);
    expect(fake.rows).toHaveLength(1);
    // A new key gets the real answer.
    expect(await sendWebTts(fake.store, request({ live: false, idempotencyKey: 'key-fedcba9876543210' }))).toMatchObject({
      ok: false,
      reason: 'offline',
    });
  });

  it('passes other database errors on (rolled back)', async () => {
    const fake = fakeStore();
    const broken: WebTtsStore = {
      ...fake.store,
      transaction: (fn) =>
        fake.store.transaction((tx) =>
          fn({
            ...tx,
            createRequest: async () => {
              throw new Error('db down');
            },
          }),
        ),
    };
    await expect(sendWebTts(broken, request())).rejects.toThrow('db down');
    expect(fake.balance()).toBe(5000);
  });

  it('stores no stream while offline', async () => {
    const fake = fakeStore();
    await sendWebTts(fake.store, request({ live: false, config: config({ liveOnly: false }) }));
    expect(fake.rows[0]?.streamId).toBeNull();
  });
});

describe('ttsWebRefundLabel', () => {
  it('reads plainly, never says banned, and passes the queue’s own reason on', () => {
    expect(ttsWebRefundLabel('banned')).toBe('can’t send TTS right now');
    expect(ttsWebRefundLabel('blocked')).toBe('the message isn’t allowed here');
    expect(ttsWebRefundLabel('refused', 'Text to speech is on cooldown for 12s.')).toBe(
      'Text to speech is on cooldown for 12s',
    );
    expect(ttsWebRefundLabel('refused', null)).toBe('it couldn’t be read');
    expect(ttsWebRefundLabel('who knows')).toBeNull();
    // Twitch's chat modes, named the way chat would.
    expect(ttsWebRefundLabel('followers_only')).toBe('chat is followers-only right now');
    expect(ttsWebRefundLabel('subscribers_only')).toBe('chat is subscribers-only right now');
    expect(ttsWebRefundLabel('emote_only')).toBe('chat is emote-only right now');
  });
});
