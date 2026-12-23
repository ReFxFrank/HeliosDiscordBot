import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { twitchChatConfigSchema } from '@refx/shared';
import { forgetMinecraftFeed } from '../lib/twitchChat/minecraft';
import { safeFetchText } from '../lib/safeFetch';
import { redis } from '../services/redis';
import { handleChatMessage } from './twitchChatCommands';
import type { ChannelState, ChatRuntime } from './twitchChatRuntime';

vi.mock('@refx/database', () => ({ prisma: {}, TWITCH_BOT_ACCOUNT_ID: 'bot' }));
vi.mock('../services/redis', () => ({
  redis: { get: vi.fn(), set: vi.fn(), del: vi.fn(), eval: vi.fn() },
  subscriber: { subscribe: vi.fn(async () => undefined), on: vi.fn() },
}));
vi.mock('../lib/safeFetch', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  safeFetchText: vi.fn(),
}));

const feed = (players: number, modpackVersion = '9.1') =>
  JSON.stringify({
    version: 1,
    generatedAt: new Date().toISOString(),
    server: { modpackVersion, maxPlayers: 20 },
    online: Array.from({ length: players }, () => ({})),
  });
const report = (state: string, players: number) =>
  JSON.stringify({
    at: Date.now(),
    server: { state, maxPlayers: 20, players: Array.from({ length: players }, () => ({})) },
  });

/** A viewer's message in the homepage channel (publicHome null: any other channel). */
function chat(
  text: string,
  config: Record<string, unknown> = {},
  publicHome: string | null = 'chan',
  cooldowns = new Map<string, number>(),
) {
  const say = vi.fn(async (_state: unknown, _text: string) => undefined);
  const respond = vi.fn(async () => undefined);
  const state = {
    guildId: 'g1',
    login: 'chan',
    broadcasterId: 'b1',
    publicHome,
    live: true,
    cooldowns,
    timerLines: new Map(),
    keywords: [],
    history: { add: vi.fn() },
    config: twitchChatConfigSchema.parse({ channel: 'chan', ...config }),
  } as unknown as ChannelState;
  const rt = {
    say,
    respond,
    variables: () => ({ user: 'Viewer', args: [], channel: 'chan' }),
    dashboardUrl: (path: string) => `https://thesleepyfroggo.com${path}`,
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
  };
  return { say, respond, run: () => handleChatMessage(rt, state, event) };
}

const said = (say: ReturnType<typeof chat>['say']) => say.mock.calls.map((call) => call[1]);

describe('!minecraft', () => {
  beforeEach(() => {
    forgetMinecraftFeed();
    vi.mocked(redis.get).mockReset().mockResolvedValue(null);
    vi.mocked(safeFetchText).mockReset().mockResolvedValue(feed(2));
  });
  afterEach(() => void vi.unstubAllEnvs());

  it('answers with the pack, address, live status and the page', async () => {
    vi.mocked(redis.get).mockResolvedValue(report('running', 4));
    const { say, run } = chat('!minecraft');
    await run();
    expect(said(say)).toEqual([
      '🐸 Ribbit Retreat Minecraft: All the Mods 10 9.1 (Minecraft 1.21.1) · Address: play.thesleepyfroggo.com · Online now, 4 of 20 playing · You need the modpack and our Discord to join, here’s how: https://thesleepyfroggo.com/minecraft',
    ]);
    expect(redis.get).toHaveBeenCalledWith('mc:snapshot');
  });

  it.each(['!mc', '!modpack', '!Minecraft'])('also answers %s', async (text) => {
    const { say, run } = chat(text);
    await run();
    expect(said(say)[0]).toContain('2 of 20 playing');
  });

  it('believes the server’s own report over the feed when it has stopped', async () => {
    vi.mocked(redis.get).mockResolvedValue(report('stopped', 0));
    const { say, run } = chat('!minecraft');
    await run();
    expect(said(say)[0]).toContain('Offline right now');
  });

  it('still answers, without a status, when neither can be read', async () => {
    vi.mocked(redis.get).mockRejectedValue(new Error('down'));
    vi.mocked(safeFetchText).mockRejectedValue(new Error('down'));
    const { say, run } = chat('!minecraft');
    await run();
    expect(said(say)[0]).toContain('play.thesleepyfroggo.com');
    expect(said(say)[0]).not.toMatch(/online|offline|playing/i);
  });

  it('doesn’t wait for a Redis that never answers', async () => {
    vi.useFakeTimers();
    try {
      vi.mocked(redis.get).mockReturnValue(new Promise(() => undefined));
      const { say, run } = chat('!minecraft');
      const done = run();
      await vi.advanceTimersByTimeAsync(1_500);
      await done;
      expect(said(say)[0]).toContain('2 of 20 playing');
    } finally {
      vi.useRealTimers();
    }
  });

  it('asks for the feed once for commands close together', async () => {
    await Promise.all([chat('!minecraft').run(), chat('!mc').run()]);
    await chat('!modpack').run();
    expect(safeFetchText).toHaveBeenCalledTimes(1);
  });

  it('lets the channel’s own command, or alias, with that name answer instead', async () => {
    const own = { id: 'c1', name: 'minecraft', aliases: ['mc'], response: 'Ask a mod!' };
    for (const text of ['!minecraft', '!mc']) {
      const { say, respond, run } = chat(text, { commands: [own] });
      await run();
      expect(respond).toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        'Ask a mod!',
        'say',
      );
      expect(say).not.toHaveBeenCalled();
    }
    // The other names, and a switched-off custom command, leave it to the built-in.
    for (const [text, enabled] of [
      ['!modpack', true],
      ['!minecraft', false],
    ] as const) {
      const { say, run } = chat(text, { commands: [{ ...own, enabled }] });
      await run();
      expect(say).toHaveBeenCalledTimes(1);
    }
  });

  it('stays quiet in other channels, when switched off, and without a Minecraft server', async () => {
    const other = chat('!minecraft', {}, null);
    await other.run();
    const off = chat('!minecraft', { defaults: { minecraft: { enabled: false } } });
    await off.run();
    vi.stubEnv('MINECRAFT_STATS_URL', 'off');
    const none = chat('!minecraft');
    await none.run();
    for (const { say, respond } of [other, off, none]) {
      expect(say).not.toHaveBeenCalled();
      expect(respond).not.toHaveBeenCalled();
    }
  });
});
