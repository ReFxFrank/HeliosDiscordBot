import { twitchChatConfigSchema } from '@refx/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { compileBlockedTerms } from '../lib/twitchChat/filters';
import type { ChannelState, ChatRuntime } from './twitchChatRuntime';
import type { RewardOutboxStore as Store } from './twitchRewardOutbox';

// The outbox gets a fake store below; the real database is never touched.
vi.mock('@refx/database', () => ({}));
vi.mock('./twitchChatData', () => ({ writeModLog: vi.fn() }));
// The on-screen alerts it pushes, instead of Redis.
const alerts = vi.hoisted(() => ({ sent: [] as Record<string, unknown>[] }));
vi.mock('./twitchRewardAlerts', () => ({
  sendRewardAlert: async (_rt: unknown, _state: unknown, redeem: Record<string, unknown>) =>
    void alerts.sent.push(redeem),
}));

const {
  ANNOUNCE_LEASE_MS,
  ANNOUNCE_RETRY_WINDOW_MS,
  OUTBOX_LEASE_MS,
  OUTBOX_MAX_ATTEMPTS,
  OUTBOX_STALE_MS,
  TwitchRewardOutbox,
  redemptionStreamEnded,
  webTextRefused,
} = await import('./twitchRewardOutbox');

/**
 * The web redemption outbox: an in-memory table with the same conditional
 * updates as the real one (claim under a lease, pass once, refund once).
 */
interface Row {
  id: string;
  guildId: string;
  rewardId: string;
  rewardTitle: string;
  command: string;
  cost: number;
  userId: string;
  login: string;
  displayName: string;
  input: string | null;
  streamId: string | null;
  status: 'PENDING' | 'DONE' | 'REFUNDED';
  createdAt: Date;
  attempts: number;
  leaseUntil: Date | null;
  screenedAt: Date | null;
  announcedAt: Date | null;
  refundReason: string | null;
}

const NOW = new Date('2026-12-16T20:00:00Z');

function fakeStore() {
  const rows: Row[] = [];
  const balances = new Map<string, number>();
  const logs: { guildId: string; detail: string }[] = [];
  const stream = { live: true, streamId: 's1' as string | null };
  const waiting = (row: Row, now: Date) =>
    row.screenedAt === null &&
    row.status !== 'REFUNDED' &&
    (row.leaseUntil === null || row.leaseUntil < now);
  const unsent = (row: Row, now: Date, since: Date) =>
    row.screenedAt !== null &&
    row.screenedAt >= since &&
    row.announcedAt === null &&
    row.status !== 'REFUNDED' &&
    (row.leaseUntil === null || row.leaseUntil < now);
  const store: Store = {
    unscreened: async ({ guildIds, now, take, before }) =>
      rows
        .filter(
          (row) =>
            waiting(row, now) &&
            (!guildIds || guildIds.includes(row.guildId)) &&
            (!before || row.createdAt < before),
        )
        .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
        .slice(0, take)
        .map((row) => ({ ...row })),
    claim: async (id, now, leaseMs) => {
      const row = rows.find((r) => r.id === id);
      if (!row || !waiting(row, now)) return false;
      row.leaseUntil = new Date(now.getTime() + leaseMs);
      row.attempts += 1;
      return true;
    },
    pass: async (id, now, leaseMs) => {
      const row = rows.find((r) => r.id === id);
      if (!row || row.screenedAt || row.status === 'REFUNDED') return false;
      row.screenedAt = now;
      row.leaseUntil = new Date(now.getTime() + leaseMs);
      return true;
    },
    unannounced: async ({ guildIds, now, since, take }) =>
      rows
        .filter((row) => unsent(row, now, since) && guildIds.includes(row.guildId))
        .slice(0, take)
        .map((row) => ({ ...row })),
    claimAnnouncement: async (id, now, since, leaseMs) => {
      const row = rows.find((r) => r.id === id);
      if (!row || !unsent(row, now, since)) return false;
      row.leaseUntil = new Date(now.getTime() + leaseMs);
      row.attempts += 1;
      return true;
    },
    announced: async (id, at) => {
      const row = rows.find((r) => r.id === id);
      if (row) {
        row.announcedAt = at;
        row.leaseUntil = null;
      }
    },
    refund: async ({ id, reason }) => {
      const row = rows.find((r) => r.id === id);
      if (!row || row.screenedAt || row.status === 'REFUNDED') return null;
      row.status = 'REFUNDED';
      row.refundReason = reason;
      row.leaseUntil = null;
      const balance = (balances.get(row.userId) ?? 0) + row.cost;
      balances.set(row.userId, balance);
      return {
        id: row.id,
        rewardTitle: row.rewardTitle,
        cost: row.cost,
        userId: row.userId,
        login: row.login,
        displayName: row.displayName,
        input: row.input,
        balance,
        refunded: row.cost,
      };
    },
    openStream: async () => ({ ...stream }),
    log: async (guildId, entry) => void logs.push({ guildId, detail: entry.detail }),
  };
  const add = (extra: Partial<Row> = {}): Row => {
    const row: Row = {
      id: `r${rows.length + 1}`,
      guildId: 'g1',
      rewardId: 'shout',
      rewardTitle: 'Shout',
      command: 'shout',
      cost: 250,
      userId: '42',
      login: 'frogfan',
      displayName: 'FrogFan',
      input: 'hello pond',
      streamId: 's1',
      status: 'PENDING',
      createdAt: new Date(NOW.getTime() - 5_000),
      attempts: 0,
      leaseUntil: null,
      screenedAt: null,
      announcedAt: null,
      refundReason: null,
      ...extra,
    };
    rows.push(row);
    return row;
  };
  return { store, rows, balances, logs, stream, add };
}

