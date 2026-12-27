import { TWITCH_TTS_STARTED_CHANNEL } from '@refx/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** The stream pet's web side: the overlay's "started" call and the Test pet button. */

const GUILD = '1569957462147080303';
const ID = '0f6b2a8e-5d7c-4b1e-9a3f-2c8d1e6b7a90';

const fake = vi.hoisted(() => ({
  config: {} as unknown,
  moduleOn: true,
  overlay: 1,
  paused: null as string | null,
  published: [] as [string, string][],
  canManage: true,
  bot: [] as unknown[][],
  answer: { ok: true, message: 'Queued (#1).' },
}));

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('./auth-guards', () => ({
  requireSession: async () => ({ user: { id: '123456789012345678' } }),
  assertCanManage: async () => {
    if (!fake.canManage) throw new Error('Forbidden');
  },
}));
vi.mock('./audit', () => ({ writeAuditLog: vi.fn() }));
vi.mock('./config-core', () => ({ applyModuleConfig: vi.fn() }));
vi.mock('./tts-review', () => ({ quotedTts: vi.fn(), reviewTtsMessage: vi.fn() }));
vi.mock('./redis', () => ({
  getRedis: () => ({
    set: async () => 'OK',
    exists: async () => fake.overlay,
    get: async () => fake.paused,
    publish: async (channel: string, message: string) => {
      fake.published.push([channel, message]);
      return 1;
    },
  }),
}));
vi.mock('./twitch-chat-actions', () => ({
  runTwitchBotCommand: async (...args: unknown[]) => {
    fake.bot.push(args);
    return fake.answer;
  },
}));
vi.mock('@refx/database', () => ({
  verifyOverlayLinkKey: async (key: string) => (key === 'good' ? GUILD : null),
  prisma: {
    guildModuleConfig: {
      findUnique: async () => ({
        config: { points: { enabled: true }, ...(fake.config as object) },
        enabled: fake.moduleOn,
      }),
    },
  },
}));

const { POST } = await import('../app/api/tts/[key]/route');
const { sendTtsPetTest } = await import('./twitch-tts-actions');

const started = async (key = 'good', id: unknown = ID) => {
  const res = await POST(
    new Request('http://x/api/tts/k', {
      method: 'POST',
      body: JSON.stringify({ action: 'started', id }),
    }),
    { params: Promise.resolve({ key }) },
  );
  return { status: res.status, body: (await res.json()) as { ok?: boolean } };
};

beforeEach(() => {
  Object.assign(fake, {
    config: { tts: { enabled: true, pet: { enabled: true } } },
    moduleOn: true,
    overlay: 1,
    paused: null,
    published: [],
    canManage: true,
    bot: [],
    answer: { ok: true, message: 'Queued (#1).' },
  });
});

describe('the overlay’s started call', () => {
  it('tells the bot which message began', async () => {
    expect(await started()).toEqual({ status: 200, body: { ok: true } });
    expect(fake.published).toEqual([
      [TWITCH_TTS_STARTED_CHANNEL, JSON.stringify({ guildId: GUILD, id: ID })],
    ]);
  });

  it('tells nobody without a pet, without the link’s key or without a message', async () => {
    expect((await started('bad')).status).toBe(404);
    expect((await started('good', 'no id!')).status).toBe(400);
    fake.config = { tts: { enabled: true } };
    expect((await started()).status).toBe(200);
    expect(fake.published).toEqual([]);
  });
});

describe('Test pet', () => {
  it('reads a line like any test, with another one the next time', async () => {
    const first = await sendTtsPetTest(GUILD);
    expect(first).toEqual({ ok: true, message: expect.stringContaining('!say') });
    await sendTtsPetTest(GUILD);
    expect(fake.bot.map((call) => call[1])).toEqual(['ttsTest', 'ttsTest']);
    expect(fake.bot[0]?.[2]).not.toEqual(fake.bot[1]?.[2]);
  });

  it('says why nothing would happen instead of queueing it', async () => {
    fake.overlay = 0;
    expect((await sendTtsPetTest(GUILD)).message).toMatch(/isn’t open in OBS/);
    fake.overlay = 1;
    fake.paused = '1';
    expect((await sendTtsPetTest(GUILD)).message).toMatch(/paused/);
    fake.paused = null;
    fake.config = { tts: { enabled: true } };
    expect((await sendTtsPetTest(GUILD)).message).toMatch(/pet on/);
    fake.config = { tts: { pet: { enabled: true } } };
    expect((await sendTtsPetTest(GUILD)).message).toMatch(/speech on/);
    expect(fake.bot).toEqual([]);
  });

  it('mentions the approval, passes on a refusal and needs dashboard access', async () => {
    fake.config = { tts: { enabled: true, requireApproval: true, pet: { enabled: true } } };
    expect((await sendTtsPetTest(GUILD)).message).toMatch(/Approve/);
    fake.answer = { ok: false, message: 'The text to speech queue is full, try again soon.' };
    expect(await sendTtsPetTest(GUILD)).toEqual(fake.answer);
    fake.canManage = false;
    await expect(sendTtsPetTest(GUILD)).rejects.toThrow('Forbidden');
  });
});
