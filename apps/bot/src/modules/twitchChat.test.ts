import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { twitchChatConfigSchema } from '@refx/shared';
import type { HelixStream } from '../lib/twitchChat/helix';
import type { BotContext } from '../framework/context';
import {
  SendBudget,
  ownerScopeSignature,
  TwitchChatService,
  broadcasterUsableBy,
  justWentLive,
  pickChannelOwner,
  streamCacheMs,
} from './twitchChat';
import type { ChannelState, Chatter } from './twitchChatRuntime';
import { redis } from '../services/redis';
import { compileBlockedTerms } from '../lib/twitchChat/filters';

// Nothing here touches the database or Redis; these keep the imports offline.
const db = vi.hoisted(() => ({
  twitchAccount: { findUnique: vi.fn() },
  guildModuleConfig: { findMany: vi.fn() },
}));
const freshTwitchAccount = vi.hoisted(() => vi.fn());
const twitchChannelOwner = vi.hoisted(() => vi.fn());
const bindUnboundTwitchBroadcaster = vi.hoisted(() => vi.fn(async () => false));
vi.mock('@refx/database', () => ({
  prisma: db,
  TWITCH_BOT_ACCOUNT_ID: 'bot',
  freshTwitchAccount,
  refreshTwitchAccount: vi.fn(),
  twitchChannelOwner,
  bindUnboundTwitchBroadcaster,
}));
// No real EventSub connections.
vi.mock('../lib/twitchChat/eventsub', () => ({
  EventSubSocket: class {
    running = false;
    stopped = false;
    sessionId: string | null = null;
    constructor(readonly handlers?: unknown) {}
    start() {
      this.running = true;
    }
    stop() {
      this.running = false;
      this.stopped = true;
    }
  },
}));
vi.mock('../services/redis', () => ({
  redis: { get: vi.fn(), set: vi.fn(), del: vi.fn(), eval: vi.fn() },
  subscriber: { subscribe: vi.fn(async () => undefined), on: vi.fn() },
}));

const live = { id: 's1', started_at: new Date().toISOString() } as HelixStream;

describe('streamCacheMs', () => {
  it('keeps an answer a minute, but asks again soon after "no stream" while live', () => {
    expect(streamCacheMs(live, true)).toBe(60_000);
    expect(streamCacheMs(null, false)).toBe(60_000);
    expect(streamCacheMs(null, true)).toBe(10_000);
  });
});

describe('justWentLive', () => {
  const state = (isLive: boolean, at: number | null) =>
    ({ live: isLive, liveStream: at === null ? null : { id: 's1', at } }) as ChannelState;

  it('trusts stream.online over an empty Helix answer for a few minutes', () => {
    const now = 1_000_000;
    expect(justWentLive(state(true, now - 60_000), now)).toBe(true);
    expect(justWentLive(state(true, now - 5 * 60_000), now)).toBe(false);
    expect(justWentLive(state(true, null), now)).toBe(false);
    expect(justWentLive(state(false, now), now)).toBe(false);
  });
});

describe('TwitchChatService.stream', () => {
  let helixStream: ReturnType<typeof vi.fn>;
  let service: TwitchChatService;

  beforeEach(() => {
    vi.useFakeTimers();
    service = new TwitchChatService({
      prisma: {},
      logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
    } as unknown as BotContext);
    helixStream = vi.fn();
    (service.helix as unknown as { stream: typeof helixStream }).stream = helixStream;
  });
  afterEach(() => void vi.useRealTimers());

  const channel = (isLive: boolean) =>
    ({ broadcasterId: 'b1', live: isLive, stream: null }) as unknown as ChannelState;

  it('asks Helix again after 10 s while it still lags going live', async () => {
    const state = channel(true);
    helixStream.mockResolvedValue(null);
    expect(await service.stream(state)).toBeNull();
    await vi.advanceTimersByTimeAsync(9_000);
    await service.stream(state);
    expect(helixStream).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1_000);
    helixStream.mockResolvedValue(live);
    expect(await service.stream(state)).toBe(live);
    expect(helixStream).toHaveBeenCalledTimes(2);
    // A real answer holds the full minute.
    await vi.advanceTimersByTimeAsync(59_000);
    await service.stream(state);
    expect(helixStream).toHaveBeenCalledTimes(2);
  });

  it('keeps "no stream" a full minute while offline', async () => {
    const state = channel(false);
    helixStream.mockResolvedValue(null);
    await service.stream(state);
    await vi.advanceTimersByTimeAsync(59_000);
    await service.stream(state);
    expect(helixStream).toHaveBeenCalledTimes(1);
  });
});

