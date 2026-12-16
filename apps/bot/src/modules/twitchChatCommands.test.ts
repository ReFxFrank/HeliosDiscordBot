import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TwitchCommand } from '@refx/shared';
import { whisperOnCooldown } from './twitchChatCommands';
import type { ChannelState, ChatRuntime, Chatter } from './twitchChatRuntime';

// Nothing here touches the database or Redis; these keep the imports offline.
vi.mock('@refx/database', () => ({ prisma: {}, TWITCH_BOT_ACCOUNT_ID: 'bot' }));
vi.mock('../services/redis', () => ({
  redis: { get: vi.fn(), set: vi.fn(), del: vi.fn(), eval: vi.fn() },
  subscriber: { subscribe: vi.fn(async () => undefined), on: vi.fn() },
}));

const chatter: Chatter = { id: 'u1', login: 'viewer', name: 'Viewer', level: 'everyone' };

function command(response: string): TwitchCommand {
  return { id: 'c1', name: 'hug', response } as TwitchCommand;
}

describe('whisperOnCooldown', () => {
  let state: ChannelState;
  let lookup: ReturnType<typeof vi.fn>;
  let respond: ReturnType<typeof vi.fn>;
  let rt: ChatRuntime;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    // The command was just used: 30 s left on its cooldown for this viewer.
    state = {
      cooldowns: new Map([
        ['c:c1', 1_010_000],
        ['c:c1:u1', 1_030_000],
      ]),
    } as unknown as ChannelState;
    lookup = vi.fn(async () => '42');
    respond = vi.fn(async () => undefined);
    rt = {
      variables: (_state: ChannelState, who: Chatter | null, args: string[]) => ({
        user: who?.name ?? '',
        args,
        channel: 'froggo',
        lookup,
      }),
      respond,
    } as unknown as ChatRuntime;
  });
  afterEach(() => void vi.useRealTimers());

  it('whispers a plain response once per cooldown, never falling back to chat', async () => {
    await whisperOnCooldown(rt, state, chatter, command('$(user) hugs $(1)'), ['froggo']);
    expect(respond).toHaveBeenCalledWith(state, chatter, 'Viewer hugs froggo', 'whisper', {
      publicFallback: false,
    });
    // Spamming the command while it's cooling down sends nothing more.
    for (let i = 0; i < 5; i++) {
      await whisperOnCooldown(rt, state, chatter, command('$(user) hugs $(1)'), ['froggo']);
    }
    expect(respond).toHaveBeenCalledTimes(1);
    // Once the cooldown is over, the next hit can be told again.
    vi.setSystemTime(1_031_000);
    state.cooldowns.set('c:c1:u1', 1_060_000);
    await whisperOnCooldown(rt, state, chatter, command('$(user) hugs $(1)'), ['froggo']);
    expect(respond).toHaveBeenCalledTimes(2);
  });

  it('never runs counters, web calls or Twitch lookups on a cooldown hit', async () => {
    await whisperOnCooldown(
      rt,
      state,
      chatter,
      command('Deaths: $(count deaths) $(customapi https://x)'),
      [],
    );
    expect(lookup).not.toHaveBeenCalled();
    expect(respond).toHaveBeenCalledWith(
      state,
      chatter,
      '!hug is on cooldown. Try again in 30s.',
      'whisper',
      { publicFallback: false },
    );
  });

  it('does nothing for a chatter without an id', async () => {
    await whisperOnCooldown(rt, state, { ...chatter, id: '' }, command('hi'), []);
    expect(respond).not.toHaveBeenCalled();
  });
});
