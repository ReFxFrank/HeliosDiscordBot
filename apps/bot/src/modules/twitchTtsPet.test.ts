import { twitchChatConfigSchema } from '@refx/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChannelState, ChatEvent, ChatRuntime } from './twitchChatRuntime';

/** The stream pet: "!say …" in chat when the overlay starts reading a message, and no loop. */

const ID = '0f6b2a8e-5d7c-4b1e-9a3f-2c8d1e6b7a90';
const rows = vi.hoisted(() => ({
  list: [] as {
    id: string;
    guildId: string;
    status: string;
    text: string;
    playedAt?: Date;
  }[],
}));
vi.mock('@refx/database', async (original) => ({
  ...(await original<object>()),
  prisma: {
    twitchTtsMessage: {
      findFirst: async ({
        where,
      }: {
        where: {
          id: string;
          guildId: string;
          OR: { status: string; playedAt?: { gte: Date } }[];
        };
      }) =>
        rows.list.find(
          (r) =>
            r.id === where.id &&
            r.guildId === where.guildId &&
            where.OR.some(
              (o) =>
                o.status === r.status &&
                (!o.playedAt || (r.playedAt !== undefined && r.playedAt >= o.playedAt.gte)),
            ),
        ) ?? null,
    },
  },
}));

const { PET_RETRY_MS, PET_SEND_TRIES, tellPet } = await import('./twitchTtsPet');
const { ttsOnCheer, ttsOnNotification, ttsOnRedemption } = await import('./twitchChatTts');

function setup(tts: Record<string, unknown> = {}) {
  const config = twitchChatConfigSchema.parse({
    points: { enabled: true },
    tts: {
      enabled: true,
      pet: { enabled: true },
      bits: { enabled: true, min: 1 },
      resub: { enabled: true },
      ...tts,
    },
  });
  const state = {
    guildId: 'g1',
    broadcasterId: 'b1',
    login: 'froggo',
    config,
    blocked: { terms: [], lookalikes: {} },
    cooldowns: new Map(),
  } as unknown as ChannelState;
  const keys = new Set<string>();
  const send = vi.fn(async (_state: ChannelState, _line: string) => 'sent' as string);
  const enqueue = vi.fn(async () => ({ ok: true }));
  const rt = {
    ctx: {
      logger: { warn: vi.fn() },
      redis: {
        set: async (key: string) => (keys.has(key) ? null : (keys.add(key), 'OK')),
      },
    },
    send,
    say: vi.fn(),
    tts: { guard: <T>(work: () => Promise<T>) => work(), enqueue },
  } as unknown as ChatRuntime;
  const start = (message: unknown = { guildId: 'g1', id: ID }) =>
    tellPet(rt, [state], typeof message === 'string' ? message : JSON.stringify(message));
  return { rt, state, send, enqueue, start, lines: () => send.mock.calls.map((call) => call[1]) };
}

beforeEach(() => {
  rows.list = [{ id: ID, guildId: 'g1', status: 'playing', text: 'hello pond' }];
});