describe('SendBudget', () => {
  it('gives each channel its own budget, under one ceiling for the bot', () => {
    const budget = new SendBudget(3, 5, 30_000);
    for (let i = 0; i < 3; i++) expect(budget.take('busy', 1_000)).toBe(true);
    // A busy chat runs out on its own...
    expect(budget.take('busy', 1_000)).toBe(false);
    // ...without muting the bot anywhere else.
    expect(budget.take('quiet', 1_000)).toBe(true);
    expect(budget.take('other', 1_000)).toBe(true);
    // The whole bot still has a ceiling.
    expect(budget.take('third', 1_000)).toBe(false);
    // And it all comes back once the window has passed.
    expect(budget.take('busy', 32_000)).toBe(true);
  });
});

describe('pickChannelOwner', () => {
  const since = new Map([
    ['old', 1],
    ['new', 2],
  ]);

  it('prefers the server the broadcaster connected from', () => {
    expect(pickChannelOwner(['old', 'new'], { bound: 'new', current: 'old', since })).toBe('new');
  });

  it('never lets a server added later take over the server serving the channel', () => {
    expect(pickChannelOwner(['old', 'new'], { bound: null, current: 'new', since })).toBe('new');
    expect(pickChannelOwner(['new', 'old'], { bound: 'gone', current: null, since })).toBe('old');
  });

  it('falls back to the server that set up Twitch first, whatever the order', () => {
    expect(pickChannelOwner(['b', 'a'], { bound: null, current: null, since: new Map() })).toBe(
      'a',
    );
  });
});

describe('broadcasterUsableBy', () => {
  it('only uses a broadcaster token for the server it belongs to', () => {
    expect(broadcasterUsableBy({ guildId: 'victim' }, 'victim', true)).toBe(true);
    expect(broadcasterUsableBy({ guildId: 'victim' }, 'attacker', false)).toBe(false);
    expect(broadcasterUsableBy(null, 'victim', false)).toBe(false);
  });

  it('uses an older unbound token only while one server names the channel', () => {
    expect(broadcasterUsableBy({ guildId: null }, 'hopps', false)).toBe(true);
    expect(broadcasterUsableBy({ guildId: null }, 'hopps', true)).toBe(false);
  });
});

