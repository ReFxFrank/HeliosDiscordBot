import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { twitchChatConfigSchema, type TwitchCommand } from '@refx/shared';
import { handleChatMessage, whisperOnCooldown } from './twitchChatCommands';
import { handleCheckIn } from './twitchCheckIn';
import { handleModelActionCommand } from './twitchModelActions';
import { handleRewardCommand } from './twitchRewards';
import type { ChannelState, ChatRuntime, Chatter } from './twitchChatRuntime';

// Nothing here touches the database or Redis; these keep the imports offline.
vi.mock('@refx/database', () => ({ prisma: {}, TWITCH_BOT_ACCOUNT_ID: 'bot' }));
vi.mock('../services/redis', () => ({
  redis: { get: vi.fn(), set: vi.fn(), del: vi.fn(), eval: vi.fn() },
  subscriber: { subscribe: vi.fn(async () => undefined), on: vi.fn() },
}));

vi.mock('./twitchCheckIn', () => ({ handleCheckIn: vi.fn(async () => undefined) }));
vi.mock('./twitchModelActions', () => ({ handleModelActionCommand: vi.fn(async () => undefined) }));
vi.mock('./twitchRewards', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  handleRewardCommand: vi.fn(async () => undefined),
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

describe('the check-in command in chat', () => {
  async function say(config: Record<string, unknown>, text: string) {
    vi.mocked(handleCheckIn).mockClear();
    const respond = vi.fn(async () => undefined);
    const state = {
      guildId: 'g1',
      login: 'chan',
      broadcasterId: 'b1',
      publicHome: 'chan',
      live: true,
      keywords: [],
      cooldowns: new Map(),
      timerLines: new Map(),
      history: { add: vi.fn() },
      config: twitchChatConfigSchema.parse({ channel: 'chan', ...config }),
    } as unknown as ChannelState;
    const rt = {
      respond,
      variables: () => ({ user: 'Chan', args: [], channel: 'chan' }),
    } as unknown as ChatRuntime;
    await handleChatMessage(rt, state, {
      broadcaster_user_id: 'b1',
      broadcaster_user_login: 'chan',
      chatter_user_id: 'b1',
      chatter_user_login: 'chan',
      chatter_user_name: 'Chan',
      message_id: 'm1',
      message: { text, fragments: [{ type: 'text', text }] },
      badges: [{ set_id: 'broadcaster' }],
    } as unknown as Parameters<typeof handleChatMessage>[2]);
    return { checkedIn: vi.mocked(handleCheckIn).mock.calls.length, respond };
  }

  it('answers to !ribbit until it’s changed, then to the new names only', async () => {
    expect((await say({ checkIn: { enabled: true } }, '!ribbit')).checkedIn).toBe(1);
    const checkIn = { enabled: true, command: 'daily', aliases: ['checkin'] };
    expect((await say({ checkIn }, '!daily')).checkedIn).toBe(1);
    expect((await say({ checkIn }, '!CheckIn')).checkedIn).toBe(1);
    expect((await say({ checkIn }, '!ribbit')).checkedIn).toBe(0);
    expect((await say({ checkIn: { ...checkIn, enabled: false } }, '!daily')).checkedIn).toBe(0);
    const off = { checkIn, defaults: { checkin: { enabled: false } } };
    expect((await say(off, '!daily')).checkedIn).toBe(0);
  });

  it('leaves !ribbit to a custom command once it’s renamed', async () => {
    const { checkedIn, respond } = await say(
      {
        checkIn: { enabled: true, command: 'daily' },
        commands: [{ id: 'c1', name: 'ribbit', response: 'croak' }],
      },
      '!ribbit',
    );
    expect(checkedIn).toBe(0);
    expect(respond).toHaveBeenCalledTimes(1);
  });

  it('can take the name of a bot command that’s switched off, and !minecraft', async () => {
    const config = {
      checkIn: { enabled: true, command: 'points', aliases: ['minecraft'] },
      points: { enabled: false },
    };
    expect((await say(config, '!points')).checkedIn).toBe(1);
    expect((await say(config, '!minecraft')).checkedIn).toBe(1);
  });
});

describe('model action commands in chat', () => {
  const shake = {
    id: 'act-shake',
    label: 'Shake',
    hotkey: { id: '', name: 'Anim Shake' },
    kind: 'animation',
    command: { enabled: true, name: 'shake' },
  };

  /** A channel and a broadcaster's message (so moderation stays out of it). */
  function chat(
    config: Record<string, unknown>,
    text: string,
    extra: Record<string, unknown> = {},
  ) {
    const respond = vi.fn(async () => undefined);
    const state = {
      guildId: 'g1',
      login: 'chan',
      broadcasterId: 'b1',
      publicHome: null,
      live: true,
      cooldowns: new Map(),
      timerLines: new Map(),
      history: { add: vi.fn() },
      config: twitchChatConfigSchema.parse({ channel: 'chan', ...config }),
    } as unknown as ChannelState;
    const rt = {
      respond,
      variables: () => ({ user: 'Chan', args: [], channel: 'chan' }),
    } as unknown as ChatRuntime;
    const event = {
      broadcaster_user_id: 'b1',
      broadcaster_user_login: 'chan',
      chatter_user_id: 'b1',
      chatter_user_login: 'chan',
      chatter_user_name: 'Chan',
      message_id: 'm1',
      message: { text },
      badges: [{ set_id: 'broadcaster', id: '1', info: '' }],
      ...extra,
    };
    return { state, rt, respond, run: () => handleChatMessage(rt, state, event) };
  }

  beforeEach(() => vi.mocked(handleModelActionCommand).mockClear());

  it('runs a switched-on action’s command, any case, before custom commands', async () => {
    const { state, rt, respond, run } = chat(
      {
        modelActions: { enabled: true, actions: [shake] },
        // A switched-off custom command doesn't clash with it.
        commands: [{ id: 'c1', name: 'shake', response: 'custom shake', enabled: false }],
      },
      '!Shake please',
    );
    await expect(run()).resolves.toBe(false);
    expect(handleModelActionCommand).toHaveBeenCalledWith(
      rt,
      state,
      expect.objectContaining({ id: 'b1', level: 'broadcaster' }),
      expect.objectContaining({ id: 'act-shake' }),
    );
    expect(respond).not.toHaveBeenCalled();
  });

  it('ignores Shared Chat messages from a partner channel, like bonks and check-ins', async () => {
    const config = {
      modelActions: { enabled: true, actions: [shake] },
      commands: [{ id: 'c1', name: 'shake', response: 'custom shake', enabled: false }],
    };
    const partner = chat(config, '!shake', { source_broadcaster_user_id: 'p1' });
    await expect(partner.run()).resolves.toBe(false);
    expect(handleModelActionCommand).not.toHaveBeenCalled();
    expect(partner.respond).not.toHaveBeenCalled();
    // This channel's own messages in a Shared Chat session still play.
    const own = chat(config, '!shake', { source_broadcaster_user_id: 'b1' });
    await own.run();
    expect(handleModelActionCommand).toHaveBeenCalledTimes(1);
  });

  it('leaves the name to a custom command while the feature is off', async () => {
    const { respond, run } = chat(
      {
        modelActions: { enabled: false, actions: [shake] },
        commands: [{ id: 'c1', name: 'shake', response: 'custom shake' }],
      },
      '!shake',
    );
    await run();
    expect(handleModelActionCommand).not.toHaveBeenCalled();
    expect(respond).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      'custom shake',
      'say',
    );
  });
});

