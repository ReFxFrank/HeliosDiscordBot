import { twitchChatConfigSchema, type TwitchPermission } from '@refx/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChannelState, ChatRuntime } from './twitchChatRuntime';
import type { TtsEnqueueResult } from './twitchTts';

// The points table is faked; nothing here touches the database.
const spendPoints = vi.fn(async (_guildId: string, _userId: string, _amount: number) => 1000 as number | null);
vi.mock('./twitchPointsData', () => ({ spendPoints }));

const { handleTtsCommand } = await import('./twitchChatTts');

/** !tts in chat: the price follows the Rewards page's role pricing, like the website. */

function setup(enqueued: TtsEnqueueResult = { ok: true, id: 'm1', position: 1, status: 'queued' }) {
  const config = twitchChatConfigSchema.parse({
    points: { enabled: true, name: 'Ribbits' },
    rewards: { pricing: { vipDiscount: 25, modsFree: true } },
    tts: { enabled: true, command: { enabled: true, cost: 2000 } },
  });
  const state = { guildId: 'g1', config, cooldowns: new Map<string, number>() } as unknown as ChannelState;
  const replies: string[] = [];
  const enqueue = vi.fn(async () => enqueued);
  const rt = {
    tts: { guard: <T>(fn: () => Promise<T>) => fn(), enqueue, control: vi.fn() },
    respond: vi.fn(async (_s: unknown, _c: unknown, message: string) => void replies.push(message)),
  } as unknown as ChatRuntime;
  const run = (level: TwitchPermission, text = 'hello pond') =>
    handleTtsCommand(rt, state, { id: '42', login: 'frogfan', name: 'FrogFan', level }, text.split(' '), text);
  return { run, replies, enqueue };
}

beforeEach(() => spendPoints.mockClear());

describe('!tts pricing', () => {
  it('charges viewers the full cost', async () => {
    const { run, enqueue, replies } = setup();
    await run('everyone');
    expect(spendPoints).toHaveBeenCalledWith('g1', '42', 2000);
    expect(enqueue).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ cost: 2000, exempt: false }));
    expect(replies).toEqual(['queued for TTS (#1).']);
  });

  it('gives VIPs their discount and refunds exactly that', async () => {
    const { run, enqueue, replies } = setup({ ok: false, reason: 'The TTS queue is full.', refunded: true });
    await run('vip');
    expect(spendPoints).toHaveBeenCalledWith('g1', '42', 1500);
    expect(enqueue).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ cost: 1500 }));
    expect(replies).toEqual(['The TTS queue is full. You got your 1,500 Ribbits back.']);
  });

  it('lets mods and the broadcaster send for free when mods are free', async () => {
    for (const level of ['moderator', 'broadcaster'] as const) {
      const { run, enqueue } = setup();
      await run(level);
      expect(enqueue).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ cost: 0, exempt: true }));
    }
    expect(spendPoints).not.toHaveBeenCalled();
  });

  it('shows each viewer their own price in the usage reply', async () => {
    const { run, replies } = setup();
    await run('vip', '');
    expect(replies).toEqual(['Usage: !tts <message> (costs 1,500 Ribbits).']);
  });

  it('keeps the “you need” wording when a viewer is short', async () => {
    spendPoints.mockResolvedValueOnce(null);
    const { run, enqueue, replies } = setup();
    await run('subscriber');
    expect(enqueue).not.toHaveBeenCalled();
    expect(replies).toEqual(['you need 2,000 Ribbits for TTS.']);
  });
});