describe('tellPet', () => {
  it('sends the command with the words that are being read', async () => {
    const { start, lines } = setup();
    await start();
    expect(lines()).toEqual(['!say hello pond']);
  });

  it('uses the set command and length', async () => {
    rows.list[0]!.text = 'hello to everybody in the pond';
    const { start, lines } = setup({ pet: { enabled: true, command: 'speak', maxChars: 12 } });
    await start();
    expect(lines()).toEqual(['!speak hello to…']);
  });

  it('sends it once, also when two overlays play it or it is read again', async () => {
    const { start, lines } = setup();
    await Promise.all([start(), start()]);
    await start();
    expect(lines()).toHaveLength(1);
  });

  it('never shows a message that isn’t playing', async () => {
    for (const status of ['pending', 'queued', 'rejected', 'skipped', 'expired', 'failed']) {
      rows.list[0]!.status = status;
      const { start, send } = setup();
      await start();
      expect(send, status).not.toHaveBeenCalled();
    }
  });

  it('shows a short clip that just ended, but never an old one again', async () => {
    rows.list[0]!.status = 'played';
    for (const [ago, times] of [
      [2_000, 1],
      [3_600_000, 0],
    ] as const) {
      rows.list[0]!.playedAt = new Date(Date.now() - ago);
      const { start, send } = setup();
      await start();
      expect(send).toHaveBeenCalledTimes(times);
    }
  });

  it('never shows a word blocked while the message waited', async () => {
    const { start, send } = setup({ blockedWords: ['pond'] });
    await start();
    expect(send).not.toHaveBeenCalled();
  });

  it('does nothing with the pet or TTS off, for another server, or for rubbish', async () => {
    for (const off of [{ pet: { enabled: false } }, { enabled: false }]) {
      const { start, send } = setup(off);
      await start();
      expect(send).not.toHaveBeenCalled();
    }
    const { start, send } = setup();
    for (const bad of [
      { guildId: 'g2', id: ID },
      { guildId: 'g1', id: 'other' },
      {},
      'null',
      '{',
      '[]',
    ])
      await start(bad);
    expect(send).not.toHaveBeenCalled();
  });

  it('tries again only when the bot is out of messages for a moment', async () => {
    vi.useFakeTimers();
    try {
      const { start, send } = setup();
      send.mockResolvedValue('budget');
      const done = start();
      await vi.advanceTimersByTimeAsync(PET_RETRY_MS * (PET_SEND_TRIES + 1));
      await done;
      expect(send).toHaveBeenCalledTimes(PET_SEND_TRIES);
    } finally {
      vi.useRealTimers();
    }
    const { start, send } = setup();
    send.mockResolvedValue('failed');
    await start();
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('survives a broken connection', async () => {
    const { start, send, rt } = setup();
    send.mockRejectedValue(new Error('down'));
    await expect(start()).resolves.toBeUndefined();
    expect(rt.ctx.logger.warn).toHaveBeenCalled();
  });
});

describe('the pet’s command never starts a message', () => {
  const cheer = (text: string) =>
    ({
      chatter_user_id: '42',
      chatter_user_login: 'frogfan',
      chatter_user_name: 'FrogFan',
      cheer: { bits: 100 },
      message: { text, fragments: [{ type: 'text', text }] },
    }) as unknown as ChatEvent;
  const resub = (text: string) =>
    ({
      notice_type: 'resub',
      chatter_user_id: '42',
      chatter_user_login: 'frogfan',
      chatter_user_name: 'FrogFan',
      message: { text, fragments: [{ type: 'text', text }] },
    }) as never;
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  it('not from a cheer or a resub', async () => {
    const { rt, state, enqueue } = setup();
    ttsOnCheer(rt, state, cheer('!say hello Cheer100'));
    ttsOnNotification(rt, state, resub('!SAY hello'));
    await settle();
    expect(enqueue).not.toHaveBeenCalled();
    ttsOnCheer(rt, state, cheer('hello Cheer100'));
    ttsOnNotification(rt, state, resub('hello'));
    await settle();
    expect(enqueue).toHaveBeenCalledTimes(2);
  });

  it('not from the reward, which gives the points back', async () => {
    const { rt, state, enqueue } = setup({ reward: { enabled: true, title: 'Say it' } });
    const cancelRedemption = vi.fn(async () => true);
    Object.assign(rt.tts, { cancelRedemption });
    const redeem = (user_input: string) =>
      ttsOnRedemption(rt, state, {
        id: 'r1',
        user_id: '42',
        user_login: 'frogfan',
        user_name: 'FrogFan',
        user_input,
        reward: { id: 'w1', title: 'Say it' },
      });
    redeem('!say hello');
    await settle();
    expect(enqueue).not.toHaveBeenCalled();
    expect(cancelRedemption).toHaveBeenCalledWith(state, { id: 'r1', rewardId: 'w1' });
    expect(rt.say).toHaveBeenCalledWith(state, expect.stringContaining('were refunded'));
    redeem('hello');
    await settle();
    expect(enqueue).toHaveBeenCalledTimes(1);
  });

  it('but is ordinary text while there is no pet', async () => {
    const { rt, state, enqueue } = setup({ pet: { enabled: false } });
    ttsOnCheer(rt, state, cheer('!say hello'));
    await settle();
    expect(enqueue).toHaveBeenCalledTimes(1);
  });
});
