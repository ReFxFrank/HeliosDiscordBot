import type * as Database from '@refx/database';
import { twitchChatConfigSchema } from '@refx/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { compileBlockedTerms } from '../lib/twitchChat/filters';
import type { ChannelState, ChatRuntime } from './twitchChatRuntime';
import type { TtsSpeech } from './twitchTts';

/**
 * A website TTS request through the real queue: TwitchTts.enqueue, its
 * refund of a web request, createTtsMessage and the real markTtsWebQueued
 * and refundTtsWebRequest (@refx/database), on an in-memory database whose
 * transactions roll back when they throw. Only the voice engine is faked.
 * The rule under test: a request is queued or refunded, once, never both.
 */

interface WebRow {
  id: string;
  guildId: string;
  userId: string;
  login: string;
  displayName: string;
  text: string;
  cost: number;
  status: 'CHECKING' | 'QUEUED' | 'REFUNDED';
  refundReason: string | null;
  refundDetail: string | null;
  ttsMessageId: string | null;
  leaseUntil: Date | null;
  resolvedAt: Date | null;
}

interface MessageRow {
  id: string;
  guildId: string;
  userId: string;
  status: string;
  voice: string;
  createdAt: Date;
}

const db = vi.hoisted(() => {
  const data = {
    requests: [] as WebRow[],
    messages: [] as MessageRow[],
    /** userId → points. */
    points: new Map<string, number>(),
  };
  const matches = (row: Record<string, unknown>, where: Record<string, unknown>) =>
    Object.entries(where).every(([key, want]) => {
      const value = row[key];
      if (want && typeof want === 'object' && 'in' in want) return (want.in as unknown[]).includes(value);
      if (want && typeof want === 'object' && 'lte' in want) return (value as Date) <= (want.lte as Date);
      return value === want;
    });
  const client = {
    twitchTtsMessage: {
      count: async ({ where }: { where: Record<string, unknown> }) =>
        data.messages.filter((row) => matches(row as unknown as Record<string, unknown>, where)).length,
      create: async ({ data: row }: { data: Omit<MessageRow, 'createdAt'> }) => {
        const created = { ...row, createdAt: new Date() };
        data.messages.push(created);
        return { id: created.id, createdAt: created.createdAt };
      },
    },
    twitchTtsWebRequest: {
      updateMany: async ({ where, data: patch }: { where: Record<string, unknown>; data: Partial<WebRow> }) => {
        const hit = data.requests.filter((row) => matches(row as unknown as Record<string, unknown>, where));
        for (const row of hit) Object.assign(row, patch);
        return { count: hit.length };
      },
      findUnique: async ({ where }: { where: { id: string } }) => {
        const row = data.requests.find((r) => r.id === where.id);
        return row ? { ...row } : null;
      },
    },
    /** givePointsBack's two statements: the balance before, then the upsert. */
    $queryRaw: async (strings: TemplateStringsArray, ...values: unknown[]) => {
      const userId = values[1] as string;
      if (!strings.join('?').includes('INSERT')) {
        return data.points.has(userId) ? [{ points: data.points.get(userId) }] : [];
      }
      const next = Math.min((data.points.get(userId) ?? 0) + Number(values[4]), Number(values[5]));
      data.points.set(userId, next);
      return [{ points: next }];
    },
    /** Interactive transactions: everything a throwing one did is undone. */
    $transaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => {
      const saved = {
        requests: data.requests.map((row) => ({ ...row })),
        messages: data.messages.map((row) => ({ ...row })),
        points: new Map(data.points),
      };
      try {
        return await fn(client);
      } catch (err) {
        data.requests = saved.requests;
        data.messages = saved.messages;
        data.points = saved.points;
        throw err;
      }
    },
  };
  return { data, client };
});

vi.mock('@refx/database', async (importOriginal) => {
  const actual = await importOriginal<typeof Database>();
  return {
    ...actual,
    prisma: db.client,
    // The real refund, on the in-memory database (it defaults to the real client).
    refundTtsWebRequest: (input: Parameters<typeof actual.refundTtsWebRequest>[0]) =>
      actual.refundTtsWebRequest(input, db.client as never),
  };
});

const { refundTtsWebRequest } = await import('@refx/database');
const { TwitchTts } = await import('./twitchTts');

const WAV = (() => {
  // A tiny valid WAV: 44-byte header, one second of silence at 8 kHz.
  const samples = 8_000;
  const buf = Buffer.alloc(44 + samples * 2);
  buf.write('RIFF', 0, 'ascii');
  buf.writeUInt32LE(36 + samples * 2, 4);
  buf.write('WAVE', 8, 'ascii');
  buf.write('fmt ', 12, 'ascii');
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(8_000, 24);
  buf.writeUInt32LE(16_000, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36, 'ascii');
  buf.writeUInt32LE(samples * 2, 40);
  return buf;
})();