function setup(
  options: {
    filters?: Record<string, unknown>;
    banned?: (userId: string) => { status: number; banned: boolean | null };
    scopes?: string[] | null;
    /** Who Twitch lists in each role. */
    roles?: Partial<Record<'moderator' | 'vip' | 'subscriber', string[]>>;
    exempt?: string;
    /** Twitch's chat modes (all off by default). */
    modes?: { emoteOnly?: boolean; subscribersOnly?: boolean; followersOnly?: boolean; followMinutes?: number };
    /** What AutoMod says (true = let through), or a status when Twitch doesn't answer. */
    automod?: boolean | number;
    /** The bot's own token's scopes (for a channel the bot account streams on). */
    botScopes?: string[];
  } = {},
) {
  const config = twitchChatConfigSchema.parse({
    channel: 'thesleepyfroggo',
    points: { enabled: true, name: 'Ribbits' },
    blockedTerms: { terms: [{ id: 't1', phrase: 'badword' }] },
    filters: { ...(options.filters ?? {}), ...(options.exempt ? { exempt: options.exempt } : {}) },
    rewards: {
      viewerSite: true,
      rewards: [
        {
          id: 'shout',
          title: 'Shout',
          command: 'shout',
          cost: 250,
          input: 'optional',
          allowWeb: true,
          message: '!$(user) shouts $(input) for $(cost) $(currency)',
        },
      ],
    },
  });
  const state = {
    guildId: 'g1',
    broadcasterId: 'b1',
    login: 'thesleepyfroggo',
    config,
    blocked: compileBlockedTerms(config.blockedTerms),
    permits: new Map<string, number>(),
  } as unknown as ChannelState;
  const said: string[] = [];
  let sendOk = true;
  const channelRole = vi.fn(
    async (
      role: 'moderator' | 'vip' | 'subscriber',
      _b: string,
      userId: string,
    ): Promise<{ status: number; listed: boolean | null }> => ({
      status: 200,
      listed: (options.roles?.[role] ?? []).includes(userId),
    }),
  );
  const banState = vi.fn(async (_b: string, userId: string) =>
    options.banned ? options.banned(userId) : { status: 200, banned: false },
  );
  const automodPermitted = vi.fn(async () =>
    typeof options.automod === 'number'
      ? { status: options.automod, permitted: null }
      : { status: 200, permitted: options.automod ?? true },
  );
  const chatModes = vi.fn(async () => ({
    status: 200,
    settings: { emoteOnly: false, subscribersOnly: false, followersOnly: false, followMinutes: 0, ...(options.modes ?? {}) },
  }));
  const followState = vi.fn(async () => ({ status: 200, at: null }));
  const owner =
    options.scopes === null
      ? null
      : {
          account: async () => ({
            scopes: options.scopes ?? ['moderation:read', 'channel:read:vips', 'channel:read:subscriptions'],
          }),
          banState,
          channelRole,
          automodPermitted,
        };
  const logged: string[] = [];
  const rt = {
    ctx: { logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } },
    bot: { id: 'bot1', login: 'hopps' },
    helix: {
      banState,
      channelRole,
      chatModes,
      followState,
      automodPermitted,
      account: async () => ({ scopes: options.botScopes ?? ['moderator:manage:banned_users'] }),
    },
    broadcasterHelix: vi.fn(async () => owner),
    say: vi.fn(async (_s: unknown, message: string) => {
      if (!sendOk) return false;
      said.push(message);
      return true;
    }),
    log: vi.fn(async (_s: unknown, entry: { detail: string }) => {
      logged.push(entry.detail);
      return 'log1';
    }),
  } as unknown as ChatRuntime;
  const fake = fakeStore();
  const outbox = new TwitchRewardOutbox(rt, fake.store);
  const failSends = (fail: boolean) => {
    sendOk = !fail;
  };
  return { ...fake, state, said, logged, banState, channelRole, automodPermitted, chatModes, rt, outbox, failSends };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  alerts.sent.length = 0;
});
afterEach(() => vi.useRealTimers());