describe('reward commands in chat', () => {
  const survivor = {
    id: 'survivor',
    title: 'Choose My Survivor',
    command: 'survivor',
    aliases: ['surv'],
    cost: 0,
    input: 'required',
  };

  function chat(
    config: Record<string, unknown>,
    text: string,
    extra: Record<string, unknown> = {},
  ) {
    const say = vi.fn(async () => undefined);
    const respond = vi.fn(async () => undefined);
    const state = {
      guildId: 'g1',
      login: 'chan',
      broadcasterId: 'b1',
      live: true,
      cooldowns: new Map(),
      timerLines: new Map(),
      history: { add: vi.fn() },
      config: twitchChatConfigSchema.parse({ channel: 'chan', ...config }),
    } as unknown as ChannelState;
    const rt = {
      say,
      respond,
      variables: () => ({ user: 'Chan', args: [], channel: 'chan' }),
    } as unknown as ChatRuntime;
    const event = {
      broadcaster_user_id: 'b1',
      broadcaster_user_login: 'chan',
      chatter_user_id: 'b1',
      chatter_user_login: 'chan',
      chatter_user_name: 'Chan',
      message_id: 'm1',
      message: { text },
      badges: [{ set_id: 'broadcaster', id: '1', info: '' }],
      ...extra,
    };
    return { state, rt, say, respond, run: () => handleChatMessage(rt, state, event) };
  }

  beforeEach(() => vi.mocked(handleRewardCommand).mockClear());

  it('redeems by command or alias with the text after it, before custom commands', async () => {
    const { state, rt, respond, run } = chat(
      {
        rewards: { rewards: [survivor] },
        commands: [{ id: 'c1', name: 'surv', response: 'custom', enabled: false }],
      },
      '!SURV  Meg Thomas',
    );
    await expect(run()).resolves.toBe(false);
    expect(handleRewardCommand).toHaveBeenCalledWith(
      rt,
      state,
      expect.objectContaining({ id: 'b1' }),
      expect.objectContaining({ id: 'survivor' }),
      'Meg Thomas',
    );
    expect(respond).not.toHaveBeenCalled();
  });

  it('ignores Shared Chat messages from a partner channel', async () => {
    const { run } = chat({ rewards: { rewards: [survivor] } }, '!survivor Meg', {
      source_broadcaster_user_id: 'p1',
    });
    await run();
    expect(handleRewardCommand).not.toHaveBeenCalled();
  });

  it('leaves the name to a custom command while rewards are off', async () => {
    const { respond, run } = chat(
      {
        rewards: { enabled: false, rewards: [survivor] },
        commands: [{ id: 'c1', name: 'survivor', response: 'custom' }],
      },
      '!survivor',
    );
    await run();
    expect(handleRewardCommand).not.toHaveBeenCalled();
    expect(respond).toHaveBeenCalledWith(expect.anything(), expect.anything(), 'custom', 'say');
  });

  it('lists the rewards for !rewards', async () => {
    const { say, run } = chat(
      {
        points: { enabled: true, name: 'Ribbits' },
        rewards: { rewards: [{ ...survivor, cost: 1500 }] },
      },
      '!rewards',
    );
    await run();
    // Base prices; mods redeem free by default.
    expect(say).toHaveBeenCalledWith(
      expect.anything(),
      'Rewards (Ribbits): !survivor (1,500). Mods free.',
    );
  });

  it('ends !rewards with the viewer site link while the site is open', async () => {
    const { say, rt, run } = chat(
      {
        points: { enabled: true, name: 'Ribbits' },
        rewards: { viewerSite: true, rewards: [{ ...survivor, cost: 1500, allowWeb: true }] },
      },
      '!rewards',
    );
    const dashboardUrl = vi.fn((path: string) => `https://thesleepyfroggo.com${path}`);
    (rt as unknown as { dashboardUrl: typeof dashboardUrl }).dashboardUrl = dashboardUrl;
    await run();
    expect(dashboardUrl).toHaveBeenCalledWith('/c/chan');
    expect(say).toHaveBeenCalledWith(
      expect.anything(),
      'Rewards (Ribbits): !survivor (1,500). Mods free. Or redeem at https://thesleepyfroggo.com/c/chan',
    );
  });

  describe('on the homepage channel (HOMEPAGE_CHANNEL)', () => {
    beforeEach(() => {
      process.env.HOMEPAGE_CHANNEL = 'chan';
    });
    afterEach(() => {
      delete process.env.HOMEPAGE_CHANNEL;
    });

    // publicHome: what sync found (this server owns the homepage channel).
    const withUrl = (
      config: Record<string, unknown>,
      text: string,
      publicHome: string | null = 'chan',
    ) => {
      const result = chat(config, text);
      result.state.publicHome = publicHome;
      const dashboardUrl = vi.fn((path: string) => `https://thesleepyfroggo.com${path}`);
      (result.rt as unknown as { dashboardUrl: typeof dashboardUrl }).dashboardUrl = dashboardUrl;
      return { ...result, dashboardUrl };
    };

    it('links !rewards to the short /rewards', async () => {
      const { say, run } = withUrl(
        {
          points: { enabled: true, name: 'Ribbits' },
          rewards: { viewerSite: true, rewards: [{ ...survivor, cost: 1500, allowWeb: true }] },
        },
        '!rewards',
      );
      await run();
      expect(say).toHaveBeenCalledWith(
        expect.anything(),
        'Rewards (Ribbits): !survivor (1,500). Mods free. Or redeem at https://thesleepyfroggo.com/rewards',
      );
    });

    it('links !commands and !emotes to the short /commands and /emotes', async () => {
      const commands = withUrl({}, '!commands');
      await commands.run();
      expect(commands.dashboardUrl).toHaveBeenCalledWith('/commands');
      expect(commands.say).toHaveBeenCalledWith(
        expect.anything(),
        'Here are all of the chat commands and what they do: https://thesleepyfroggo.com/commands',
      );
      const emotes = withUrl({ defaults: { emotes: { enabled: true } } }, '!emotes');
      await emotes.run();
      expect(emotes.dashboardUrl).toHaveBeenCalledWith('/emotes');
    });

    it('keeps the long links for another channel', async () => {
      process.env.HOMEPAGE_CHANNEL = 'someoneelse';
      const commands = withUrl({}, '!commands', null);
      await commands.run();
      expect(commands.dashboardUrl).toHaveBeenCalledWith('/commands/g1');
    });

    it('keeps the long links while another server owns the homepage channel', async () => {
      // This server names the channel, but the web serves /commands for its
      // owner (say a server the broadcaster bound that names another channel).
      const commands = withUrl({}, '!commands', null);
      await commands.run();
      expect(commands.dashboardUrl).toHaveBeenCalledWith('/commands/g1');
      const emotes = withUrl({ defaults: { emotes: { enabled: true } } }, '!emotes', null);
      await emotes.run();
      expect(emotes.dashboardUrl).toHaveBeenCalledWith('/emotes/g1');
    });
  });
});
