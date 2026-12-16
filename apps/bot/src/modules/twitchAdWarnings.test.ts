import { twitchChatConfigSchema } from '@refx/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AD_BREAK_END_STALE_MS, AD_WARNING_TICK_MS, adBreakEndKey } from '../lib/twitchChat/ads';
import { TwitchAdWarnings } from './twitchAdWarnings';
import type { ChannelState, ChatRuntime } from './twitchChatRuntime';

const mocks = vi.hoisted(() => {
  const store = new Map<string, string>();
  return {
    store,
    announce: vi.fn(async (..._args: unknown[]) => {}),
    redisSet: vi.fn(async (..._args: unknown[]) => 'OK' as string | null),
    redisGet: vi.fn(async (key: string) => store.get(key) ?? null),
    redisDel: vi.fn(async (key: string) => (store.delete(key) ? 1 : 0)),
  };
});
// Hoisted above the imports by vitest.
vi.mock('../services/redis', () => ({
  redis: { set: mocks.redisSet, get: mocks.redisGet, del: mocks.redisDel },
}));
vi.mock('./twitchChatAlerts', () => ({ announce: mocks.announce }));

const START = 1_800_000_000_000;
const AD_AT = START + 200_000;

interface Reply {
  status: number;
  /** How long Twitch takes to answer. */
  takesMs?: number;
}

function setup(leadSeconds = 60) {
  const replies: Reply[] = [];
  const request = vi.fn(async () => {
    const reply = replies.shift() ?? { status: 200 };
    if (reply.takesMs) vi.setSystemTime(Date.now() + reply.takesMs);
    return reply.status === 200
      ? { status: 200, data: { data: [{ next_ad_at: AD_AT / 1000, duration: 90 }] } }
      : { status: reply.status, data: null, message: 'nope' };
  });
  const rt = {
    ctx: { logger: { warn: vi.fn() } },
    broadcasterHelix: vi.fn(async () => ({ request })),
  } as unknown as ChatRuntime;
  const state = {
    broadcasterId: 'b1',
    login: 'chan',
    live: true,
    config: twitchChatConfigSchema.parse({
      alerts: { adWarning: { enabled: true } },
      alertOptions: { adWarningSeconds: leadSeconds },
    }),
  } as unknown as ChannelState;
  const warnings = new TwitchAdWarnings(rt);
  /** Run ticks every 5 s from `from` until `until` (ms since START). */
  const run = async (from: number, until: number) => {
    for (let t = from; t <= until; t += AD_WARNING_TICK_MS) {
      vi.setSystemTime(START + t);
      await warnings.tick([state]);
    }
  };
  return { replies, request, run };
}

describe('TwitchAdWarnings', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    mocks.announce.mockClear();
    mocks.redisSet.mockClear();
  });
  afterEach(() => vi.useRealTimers());

  it('warns once, about the lead time before the ad', async () => {
    const { run } = setup();
    await run(0, 199_000);
    expect(mocks.announce).toHaveBeenCalledTimes(1);
    expect(mocks.announce.mock.calls[0]?.[3]).toEqual({
      timeleft: '1 minute',
      seconds: 60,
      duration: 90,
    });
  });

  it('still warns when the confirm request fails', async () => {
    const { replies, run } = setup();
    // Fetched at 0, 60 and 120 s; the confirm fetch at 140 s (ad at 200 s) fails.
    replies.push({ status: 200 }, { status: 200 }, { status: 200 }, { status: 503 });
    await run(0, 199_000);
    expect(mocks.announce).toHaveBeenCalledTimes(1);
  });

  it('still warns when the regular refresh and the confirm both time out', async () => {
    const { replies, run } = setup();
    replies.push({ status: 200 }, { status: 200 }, { status: 0 }, { status: 0 }, { status: 0 });
    await run(0, 199_000);
    expect(mocks.announce).toHaveBeenCalledTimes(1);
  });

  it('reports the time left after a slow request, not before it', async () => {
    const { replies, run } = setup();
    // The confirm fetch at 140 s takes 12 s to answer.
    replies.push(
      { status: 200 },
      { status: 200 },
      { status: 200 },
      { status: 200, takesMs: 12_000 },
    );
    await run(0, 140_000);
    expect(mocks.announce).toHaveBeenCalledTimes(1);
    expect(mocks.announce.mock.calls[0]?.[3]).toMatchObject({ seconds: 48 });
  });

  it('warns at the shortest lead even when a tick is lost', async () => {
    const { run } = setup(15);
    await run(0, 180_000);
    // The tick at 185 s (15 s left) is skipped; 190 s still has time to warn.
    await run(190_000, 199_000);
    expect(mocks.announce).toHaveBeenCalledTimes(1);
  });
});

describe('Ad break over', () => {
  const END = START + 90_000;

  function setupEnd({ enabled = true, live = true } = {}) {
    const rt = {
      ctx: { logger: { warn: vi.fn() } },
      broadcasterHelix: vi.fn(async () => null),
    } as unknown as ChatRuntime;
    const state = {
      broadcasterId: 'b1',
      login: 'chan',
      live,
      config: twitchChatConfigSchema.parse({ alerts: { adBreakEnd: { enabled } } }),
    } as unknown as ChannelState;
    mocks.store.set(adBreakEndKey('b1'), JSON.stringify({ endsAt: END, duration: 90 }));
    const warnings = new TwitchAdWarnings(rt);
    const at = (ms: number) => warnings.tick([state], ms);
    return { at, state };
  }

  beforeEach(() => {
    mocks.store.clear();
    mocks.announce.mockClear();
  });

  it('posts once when the break’s time is up', async () => {
    const { at } = setupEnd();
    await at(END - 5_000);
    expect(mocks.announce).not.toHaveBeenCalled();
    await at(END + 2_000);
    await at(END + 7_000);
    expect(mocks.announce).toHaveBeenCalledTimes(1);
    expect(mocks.announce.mock.calls[0]?.[2]).toBe('adBreakEnd');
    expect(mocks.announce.mock.calls[0]?.[3]).toEqual({ duration: 90 });
    expect(mocks.store.has(adBreakEndKey('b1'))).toBe(false);
  });

  it('drops an end long past instead of posting it late', async () => {
    const { at } = setupEnd();
    await at(END + AD_BREAK_END_STALE_MS + 1_000);
    expect(mocks.announce).not.toHaveBeenCalled();
    expect(mocks.store.has(adBreakEndKey('b1'))).toBe(false);
  });

  it('stays quiet once the stream has ended', async () => {
    const { at } = setupEnd({ live: false });
    await at(END + 1_000);
    expect(mocks.announce).not.toHaveBeenCalled();
  });

  it('leaves the saved end alone while the alert is off', async () => {
    const { at } = setupEnd({ enabled: false });
    await at(END + 1_000);
    expect(mocks.announce).not.toHaveBeenCalled();
    expect(mocks.store.has(adBreakEndKey('b1'))).toBe(true);
  });

  it('posts only once when two bots race for it', async () => {
    const one = setupEnd();
    const two = new TwitchAdWarnings({
      ctx: { logger: { warn: vi.fn() } },
      broadcasterHelix: vi.fn(async () => null),
    } as unknown as ChatRuntime);
    await Promise.all([one.at(END + 1_000), two.tick([one.state], END + 1_000)]);
    expect(mocks.announce).toHaveBeenCalledTimes(1);
  });
});