describe('TwitchChatService.respond / say', () => {
  const chatter: Chatter = {
    id: 'u1',
    login: 'viewer',
    name: 'Viewer',
    level: 'everyone',
    messageId: 'm1',
  };
  const stateFor = (broadcasterId: string) =>
    ({ broadcasterId, login: broadcasterId }) as unknown as ChannelState;

  function serviceWith(whisperOk: boolean) {
    const service = new TwitchChatService({
      prisma: db,
      logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
    } as unknown as BotContext);
    service.bot = { id: 'bot1', login: 'hoppsbot' };
    const sendMessage = vi.fn(async (..._args: unknown[]) => ({ ok: true }));
    Object.assign(service.helix, { whisper: vi.fn(async () => whisperOk), sendMessage });
    return { service, sendMessage };
  }

  it('drops a private-only whisper Twitch refuses instead of posting it in chat', async () => {
    const { service, sendMessage } = serviceWith(false);
    await service.respond(stateFor('b1'), chatter, 'hi', 'whisper', { publicFallback: false });
    expect(sendMessage).not.toHaveBeenCalled();
    // An ordinary whisper response still falls back to a reply.
    await service.respond(stateFor('b1'), chatter, 'hi', 'whisper');
    expect(sendMessage).toHaveBeenCalledTimes(1);
  });

  it('keeps sending in other channels when one channel uses up its budget', async () => {
    const { service, sendMessage } = serviceWith(true);
    for (let i = 0; i < 45; i++) await service.say(stateFor('busy'), `spam ${i}`);
    expect(sendMessage).toHaveBeenCalledTimes(40);
    await service.say(stateFor('quiet'), 'alert');
    expect(sendMessage).toHaveBeenCalledTimes(41);
    expect(sendMessage).toHaveBeenLastCalledWith('quiet', 'bot1', 'alert', undefined);
  });

  it('says a Frog Deck button’s message, unless it has a blocked term', async () => {
    const { service, sendMessage } = serviceWith(true);
    const blocked = compileBlockedTerms(
      twitchChatConfigSchema.parse({ blockedTerms: { terms: [{ id: 't1', phrase: 'badword' }] } }).blockedTerms,
    );
    const state = { broadcasterId: 'b1', login: 'froggo', blocked } as unknown as ChannelState;
    const run = (service as unknown as {
      runDashboardCommand(state: ChannelState, type: string, payload: Record<string, unknown>): Promise<{ ok: boolean; message: string }>;
    }).runDashboardCommand.bind(service);

    expect(await run(state, 'deckSay', { message: '  Hydrate! ' })).toEqual({ ok: true, message: 'Sent to chat.' });
    expect(sendMessage).toHaveBeenLastCalledWith('b1', 'bot1', 'Hydrate!', undefined);
    expect(await run(state, 'deckSay', { message: 'say badword now' })).toEqual({
      ok: false,
      message: 'That message has a blocked term, so the bot won’t say it.',
    });
    expect(await run(state, 'deckSay', { message: '   ' })).toMatchObject({ ok: false });
    await run(state, 'deckSay', { message: 'x'.repeat(400) });
    expect(sendMessage).toHaveBeenLastCalledWith('b1', 'bot1', 'x'.repeat(300), undefined);
    expect(sendMessage).toHaveBeenCalledTimes(2);
  });
});

