import { twitchChatConfigSchema } from '@refx/shared';
import { describe, expect, it, vi } from 'vitest';
import { broadcasterSubscriptions, handleChannelEvent } from './twitchChatAlerts';
import type { ChannelState, ChatRuntime } from './twitchChatRuntime';

// Redis and the modules this one reaches into, standing in for the real ones.
vi.mock('../services/redis', () => ({
  redis: {
    get: vi.fn(async () => null),
    set: vi.fn(async () => 'OK'),
    del: vi.fn(async () => 1),
  },
}));
vi.mock('./twitchChatCommands', () => ({ shoutout: vi.fn() }));
vi.mock('./twitchChatTts', () => ({ ttsOnRedemption: vi.fn() }));

function setup() {
  const state = {
    guildId: 'g1',
    broadcasterId: 'b1',
    login: 'chan',
    live: false,
    stream: { at: Date.now(), value: null },
    liveStream: null,
    thanked: new Set(['old-follower']),
    lastAlertAt: 0,
    config: twitchChatConfigSchema.parse({ channel: 'chan' }),
  } as unknown as ChannelState;
  const rt = {
    channel: vi.fn(async () => null),
    channelState: vi.fn(() => state),
    say: vi.fn(async () => undefined),
    variables: vi.fn(() => ({ user: '', args: [], channel: 'chan' })),
  } as unknown as ChatRuntime;
  return { rt, state };
}

describe('going live and offline', () => {
  it('keeps the stream id stream.online carries, for while Helix lags', async () => {
    const { rt, state } = setup();
    const before = Date.now();
    await handleChannelEvent(rt, state, 'stream.online', {
      id: '40876439813',
      broadcaster_user_id: 'b1',
      started_at: new Date().toISOString(),
    });
    expect(state.live).toBe(true);
    // The cached "no stream" from before going live is thrown away.
    expect(state.stream).toBeNull();
    expect(state.liveStream?.id).toBe('40876439813');
    expect(state.liveStream?.at).toBeGreaterThanOrEqual(before);
    expect(state.thanked.size).toBe(0);
  });

  it('still marks the channel live when the event has no id', async () => {
    const { rt, state } = setup();
    await handleChannelEvent(rt, state, 'stream.online', { broadcaster_user_id: 'b1' });
    expect(state.live).toBe(true);
    expect(state.liveStream).toEqual({ id: null, at: expect.any(Number) });
  });

  it('forgets it when the stream ends', async () => {
    const { rt, state } = setup();
    await handleChannelEvent(rt, state, 'stream.online', { id: 's1', broadcaster_user_id: 'b1' });
    await handleChannelEvent(rt, state, 'stream.offline', { broadcaster_user_id: 'b1' });
    expect(state.live).toBe(false);
    expect(state.liveStream).toBeNull();
    expect(state.stream).toBeNull();
  });
});
describe('broadcasterSubscriptions', () => {
  const types = (scopes?: string[]) => broadcasterSubscriptions('b1', scopes).map(([type]) => type);

  it('asks for Twitch goals only when the token holds channel:read:goals', () => {
    expect(types()).not.toContain('channel.goal.progress');
    expect(types(['bits:read'])).not.toContain('channel.goal.begin');
    const withGoals = broadcasterSubscriptions('b1', ['channel:read:goals']);
    expect(withGoals.filter(([type]) => type.startsWith('channel.goal.'))).toEqual([
      ['channel.goal.begin', '1', { broadcaster_user_id: 'b1' }],
      ['channel.goal.progress', '1', { broadcaster_user_id: 'b1' }],
      ['channel.goal.end', '1', { broadcaster_user_id: 'b1' }],
    ]);
  });

  it('asks for channel.bits.use only with bits:read', () => {
    expect(types(['channel:read:goals'])).not.toContain('channel.bits.use');
    expect(broadcasterSubscriptions('b1', ['bits:read'])).toContainEqual([
      'channel.bits.use',
      '1',
      { broadcaster_user_id: 'b1' },
    ]);
  });

  it('keeps the existing subscriptions either way', () => {
    expect(types()).toHaveLength(10);
    expect(types(['bits:read', 'channel:read:goals'])).toEqual([
      ...types(),
      'channel.bits.use',
      'channel.goal.begin',
      'channel.goal.progress',
      'channel.goal.end',
    ]);
  });
});