describe('the web redemption outbox', () => {
  it('announces a redemption that passes, with the text built from the config', async () => {
    const { add, outbox, state, said, rows, banState } = setup();
    add();
    await outbox.tick([state]);
    // The template's own "!" stays; the viewer's name and text are filled in.
    expect(said).toEqual(['!FrogFan shouts hello pond for 250 Ribbits']);
    expect(rows[0]).toMatchObject({ status: 'PENDING', screenedAt: expect.any(Date) });
    expect(rows[0]?.announcedAt).toBeInstanceOf(Date);
    expect(banState).toHaveBeenCalledWith('b1', '42');
  });

  it('announces done rows of rewards that skip the queue too', async () => {
    const { add, outbox, state, said, rows } = setup();
    add({ status: 'DONE' });
    await outbox.tick([state]);
    expect(said).toHaveLength(1);
    expect(rows[0]?.status).toBe('DONE');
  });

  it('refunds text with a blocked term, the same matcher as chat', async () => {
    const { add, outbox, state, said, rows, balances, logged } = setup();
    add({ input: 'you B4DW0RD' });
    balances.set('42', 1000);
    await outbox.tick([state]);
    expect(said).toEqual([]);
    expect(rows[0]).toMatchObject({ status: 'REFUNDED', refundReason: 'blocked', screenedAt: null });
    expect(balances.get('42')).toBe(1250);
    expect(logged[0]).toContain('Refunded: Shout (web, the text isn’t allowed here)');
  });

  it('refunds links while the link filter is on, and lets allowed hosts through', async () => {
    const filters = { links: { enabled: true, allowed: ['clips.twitch.tv'] } };
    const { add, outbox, state, said, rows } = setup({ filters });
    add({ input: 'look at evil.com/x' });
    add({ input: 'clip https://clips.twitch.tv/abc' });
    await outbox.tick([state]);
    expect(rows[0]?.refundReason).toBe('blocked');
    expect(rows[1]?.screenedAt).toBeInstanceOf(Date);
    expect(said).toHaveLength(1);
  });

  it('refunds mass mentions only past the mention filter', () => {
    const config = twitchChatConfigSchema.parse({
      filters: { mentions: { enabled: true, maxMentions: 2 } },
    });
    const state = { config, blocked: null, broadcasterId: 'b1', permits: new Map() } as unknown as ChannelState;
    const row = (input: string) => ({ id: 'r', input, userId: '42', login: 'frogfan', displayName: 'FrogFan' });
    expect(webTextRefused(state, row('@a @b'))).toBe(false);
    expect(webTextRefused(state, row('@a @b @c'))).toBe(true);
    // The broadcaster's own text is never checked, as in chat.
    expect(webTextRefused(state, { ...row('@a @b @c'), userId: 'b1' })).toBe(false);
  });

  it('refunds a banned or timed-out viewer without saying why in chat', async () => {
    const { add, outbox, state, said, rows } = setup({
      banned: (id) => ({ status: 200, banned: id === '42' }),
    });
    add();
    add({ userId: '7', login: 'other', displayName: 'Other' });
    await outbox.tick([state]);
    expect(rows[0]?.refundReason).toBe('banned');
    expect(said).toEqual(['!Other shouts hello pond for 250 Ribbits']);
  });

  it('refunds instead of announcing when no token can read the ban list (fails closed)', async () => {
    const { add, outbox, state, said, rows, balances, banState, rt } = setup({ scopes: ['bits:read'] });
    add();
    balances.set('42', 0);
    await outbox.tick([state]);
    add();
    await outbox.tick([state]);
    expect(said).toEqual([]);
    expect(rows.map((row) => row.refundReason)).toEqual(['unchecked', 'unchecked']);
    expect(balances.get('42')).toBe(500);
    // A missing scope is never sent to Twitch (it'd refresh the token each time).
    expect(banState).not.toHaveBeenCalled();
    // Said once per while, not once per redemption.
    expect(vi.mocked(rt.ctx.logger.warn)).toHaveBeenCalledTimes(1);
  });

  it('refunds when Twitch refuses the ban check, and keeps refunding for a while', async () => {
    const { add, outbox, state, said, rows, banState } = setup({
      banned: () => ({ status: 403, banned: null }),
    });
    add();
    add({ userId: '7', login: 'other', displayName: 'Other' });
    await outbox.tick([state]);
    expect(rows.map((row) => row.refundReason)).toEqual(['unchecked', 'unchecked']);
    expect(banState).toHaveBeenCalledTimes(1);
    expect(said).toEqual([]);
  });

  it('uses the bot token on its own channel only when it can read bans and ask AutoMod', async () => {
    const { add, outbox, state, said, rt, banState } = setup({
      scopes: null,
      botScopes: ['moderator:manage:banned_users', 'moderation:read'],
    });
    (rt.bot as { id: string }).id = 'b1';
    add();
    await outbox.tick([state]);
    expect(banState).toHaveBeenCalledWith('b1', '42');
    expect(said).toHaveLength(1);

    // Bans only: a redeem without text is announced, text is refunded.
    const bansOnly = setup({ scopes: null });
    (bansOnly.rt.bot as { id: string }).id = 'b1';
    bansOnly.add({ input: null });
    bansOnly.add({ userId: '7', login: 'other', displayName: 'Other' });
    await bansOnly.outbox.tick([bansOnly.state]);
    expect(bansOnly.rows.map((row) => row.refundReason)).toEqual([null, 'unchecked']);
    expect(bansOnly.said).toHaveLength(1);
  });

  it('refunds text AutoMod would hold or chat modes wouldn’t let through; text-less redeems skip both', async () => {
    const held = setup({ automod: false });
    held.add();
    held.add({ input: null });
    await held.outbox.tick([held.state]);
    expect(held.rows.map((row) => row.refundReason)).toEqual(['blocked', null]);
    expect(held.automodPermitted).toHaveBeenCalledTimes(1);
    expect(held.automodPermitted).toHaveBeenCalledWith('b1', 'r1', 'hello pond');

    const subs = setup({ modes: { subscribersOnly: true }, roles: { subscriber: ['8'] } });
    subs.add();
    subs.add({ userId: '8', login: 'sub', displayName: 'Sub' });
    await subs.outbox.tick([subs.state]);
    expect(subs.rows.map((row) => row.refundReason)).toEqual(['subscribers_only', null]);
    expect(subs.logged[0]).toContain('chat is subscribers-only right now');

    const down = setup({ automod: 503 });
    down.add();
    await down.outbox.tick([down.state]);
    expect(down.rows[0]).toMatchObject({ status: 'PENDING', screenedAt: null, refundReason: null });
  });

  it('runs the channel spam filters on web text, as chat would', async () => {
    const filters = {
      zalgo: { enabled: true },
      longWord: { enabled: true, maxLength: 30 },
      caps: { enabled: true, minLength: 10, maxPercent: 70 },
    };
    const { add, outbox, state, said, rows } = setup({ filters });
    add({ input: 'z\u0336\u0337\u0338a\u0336\u0337\u0338l\u0336\u0337\u0338g\u0336\u0337\u0338o' });
    add({ input: 'a'.repeat(60) });
    add({ input: 'THIS IS ALL SHOUTING AT YOU' });
    add({ input: 'a calm hello to the pond' });
    await outbox.tick([state]);
    expect(rows.map((row) => row.refundReason)).toEqual(['blocked', 'blocked', 'blocked', null]);
    expect(said).toEqual(['!FrogFan shouts a calm hello to the pond for 250 Ribbits']);
  });

  it('keeps chat’s exemptions: mods skip everything, subscribers may post links when allowed', async () => {
    const filters = { links: { enabled: true, allowSubscribers: true }, longWord: { enabled: true, maxLength: 30 } };
    const { add, outbox, state, said, rows, channelRole } = setup({
      filters,
      roles: { moderator: ['7'], subscriber: ['8'] },
    });
    add({ userId: '7', login: 'mod', displayName: 'Mod', input: 'badword evil.com' });
    add({ userId: '8', login: 'sub', displayName: 'Sub', input: 'look evil.com' });
    add({ userId: '8', login: 'sub', displayName: 'Sub', input: 'badword' });
    add({ userId: '9', login: 'pleb', displayName: 'Pleb', input: 'look evil.com' });
    add({ userId: '9', login: 'pleb', displayName: 'Pleb', input: 'a plain hello' });
    await outbox.tick([state]);
    expect(rows.map((row) => row.refundReason)).toEqual([null, null, 'blocked', 'blocked', null]);
    expect(said).toHaveLength(3);
    // Twitch is only asked about text that would be refused for an ordinary viewer.
    expect(channelRole.mock.calls.filter(([, , userId]) => userId === '9')).toHaveLength(3);
  });

  it('skips the filters for the levels they exempt, and for a viewer a mod !permit-ted', async () => {
    const filters = { links: { enabled: true } };
    const vip = setup({ filters, exempt: 'vip', roles: { vip: ['7'] } });
    vip.add({ userId: '7', login: 'vipfrog', displayName: 'VipFrog', input: 'see evil.com' });
    vip.add({ userId: '9', login: 'pleb', displayName: 'Pleb', input: 'see evil.com' });
    vip.state.permits.set('pleb', NOW.getTime() + 60_000);
    vip.add({ userId: '10', login: 'other', displayName: 'Other', input: 'see evil.com' });
    await vip.outbox.tick([vip.state]);
    expect(vip.rows.map((row) => row.refundReason)).toEqual([null, null, 'blocked']);
  });

  it('keeps the lease when Twitch can’t say who the viewer is', async () => {
    const { add, outbox, state, rows, channelRole, said } = setup({ filters: { links: { enabled: true } } });
    channelRole.mockResolvedValue({ status: 503, listed: null });
    add({ input: 'see evil.com' });
    await outbox.tick([state]);
    expect(rows[0]).toMatchObject({ status: 'PENDING', screenedAt: null, attempts: 1 });
    expect(said).toEqual([]);
  });

  it('sends an announcement again when it didn’t go out, and only then marks it announced', async () => {
    const { add, outbox, state, said, rows, failSends } = setup();
    add();
    failSends(true);
    await outbox.tick([state]);
    expect(rows[0]).toMatchObject({ screenedAt: expect.any(Date), announcedAt: null });
    expect(said).toEqual([]);
    // Held while the lease runs: not resent on the very next tick.
    await outbox.tick([state]);
    expect(rows[0]?.attempts).toBe(1);
    failSends(false);
    vi.setSystemTime(Date.now() + ANNOUNCE_LEASE_MS + 1);
    await outbox.tick([state]);
    expect(said).toEqual(['!FrogFan shouts hello pond for 250 Ribbits']);
    expect(rows[0]?.announcedAt).toBeInstanceOf(Date);
    // Never twice.
    vi.setSystemTime(Date.now() + ANNOUNCE_LEASE_MS + 1);
    await outbox.tick([state]);
    expect(said).toHaveLength(1);
  });

  it('never resends a row a mod refunded meanwhile', async () => {
    const { add, outbox, state, said, rows, failSends } = setup();
    const row = add();
    failSends(true);
    await outbox.tick([state]);
    row.status = 'REFUNDED';
    failSends(false);
    vi.setSystemTime(Date.now() + ANNOUNCE_LEASE_MS + 1);
    await outbox.tick([state]);
    expect(said).toEqual([]);
    expect(rows[0]?.announcedAt).toBeNull();
  });

  it('gives up resending after the retry window', async () => {
    const { add, outbox, state, said, failSends } = setup();
    add();
    failSends(true);
    await outbox.tick([state]);
    failSends(false);
    vi.setSystemTime(Date.now() + ANNOUNCE_RETRY_WINDOW_MS + 1);
    await outbox.tick([state]);
    expect(said).toEqual([]);
  });

  it('keeps the lease when Twitch is down, then refunds after the last try', async () => {
    const { add, outbox, state, said, rows } = setup({
      banned: () => ({ status: 503, banned: null }),
    });
    add();
    await outbox.tick([state]);
    expect(rows[0]).toMatchObject({ status: 'PENDING', attempts: 1, screenedAt: null });
    // Not asked again while the lease holds.
    await outbox.tick([state]);
    expect(rows[0]?.attempts).toBe(1);
    for (let i = 1; i < OUTBOX_MAX_ATTEMPTS; i++) {
      vi.setSystemTime(Date.now() + OUTBOX_LEASE_MS + 1);
      await outbox.tick([state]);
    }
    expect(rows[0]).toMatchObject({ status: 'PENDING', attempts: OUTBOX_MAX_ATTEMPTS });
    vi.setSystemTime(Date.now() + OUTBOX_LEASE_MS + 1);
    await outbox.tick([state]);
    expect(rows[0]).toMatchObject({ status: 'REFUNDED', refundReason: 'not_processed' });
    expect(said).toEqual([]);
  });

  it('refunds a redemption whose stream ended before it was checked', async () => {
    const { add, outbox, state, said, rows, stream } = setup();
    add({ streamId: 'old' });
    add({ streamId: null });
    stream.live = false;
    stream.streamId = null;
    await outbox.tick([state]);
    expect(rows[0]?.refundReason).toBe('stream_ended');
    // Offline redemptions name no stream: announced as usual.
    expect(said).toHaveLength(1);
  });

  it('refunds stale rows in any server, even one the bot runs no channel for', async () => {
    const { add, outbox, rows, logs, said } = setup();
    add({ guildId: 'gone', createdAt: new Date(NOW.getTime() - OUTBOX_STALE_MS - 1) });
    add({ guildId: 'gone' });
    await outbox.tick([]);
    expect(rows[0]).toMatchObject({ status: 'REFUNDED', refundReason: 'not_processed' });
    expect(rows[1]?.status).toBe('PENDING');
    expect(logs).toEqual([{ guildId: 'gone', detail: expect.stringContaining('not processed in time') }]);
    expect(said).toEqual([]);
  });

  it('leaves a row another bot holds alone, and takes it back when the lease runs out', async () => {
    const { add, outbox, state, said, rows } = setup();
    add({ leaseUntil: new Date(NOW.getTime() + 30_000), attempts: 1 });
    await outbox.tick([state]);
    expect(said).toEqual([]);
    vi.setSystemTime(NOW.getTime() + 30_001);
    await outbox.tick([state]);
    expect(said).toHaveLength(1);
    expect(rows[0]?.attempts).toBe(2);
  });

  it('announces once when two bots reach the same row at once', async () => {
    const first = setup();
    first.add();
    const second = new TwitchRewardOutbox(first.rt, first.store);
    await Promise.all([first.outbox.tick([first.state]), second.tick([first.state])]);
    expect(first.said).toHaveLength(1);
  });

  it('shows the on-screen alert once when it passes, not again with announcement retries', async () => {
    const { add, outbox, state, said, failSends } = setup();
    add();
    failSends(true);
    await outbox.tick([state]);
    expect(alerts.sent).toEqual([
      {
        id: 'r1',
        source: 'web',
        viewer: 'FrogFan',
        reward: expect.objectContaining({ id: 'shout', color: '#9147FF', icon: '' }),
        title: 'Shout',
        cost: 250,
        input: 'hello pond',
      },
    ]);
    failSends(false);
    vi.setSystemTime(Date.now() + ANNOUNCE_LEASE_MS + 1);
    await outbox.tick([state]);
    expect(said).toHaveLength(1);
    expect(alerts.sent).toHaveLength(1);
  });

  it('never shows an alert for a redemption it refunds', async () => {
    const { add, outbox, state, rows } = setup({
      banned: (userId) => ({ status: 200, banned: userId === '7' }),
    });
    add({ input: 'you B4DW0RD' });
    add({ userId: '7', login: 'banned', displayName: 'Banned' });
    add({ streamId: 'old-stream' });
    await outbox.tick([state]);
    expect(rows.map((row) => row.refundReason)).toEqual(['blocked', 'banned', 'stream_ended']);
    expect(alerts.sent).toEqual([]);
  });

  it('shows one alert when two bots reach the same row at once', async () => {
    const first = setup();
    first.add();
    const second = new TwitchRewardOutbox(first.rt, first.store);
    await Promise.all([first.outbox.tick([first.state]), second.tick([first.state])]);
    expect(alerts.sent).toHaveLength(1);
  });

  it('goes round again when nudged mid-tick, so a nudge is never lost', async () => {
    const { add, outbox, state, said, store } = setup();
    add();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const open = store.openStream;
    store.openStream = async (guildId) => {
      await gate;
      return open(guildId);
    };
    const running = outbox.tick([state]);
    add({ id: 'late' });
    const nudged = outbox.tick([state]);
    release();
    await Promise.all([running, nudged]);
    expect(said).toHaveLength(2);
  });
});

describe('redemptionStreamEnded', () => {
  it('ends with the stream it was redeemed in', () => {
    expect(redemptionStreamEnded({ streamId: 's1' }, { live: true, streamId: 's1' })).toBe(false);
    expect(redemptionStreamEnded({ streamId: 's1' }, { live: false, streamId: null })).toBe(true);
    expect(redemptionStreamEnded({ streamId: 's1' }, { live: true, streamId: 's2' })).toBe(true);
    // Live, but the new stream's id isn't known yet: not ended.
    expect(redemptionStreamEnded({ streamId: 's1' }, { live: true, streamId: null })).toBe(false);
    expect(redemptionStreamEnded({ streamId: null }, { live: false, streamId: null })).toBe(false);
  });
});
