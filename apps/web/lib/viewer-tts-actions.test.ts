import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TWITCH_TTS_NUDGE_CHANNEL, twitchChatConfigSchema } from '@refx/shared';

/**
 * The viewer site's TTS send: its gates in order, then the shared sendWebTts
 * over an in-memory store, then the nudge to the bot.
 */

const GUILD = '1569957462147080303';
const KEY = '0f6b2a8e-5d7c-4b1e-9a3f-2c8d1e6b7a90';

const fake = vi.hoisted(() => ({
  site: null as unknown,
  viewer: null as unknown,
  ttsAllowed: true,
  actionAllowed: true,
  roles: { broadcaster: false, moderator: false, vip: false },
  stream: { live: true, streamId: 's1' as string | null },
  balances: new Map<string, number>(),
  usage: { active: 0, mine: 0, lastAt: null as Date | null },
  rows: [] as { id: string; userId: string; key: string; text: string; voice: string; cost: number }[],
  failInsert: false,
  published: [] as [string, string][],
}));

vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'cf-connecting-ip': '203.0.113.9' }),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('./redis', () => ({
  getRedis: () => ({
    publish: async (channel: string, message: string) => {
      fake.published.push([channel, message]);
      return 1;
    },
  }),
}));
const loadSite = vi.fn(async (_guildId: string, _part?: string) => fake.site);
vi.mock('./viewer-site', () => ({
  loadViewerSite: loadSite,
  viewerSitePath: (channel: string, page?: string) => `/c/${channel}${page ? `/${page}` : ''}`,
}));
const readViewer = vi.fn(async () => fake.viewer);
vi.mock('./viewer-session', () => ({ readViewer }));
const ttsAllowed = vi.fn(async () => fake.ttsAllowed);
const actionAllowed = vi.fn(async () => fake.actionAllowed);
vi.mock('./viewer-rate-limit', () => ({ viewerTtsAllowed: ttsAllowed, viewerActionAllowed: actionAllowed }));
const roles = vi.fn(async () => fake.roles);
vi.mock('./viewer-roles', () => ({ viewerRewardRoles: roles }));
vi.mock('@refx/database', () => {
  const findByKey = async (_guildId: string, key: string) => {
    const row = fake.rows.find((r) => r.key === key);
    return row ? { id: row.id, userId: row.userId, status: 'CHECKING' as const } : null;
  };
  const store = {
    transaction: async <T,>(fn: (tx: unknown) => Promise<T>) => {
      const balances = new Map(fake.balances);
      const rows = [...fake.rows];
      try {
        return await fn({
          lock: async () => undefined,
          findByKey,
          usage: async () => fake.usage,
          spendPoints: async (_g: string, userId: string, amount: number) => {
            const have = fake.balances.get(userId) ?? 0;
            if (have < amount) return null;
            fake.balances.set(userId, have - amount);
            return have - amount;
          },
          createRequest: async (row: { userId: string; idempotencyKey: string; text: string; voice: string; cost: number }) => {
            if (fake.failInsert) throw new Error('insert failed');
            const id = `w${fake.rows.length + 1}`;
            fake.rows.push({ id, userId: row.userId, key: row.idempotencyKey, text: row.text, voice: row.voice, cost: row.cost });
            return { id };
          },
        });
      } catch (err) {
        fake.balances = balances;
        fake.rows = rows;
        throw err;
      }
    },
    findByKey,
    isDuplicateKey: () => false,
  };
  return {
    ttsWebStore: () => store,
    openTwitchStream: async () => fake.stream,
  };
});

const { sendTtsAction } = await import('./viewer-tts-actions');

const config = (tts: Record<string, unknown> = {}) =>
  twitchChatConfigSchema.parse({
    channel: 'thesleepyfroggo',
    points: { enabled: true, name: 'Ribbits' },
    rewards: { viewerSite: true, pricing: { vipDiscount: 20, modsFree: true } },
    tts: {
      enabled: true,
      voice: 'polly-brian',
      maxChars: 100,
      command: { cost: 2000 },
      web: { enabled: true, voices: ['polly-amy'] },
      ...tts,
    },
  });

const send = (text: unknown = 'hello pond', voice: unknown = 'polly-amy', key: unknown = KEY) =>
  sendTtsAction(GUILD, text, voice, key);

beforeEach(() => {
  fake.site = { guildId: GUILD, channel: 'thesleepyfroggo', config: config() };
  fake.viewer = { sub: '42', login: 'frogfan', name: 'FrogFan' };
  fake.ttsAllowed = true;
  fake.actionAllowed = true;
  fake.roles = { broadcaster: false, moderator: false, vip: false };
  fake.stream = { live: true, streamId: 's1' };
  fake.balances = new Map([['42', 5000]]);
  fake.usage = { active: 0, mine: 0, lastAt: null };
  fake.rows = [];
  fake.failInsert = false;
  fake.published = [];
  vi.clearAllMocks();
});