function setup() {
  const config = twitchChatConfigSchema.parse({
    channel: 'thesleepyfroggo',
    points: { enabled: true, name: 'Ribbits' },
    rewards: { viewerSite: true },
    tts: {
      enabled: true,
      blockedWords: ['soup'],
      userCooldown: 30,
      web: { enabled: true, voices: ['polly-amy'] },
    },
  });
  const state = {
    guildId: 'g1',
    broadcasterId: 'b1',
    login: 'thesleepyfroggo',
    live: true,
    config,
    blocked: compileBlockedTerms(config.blockedTerms),
    cooldowns: new Map<string, number>(),
    permits: new Map<string, number>(),
  } as unknown as ChannelState;
  const logged: string[] = [];
  const redis = { set: vi.fn(async () => 'OK'), del: vi.fn(async () => 1) };
  const rt = {
    ctx: { logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() }, redis },
    points: { ignored: () => false },
    channelState: () => state,
    log: vi.fn(async (_s: unknown, entry: { detail: string }) => {
      logged.push(entry.detail);
      return 'log1';
    }),
  } as unknown as ChatRuntime;
  const tts = new TwitchTts(rt);
  const speak = vi.fn(async (): Promise<TtsSpeech> => ({ audio: WAV, voice: 'polly-amy' }));
  (tts as unknown as { speakMessage: typeof speak }).speakMessage = speak;
  const request = (extra: Partial<WebRow> = {}): WebRow => {
    const row: WebRow = {
      id: `w${db.data.requests.length + 1}`,
      guildId: 'g1',
      userId: '42',
      login: 'frogfan',
      displayName: 'FrogFan',
      text: 'hello pond',
      cost: 2000,
      status: 'CHECKING',
      refundReason: null,
      refundDetail: null,
      ttsMessageId: null,
      leaseUntil: new Date(Date.now() + 120_000),
      resolvedAt: null,
      ...extra,
    };
    db.data.requests.push(row);
    return row;
  };
  const send = (row: WebRow) =>
    tts.enqueue(state, {
      source: 'web',
      user: { id: row.userId, login: row.login, name: row.displayName },
      text: row.text,
      cost: row.cost,
      voice: 'polly-amy',
      web: { requestId: row.id },
    });
  const find = (id: string) => db.data.requests.find((row) => row.id === id);
  return { tts, state, speak, logged, request, send, find };
}

beforeEach(() => {
  db.data.requests = [];
  db.data.messages = [];
  db.data.points = new Map([['42', 100]]);
});

describe('a website TTS request through the real queue', () => {
  it('becomes a message and is marked queued in the same transaction, in the picked voice', async () => {
    const { request, send, find, speak } = setup();
    const row = request();
    const result = await send(row);
    expect(result).toMatchObject({ ok: true, position: 1, status: 'queued' });
    expect(speak).toHaveBeenCalledWith(expect.objectContaining({ voice: 'polly-amy', text: 'hello pond' }));
    expect(db.data.messages).toHaveLength(1);
    expect(db.data.messages[0]).toMatchObject({ source: 'web', voice: 'polly-amy' });
    expect(find(row.id)).toMatchObject({ status: 'QUEUED', ttsMessageId: db.data.messages[0]?.id });
    // Held for its chat line by the bot that queued it.
    expect(find(row.id)?.leaseUntil?.getTime()).toBeGreaterThan(Date.now());
    // Nothing given back: it'll be read (or refunded by the queue's settlement).
    expect(db.data.points.get('42')).toBe(100);
  });

  it('rolls the message back when the request was refunded while its voice was made, and pays back once', async () => {
    const { request, send, find, speak, tts, state } = setup();
    const row = request();
    speak.mockImplementationOnce(async () => {
      // The stale sweep (another bot, or this one) refunds it meanwhile.
      await refundTtsWebRequest({ id: row.id, reason: 'not_processed', pointsMax: 1_000_000 });
      return { audio: WAV, voice: 'polly-amy' };
    });
    const result = await send(row);
    expect(result).toMatchObject({ ok: false, refunded: false });
    // No message left behind, so the queue's settlement can't refund it again.
    expect(db.data.messages).toHaveLength(0);
    expect(find(row.id)).toMatchObject({ status: 'REFUNDED', refundReason: 'not_processed', ttsMessageId: null });
    expect(db.data.points.get('42')).toBe(2100);
    // Its cooldown was given back with it: the viewer can send again straight away.
    const next = await tts.enqueue(state, {
      source: 'web',
      user: { id: '42', login: 'frogfan', name: 'FrogFan' },
      text: 'again',
      cost: 0,
    });
    expect(next).toMatchObject({ ok: true });
  });

  it('refunds a refusal once, through the request, with the queue’s own words', async () => {
    const { request, send, find, logged } = setup();
    const row = request({ text: 'i love soup' });
    const result = await send(row);
    expect(result).toMatchObject({ ok: false, refunded: true });
    expect(find(row.id)).toMatchObject({ status: 'REFUNDED', refundReason: 'refused' });
    expect(find(row.id)?.refundDetail).toMatch(/blocked/i);
    expect(db.data.points.get('42')).toBe(2100);
    expect(logged[0]).toContain('Website:');
    // The same request again (a second bot, a retry): nothing more is given back.
    const again = await send(row);
    expect(again).toMatchObject({ ok: false, refunded: false });
    expect(db.data.points.get('42')).toBe(2100);
    expect(db.data.messages).toHaveLength(0);
  });

  it('never refunds a request that was already queued', async () => {
    const { request, send, find } = setup();
    const row = request();
    await send(row);
    expect(find(row.id)?.status).toBe('QUEUED');
    // A second enqueue of the same request (a lease that ran out): refused by
    // the per-viewer rules, and the queued request isn't touched or paid back.
    const second = await send(row);
    expect(second.ok).toBe(false);
    expect(find(row.id)?.status).toBe('QUEUED');
    expect(db.data.points.get('42')).toBe(100);
    expect(db.data.messages).toHaveLength(1);
  });
});
