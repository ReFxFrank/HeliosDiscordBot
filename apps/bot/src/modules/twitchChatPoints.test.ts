import { describe, expect, it, vi } from 'vitest';
import { twitchChatConfigSchema } from '@refx/shared';
import { handlePointsCommand } from './twitchChatPoints';
import type { ChannelState, ChatRuntime, Chatter } from './twitchChatRuntime';

// Nothing here touches the database or Redis; these keep the imports offline.
vi.mock('@refx/database', () => ({ prisma: {}, TWITCH_BOT_ACCOUNT_ID: 'bot' }));
vi.mock('../services/redis', () => ({
  redis: { get: vi.fn(), set: vi.fn(), del: vi.fn(), eval: vi.fn() },
  subscriber: { subscribe: vi.fn(async () => undefined), on: vi.fn() },
}));
vi.mock('./twitchPointsData', () => ({
  topViewers: vi.fn(async () => [{ displayName: 'Froggo', points: 1500, watchSeconds: 7200 }]),
}));

const chatter: Chatter = { id: 'u1', login: 'viewer', name: 'Viewer', level: 'everyone' };

/** !top with the leaderboard link; publicHome is what sync found for this server. */
async function top(args: string[], publicHome: string | null, publicLeaderboard = true) {
  const say = vi.fn(async () => true);
  const dashboardUrl = vi.fn((path: string) => `https://thesleepyfroggo.com${path}`);
  const state = {
    guildId: 'g1',
    login: 'chan',
    broadcasterId: 'b1',
    publicHome,
    cooldowns: new Map(),
    config: twitchChatConfigSchema.parse({
      channel: 'chan',
      points: { enabled: true, name: 'Ribbits', publicLeaderboard },
    }),
  } as unknown as ChannelState;
  const rt = {
    say,
    dashboardUrl,
    bot: { id: 'bot1', login: 'hoppsbot' },
    points: { guard: <T>(run: () => Promise<T>) => run(), ignored: () => false },
  } as unknown as ChatRuntime;
  await handlePointsCommand(rt, state, chatter, 'top', args);
  return { say, dashboardUrl };
}

describe('!top leaderboard link', () => {
  it('links the homepage channel’s server to the short /leaderboard', async () => {
    const points = await top([], 'chan');
    expect(points.dashboardUrl).toHaveBeenCalledWith('/leaderboard');
    expect(points.say).toHaveBeenCalledWith(
      expect.anything(),
      'Top Ribbits: 1. Froggo (1,500) · https://thesleepyfroggo.com/leaderboard',
    );
    const watch = await top(['watch'], 'chan');
    expect(watch.dashboardUrl).toHaveBeenCalledWith('/leaderboard?sort=watch');
  });

  it('keeps the long links for any other server', async () => {
    const points = await top([], null);
    expect(points.dashboardUrl).toHaveBeenCalledWith('/leaderboard/g1/twitch');
    const watch = await top(['watchtime'], null);
    expect(watch.dashboardUrl).toHaveBeenCalledWith('/leaderboard/g1/twitch?sort=watch');
  });

  it('leaves the link out while the leaderboard is private', async () => {
    const { say, dashboardUrl } = await top([], 'chan', false);
    expect(dashboardUrl).not.toHaveBeenCalled();
    expect(say).toHaveBeenCalledWith(expect.anything(), 'Top Ribbits: 1. Froggo (1,500)');
  });
});