describe('sendTtsAction', () => {
  it('charges this viewer’s price, saves the request and nudges the bot', async () => {
    const result = await send('  hello   pond ');
    expect(result).toMatchObject({ ok: true, balance: 3000 });
    expect(result.message).toContain('2,000 Ribbits');
    expect(fake.rows).toEqual([{ id: 'w1', userId: '42', key: KEY, text: 'hello pond', voice: 'polly-amy', cost: 2000 }]);
    expect(fake.published).toEqual([[TWITCH_TTS_NUDGE_CHANNEL, JSON.stringify({ guildId: GUILD, requestId: 'w1' })]]);
    expect(loadSite).toHaveBeenCalledWith(GUILD, 'tts');
    expect(roles).toHaveBeenCalledWith(GUILD, 'thesleepyfroggo', '42', { fresh: true });
  });

  it('never charges twice for the same key', async () => {
    await send();
    const again = await send();
    expect(again.ok).toBe(true);
    expect(fake.balances.get('42')).toBe(3000);
    expect(fake.rows).toHaveLength(1);
    expect(fake.published).toHaveLength(1);
  });

  it('refuses a bad server id and an IP over its limit before reading anything', async () => {
    expect(await sendTtsAction('nope', 'hi', 'polly-amy', KEY)).toMatchObject({ ok: false, reason: 'unavailable' });
    expect(actionAllowed).not.toHaveBeenCalled();
    fake.actionAllowed = false;
    expect(await send()).toMatchObject({ ok: false, reason: 'rate_limited' });
    expect(loadSite).not.toHaveBeenCalled();
  });

  it('answers the same whether the site, TTS or its website option is off', async () => {
    fake.site = null;
    const off = await send();
    expect(off).toEqual({ ok: false, reason: 'unavailable', message: 'TTS can’t be sent here right now.' });
    expect(readViewer).not.toHaveBeenCalled();
  });

  it('needs a signed-in viewer under their own limits', async () => {
    fake.viewer = null;
    expect(await send()).toMatchObject({ ok: false, reason: 'signin' });
    fake.viewer = { sub: '42', login: 'frogfan', name: 'FrogFan' };
    fake.ttsAllowed = false;
    expect(await send()).toMatchObject({ ok: false, reason: 'rate_limited' });
    expect(ttsAllowed).toHaveBeenCalledWith(GUILD, '42', '203.0.113.9');
    expect(fake.rows).toHaveLength(0);
  });

  it('keeps chat’s gates: offline, too long, empty, voice, short, waiting, queue full, cooldown', async () => {
    fake.stream = { live: false, streamId: null };
    expect(await send()).toMatchObject({ reason: 'offline' });
    fake.stream = { live: true, streamId: 's1' };
    expect(await send('x'.repeat(101))).toMatchObject({ reason: 'too_long' });
    expect(await send('   ')).toMatchObject({ reason: 'empty' });
    expect(await send('hi', 'polly-joey')).toMatchObject({ reason: 'voice' });
    expect(await send('hi', 'polly-amy', 'short')).toMatchObject({ reason: 'invalid_key' });
    fake.usage = { active: 1, mine: 1, lastAt: null };
    expect(await send()).toMatchObject({ reason: 'waiting' });
    fake.usage = { active: 20, mine: 0, lastAt: null };
    expect(await send()).toMatchObject({ reason: 'queue_full' });
    fake.usage = { active: 0, mine: 0, lastAt: new Date() };
    const cooldown = await send();
    expect(cooldown).toMatchObject({ reason: 'cooldown' });
    expect(cooldown.message).toBe('You can send another TTS in 1:00.');
    fake.usage = { active: 0, mine: 0, lastAt: null };
    fake.balances.set('42', 10);
    expect(await send()).toMatchObject({ reason: 'short' });
    expect(fake.rows).toHaveLength(0);
    expect(fake.published).toHaveLength(0);
  });

  it('prices VIPs and mods like !tts', async () => {
    fake.roles = { broadcaster: false, moderator: false, vip: true };
    expect(await send()).toMatchObject({ ok: true, balance: 3400 });
    fake.roles = { broadcaster: false, moderator: true, vip: false };
    fake.usage = { active: 0, mine: 0, lastAt: new Date() };
    const mod = await send('hi', 'polly-brian', `${KEY}-2`);
    expect(mod).toMatchObject({ ok: true, balance: null });
    expect(fake.rows[1]?.cost).toBe(0);
  });

  it('says something went wrong (and charges nothing) when the database fails', async () => {
    fake.failInsert = true;
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await send()).toMatchObject({ ok: false, reason: 'error' });
    expect(fake.balances.get('42')).toBe(5000);
  });
});