describe('TwitchChatService.sync: one server per channel', () => {
  function setup(guilds: Record<string, string>) {
    const redisSet = vi.fn(async (..._args: unknown[]) => 'OK');
    const ctx = {
      prisma: db,
      logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() },
      redis: { set: redisSet, del: vi.fn(async () => 1) },
      client: { guilds: { cache: new Map(Object.keys(guilds).map((id) => [id, {}])) } },
      config: {
        onUpdate: vi.fn(),
        isEnabled: vi.fn(async () => true),
        getConfig: vi.fn(async (id: string) =>
          twitchChatConfigSchema.parse({ channel: guilds[id] }),
        ),
      },
    } as unknown as BotContext;
    const service = new TwitchChatService(ctx);
    const internals = service as unknown as {
      lastPrune: number;
      sync(): Promise<void>;
      channelState(id: string): ChannelState | undefined;
    };
    internals.lastPrune = Date.now();
    Object.assign(service.helix, {
      account: vi.fn(async () => ({ twitchUserId: 'bot1', login: 'hoppsbot', scopes: [] })),
      usersByLogin: vi.fn(async () => [{ id: 'b1', login: 'froggo' }]),
      stream: vi.fn(async () => null),
      moderatedChannelIds: vi.fn(async () => new Set(['b1'])),
      subscribe: vi.fn(async () => ({ status: 202 })),
    });
    const status = (guildId: string) => {
      const call = redisSet.mock.calls.find(([key]) => key === `twitchchat:status:${guildId}`);
      return call ? (JSON.parse(String(call[1])) as { problem: string | null }) : null;
    };
    return { service, internals, status };
  }

  beforeEach(() => {
    db.twitchAccount.findUnique.mockReset();
    db.guildModuleConfig.findMany.mockReset();
    freshTwitchAccount.mockReset();
    twitchChannelOwner.mockReset();
    bindUnboundTwitchBroadcaster.mockClear();
  });

  it('keeps the channel with the server its broadcaster connected from, even when another comes last', async () => {
    twitchChannelOwner.mockResolvedValue({ guildId: 'victim', via: 'binding' });
    db.twitchAccount.findUnique.mockResolvedValue({ guildId: 'victim', scopes: [] });
    freshTwitchAccount.mockResolvedValue({ guildId: 'victim', scopes: [] });
    const { service, internals, status } = setup({ victim: 'froggo', attacker: 'froggo' });
    await internals.sync();

    const state = internals.channelState('b1');
    expect(state?.guildId).toBe('victim');
    expect(twitchChannelOwner).toHaveBeenCalledWith(db, 'froggo');
    expect(status('attacker')?.problem).toContain('Another server already uses');
    expect(await service.broadcasterHelix(state as ChannelState)).not.toBeNull();
  });

  it('never hands an older unbound broadcaster token to a disputed channel', async () => {
    twitchChannelOwner.mockResolvedValue({ guildId: 'hopps', via: 'first' });
    db.twitchAccount.findUnique.mockResolvedValue({ guildId: null, scopes: [] });
    freshTwitchAccount.mockResolvedValue({ id: 'broadcaster:b1', guildId: null, scopes: [] });
    const { service, internals } = setup({ attacker: 'froggo', hopps: 'froggo' });
    await internals.sync();

    const state = internals.channelState('b1');
    expect(state?.guildId).toBe('hopps');
    expect(await service.broadcasterHelix(state as ChannelState)).toBeNull();
    // Nor is it bound to either of them while the claim is disputed.
    expect(bindUnboundTwitchBroadcaster).not.toHaveBeenCalled();
  });

  it('serves nobody when the owner isn’t one of the servers naming the channel', async () => {
    twitchChannelOwner.mockResolvedValue({ guildId: 'paused', via: 'first' });
    db.twitchAccount.findUnique.mockResolvedValue(null);
    freshTwitchAccount.mockResolvedValue(null);
    const { internals, status } = setup({ a: 'froggo', b: 'froggo' });
    await internals.sync();

    expect(internals.channelState('b1')).toBeUndefined();
    expect(status('a')?.problem).toContain('Another server already uses');
    expect(status('b')?.problem).toContain('Another server already uses');
  });

  it('falls back to its own tie-break if the owner can’t be looked up', async () => {
    twitchChannelOwner.mockRejectedValue(new Error('db down'));
    db.twitchAccount.findUnique.mockResolvedValue(null);
    db.guildModuleConfig.findMany.mockResolvedValue([
      { guildId: 'second', createdAt: new Date(2) },
      { guildId: 'first', createdAt: new Date(1) },
    ]);
    freshTwitchAccount.mockResolvedValue(null);
    const { internals } = setup({ second: 'froggo', first: 'froggo' });
    await internals.sync();

    expect(internals.channelState('b1')?.guildId).toBe('first');
  });

  it('keeps an unbound broadcaster token working for the only server naming the channel, and binds it', async () => {
    db.twitchAccount.findUnique.mockResolvedValue({ guildId: null, scopes: [] });
    freshTwitchAccount.mockResolvedValue({ id: 'broadcaster:b1', guildId: null, scopes: [] });
    const { service, internals } = setup({ hopps: 'froggo' });
    await internals.sync();

    const state = internals.channelState('b1');
    expect(state?.guildId).toBe('hopps');
    expect(twitchChannelOwner).not.toHaveBeenCalled();
    expect(await service.broadcasterHelix(state as ChannelState)).not.toBeNull();
    expect(bindUnboundTwitchBroadcaster).toHaveBeenCalledWith(
      db,
      { id: 'broadcaster:b1', login: 'froggo' },
      'hopps',
    );
  });

  describe('short public links (HOMEPAGE_CHANNEL)', () => {
    beforeEach(() => {
      process.env.HOMEPAGE_CHANNEL = 'froggo';
      db.twitchAccount.findUnique.mockResolvedValue(null);
      freshTwitchAccount.mockResolvedValue(null);
    });
    afterEach(() => {
      delete process.env.HOMEPAGE_CHANNEL;
    });

    it('uses them when the only server naming the homepage channel owns it', async () => {
      twitchChannelOwner.mockResolvedValue({ guildId: 'hopps', via: 'first' });
      const { internals } = setup({ hopps: 'froggo' });
      await internals.sync();
      expect(internals.channelState('b1')?.publicHome).toBe('froggo');
      expect(twitchChannelOwner).toHaveBeenCalledWith(db, 'froggo');
    });

    it('keeps the long links when a server bound to the channel owns it while naming another', async () => {
      // The web serves /commands for "bound", so a short link from here would 404.
      twitchChannelOwner.mockResolvedValue({ guildId: 'bound', via: 'binding' });
      const { internals } = setup({ hopps: 'froggo' });
      await internals.sync();
      const state = internals.channelState('b1');
      expect(state?.guildId).toBe('hopps');
      expect(state?.publicHome).toBeNull();
    });

    it('keeps the long links if the owner can’t be looked up', async () => {
      twitchChannelOwner.mockRejectedValue(new Error('db down'));
      const { internals } = setup({ hopps: 'froggo' });
      await internals.sync();
      expect(internals.channelState('b1')?.publicHome).toBeNull();
    });

    it('never uses them for another channel', async () => {
      process.env.HOMEPAGE_CHANNEL = 'someoneelse';
      const { internals } = setup({ hopps: 'froggo' });
      await internals.sync();
      expect(internals.channelState('b1')?.publicHome).toBeNull();
      expect(twitchChannelOwner).not.toHaveBeenCalled();
    });
  });

  it('tells a server that lost its channel why, when its dashboard asks the bot to act', async () => {
    twitchChannelOwner.mockResolvedValue({ guildId: 'victim', via: 'binding' });
    db.twitchAccount.findUnique.mockResolvedValue({ guildId: 'victim', scopes: [] });
    freshTwitchAccount.mockResolvedValue({ guildId: 'victim', scopes: [] });
    const { service, internals } = setup({ victim: 'froggo', attacker: 'froggo' });
    await internals.sync();

    const redisSet = vi.mocked(redis.set);
    redisSet.mockReset();
    redisSet.mockResolvedValue('OK');
    const command = (service as unknown as { onDashboardCommand(raw: string): Promise<void> })
      .onDashboardCommand;
    await command.call(
      service,
      JSON.stringify({
        guildId: 'attacker',
        type: 'say',
        payload: { message: 'hi' },
        requestId: 'r1',
      }),
    );
    const reply = redisSet.mock.calls.find(([key]) => String(key).includes('r1'));
    expect(JSON.parse(String(reply?.[1]))).toMatchObject({
      ok: false,
      message: expect.stringContaining('Another server already uses the Twitch channel “froggo”'),
    });

    // A server the bot simply doesn't serve still gets no answer from this bot.
    redisSet.mockClear();
    await command.call(
      service,
      JSON.stringify({ guildId: 'stranger', type: 'say', requestId: 'r2' }),
    );
    expect(redisSet).not.toHaveBeenCalled();
  });

  describe('the broadcaster socket and its scopes', () => {
    type FakeSocket = {
      stopped: boolean;
      sessionId: string | null;
      handlers: { onSession(id: string, migrated: boolean): Promise<void> };
    };
    type Owners = {
      ownerSockets: Map<string, FakeSocket>;
      ownerHelix: Map<string, Record<string, unknown>>;
    };

    it('restarts it when the stored scopes change, and not when they don’t', async () => {
      db.twitchAccount.findUnique.mockResolvedValue({ guildId: 'hopps', scopes: [] });
      freshTwitchAccount.mockResolvedValue({
        id: 'broadcaster:b1',
        guildId: 'hopps',
        scopes: ['bits:read'],
      });
      const { service, internals } = setup({ hopps: 'froggo' });
      const owners = service as unknown as Owners;
      await internals.sync();
      const before = owners.ownerSockets.get('b1');
      expect(before).toBeDefined();

      // Same scopes (any order): the same socket keeps running.
      await internals.sync();
      expect(owners.ownerSockets.get('b1')).toBe(before);
      expect(before?.stopped).toBe(false);

      // A reconnect that granted channel:read:goals: a new socket asks for the goal events.
      freshTwitchAccount.mockResolvedValue({
        id: 'broadcaster:b1',
        guildId: 'hopps',
        scopes: ['channel:read:goals', 'bits:read'],
      });
      await internals.sync();
      const after = owners.ownerSockets.get('b1');
      expect(before?.stopped).toBe(true);
      expect(after).toBeDefined();
      expect(after).not.toBe(before);

      const subscribe = vi.fn(async (type: string) => ({
        status: type === 'channel.goal.end' ? 403 : 202,
      }));
      const goals = vi.fn(async () => []);
      Object.assign(owners.ownerHelix.get('b1') ?? {}, { subscribe, goals });
      if (after) after.sessionId = 's2';
      await after?.handlers.onSession('s2', false);
      const types = subscribe.mock.calls.map(([type]) => type);
      expect(types).toContain('channel.goal.progress');
      expect(types).toContain('channel.bits.use');
      const active = service.broadcasterEvents(internals.channelState('b1') as ChannelState);
      expect(active.has('channel.goal.progress')).toBe(true);
      expect(active.has('channel.bits.use')).toBe(true);
      expect(active.has('channel.goal.end')).toBe(false);
      // Goals already reached are marked on the new session.
      await vi.waitFor(() => expect(goals).toHaveBeenCalledWith('b1'));

      // The old socket finishing its session late doesn’t speak for the new one.
      await before?.handlers.onSession('s1', false);
      expect(
        service
          .broadcasterEvents(internals.channelState('b1') as ChannelState)
          .has('channel.goal.progress'),
      ).toBe(true);

      // Between sessions (restart() clears the session id) nothing counts as
      // live, so chat counts cheers again until the next welcome.
      if (after) after.sessionId = null;
      expect(service.broadcasterEvents(internals.channelState('b1') as ChannelState).size).toBe(0);
    });

    it('marks each type live as soon as Twitch takes it, not after the last one', async () => {
      db.twitchAccount.findUnique.mockResolvedValue({ guildId: 'hopps', scopes: [] });
      freshTwitchAccount.mockResolvedValue({
        id: 'broadcaster:b1',
        guildId: 'hopps',
        scopes: ['channel:read:goals', 'bits:read'],
      });
      const { service, internals } = setup({ hopps: 'froggo' });
      const owners = service as unknown as Owners;
      await internals.sync();
      const socket = owners.ownerSockets.get('b1');
      expect(socket).toBeDefined();
      let releaseGoals: () => void = () => undefined;
      const goalsGate = new Promise<void>((resolve) => {
        releaseGoals = resolve;
      });
      const seen: boolean[] = [];
      const state = internals.channelState('b1') as ChannelState;
      const subscribe = vi.fn(async (type: string) => {
        if (type.startsWith('channel.goal.')) {
          seen.push(service.broadcasterEvents(state).has('channel.bits.use'));
          await goalsGate;
        }
        return { status: 202 };
      });
      Object.assign(owners.ownerHelix.get('b1') ?? {}, { subscribe, goals: vi.fn(async () => []) });
      if (socket) socket.sessionId = 's1';
      const done = socket?.handlers.onSession('s1', false);
      await vi.waitFor(() => expect(seen.length).toBeGreaterThan(0));
      // bits.use took before the goal types: chat already stops counting cheers.
      expect(seen[0]).toBe(true);
      releaseGoals();
      await done;
      expect(service.broadcasterEvents(state).has('channel.goal.progress')).toBe(true);
    });

    it('orders scopes the same way whatever order Twitch stored them in', () => {
      expect(ownerScopeSignature(['b', 'a', 'b'])).toBe(ownerScopeSignature(['a', 'b']));
      expect(ownerScopeSignature(['a'])).not.toBe(ownerScopeSignature(['a', 'channel:read:goals']));
    });
  });
});
