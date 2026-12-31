import { rewardAlertsKey, twitchChatConfigSchema } from '@refx/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { compileBlockedTerms } from '../lib/twitchChat/filters';
import type { ChannelState, ChatRuntime } from './twitchChatRuntime';
import { rewardAlertFor, sendRewardAlert, type RewardAlertRedeem } from './twitchRewardAlerts';

// Redis is a spy: the pushed events are read back from its eval calls.
const fake = vi.hoisted(() => ({ fail: false, calls: [] as unknown[][] }));
vi.mock('../services/redis', () => ({
  redis: {
    eval: vi.fn(async (...args: unknown[]) => {
      if (fake.fail) throw new Error('redis down');
      fake.calls.push(args);
      return fake.calls.length;
    }),
  },
}));

function state(rewards: Record<string, unknown> = {}) {
  const config = twitchChatConfigSchema.parse({
    channel: 'chan',
    points: { enabled: true, name: 'Ribbits' },
    blockedTerms: { terms: [{ id: 't1', phrase: 'badword' }] },
    rewards,
  });
  return {
    guildId: 'g1',
    broadcasterId: 'b1',
    login: 'chan',
    config,
    blocked: compileBlockedTerms(config.blockedTerms),
  } as unknown as ChannelState;
}

const redeem = (over: Partial<RewardAlertRedeem> = {}): RewardAlertRedeem => ({
  id: 'r1',
  source: 'chat',
  viewer: 'FrogFan',
  reward: {
    title: 'Pick a song',
    color: '#ff6905',
    icon: '',
    input: 'required',
    sound: 'none',
    soundVolume: 40,
  },
  title: 'Pick a song',
  cost: 500,
  input: 'Never Gonna Give You Up',
  ...over,
});

beforeEach(() => {
  fake.fail = false;
  fake.calls.length = 0;
});

describe('rewardAlertFor', () => {
  it('builds the card from the redeem and the channel’s currency', () => {
    expect(rewardAlertFor(state(), redeem())).toEqual({
      type: 'reward',
      id: 'r1',
      source: 'chat',
      viewer: 'FrogFan',
      reward: 'Pick a song',
      cost: 500,
      currency: 'Ribbits',
      input: 'Never Gonna Give You Up',
      color: '#FF6905',
      icon: null,
      sound: 'none',
      soundVolume: 40,
    });
  });

  it('drops text with a blocked term but still shows the alert', () => {
    const alert = rewardAlertFor(state(), redeem({ input: 'play B4DW0RD please' }));
    expect(alert).toMatchObject({ reward: 'Pick a song', input: null });
  });

  it('leaves the text out when “Show what viewers typed” is off', () => {
    const alert = rewardAlertFor(state({ overlay: { showInput: false } }), redeem());
    expect(alert?.input).toBeNull();
  });

  it('sends nothing while on-screen alerts are off', () => {
    expect(rewardAlertFor(state({ overlay: { enabled: false } }), redeem())).toBeNull();
  });

  it('uses the saved title and the default look when the reward was deleted since', () => {
    const alert = rewardAlertFor(state(), redeem({ reward: undefined, title: 'Old reward' }));
    expect(alert).toMatchObject({ reward: 'Old reward', color: '#9147FF', icon: null });
  });
});

describe('sendRewardAlert', () => {
  const rt = () => ({ ctx: { logger: { warn: vi.fn() } } }) as unknown as ChatRuntime;

  it('pushes the alert on the channel’s alert list', async () => {
    await sendRewardAlert(rt(), state(), redeem());
    expect(fake.calls).toHaveLength(1);
    const [, , key, , body] = fake.calls[0] as [string, number, string, string, string];
    expect(key).toBe(rewardAlertsKey('g1'));
    expect(JSON.parse(body)).toMatchObject({ type: 'reward', id: 'r1', viewer: 'FrogFan' });
  });

  it('pushes nothing while the alerts are off', async () => {
    await sendRewardAlert(rt(), state({ overlay: { enabled: false } }), redeem());
    expect(fake.calls).toEqual([]);
  });

  it('never throws when Redis fails, it only logs', async () => {
    fake.fail = true;
    const runtime = rt();
    await expect(sendRewardAlert(runtime, state(), redeem())).resolves.toBeUndefined();
    expect(runtime.ctx.logger.warn).toHaveBeenCalled();
  });
});
