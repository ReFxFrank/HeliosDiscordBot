import { twitchChatConfigSchema } from '@refx/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { compileBlockedTerms } from '../lib/twitchChat/filters';
import type { ChannelState, ChatRuntime } from './twitchChatRuntime';
import type { TtsEnqueueInput, TtsEnqueueResult } from './twitchTts';
import type { TtsOutboxStore as Store } from './twitchTtsOutbox';

// The outbox gets a fake store below; the real database is never touched.
vi.mock('@refx/database', () => ({}));
vi.mock('./twitchChatData', () => ({ writeModLog: vi.fn() }));
// Only its pure helpers are used here (the real ones).
vi.mock('./twitchTts', () => ({}));

const {
  TTS_ANNOUNCE_LEASE_MS,
  TTS_ANNOUNCE_RETRY_WINDOW_MS,
  TTS_OUTBOX_LEASE_MS,
  TTS_OUTBOX_MAX_ATTEMPTS,
  TTS_OUTBOX_RENEW_MS,
  TTS_WEB_STALE_MS,
  TwitchTtsOutbox,
  ttsWebAnnouncement,
} = await import('./twitchTtsOutbox');

/** The queued request's hold while its chat line is sent (TTS_WEB_ANNOUNCE_LEASE_MS in @refx/database). */
const QUEUED_LEASE_MS = 30_000;

/**
 * The website TTS outbox: an in-memory table with the real one's conditional
 * updates (claim under a lease, refund once), and a fake TTS queue.
 */
interface Row {
  id: string;
  guildId: string;
  userId: string;
  login: string;
  displayName: string;
  text: string;
  voice: string;
  cost: number;
  staff: boolean;
  streamId: string | null;
  status: 'CHECKING' | 'QUEUED' | 'REFUNDED';
  createdAt: Date;
  attempts: number;
  leaseUntil: Date | null;
  refundReason: string | null;
  resolvedAt: Date | null;
  announcedAt: Date | null;
  /** The queue's message, once it's QUEUED. */
  messageStatus: string | null;
}

const NOW = new Date('2026-12-16T20:00:00Z');

function fakeStore() {
  const rows: Row[] = [];
  const balances = new Map<string, number>();
  const logs: { guildId: string; detail: string }[] = [];
  const stream = { live: true, streamId: 's1' as string | null };
  const waiting = (row: Row, now: Date) =>
    row.status === 'CHECKING' && (row.leaseUntil === null || row.leaseUntil < now);
  const unsent = (row: Row, now: Date, since: Date) =>
    row.status === 'QUEUED' &&
    row.announcedAt === null &&
    row.resolvedAt !== null &&
    row.resolvedAt >= since &&
    (row.leaseUntil === null || row.leaseUntil < now);
  /** What markTtsWebQueued does when the queue saves the message. */
  const queue = (id: string, messageStatus: string) => {
    const row = rows.find((r) => r.id === id);
    if (!row || row.status !== 'CHECKING') return false;
    row.status = 'QUEUED';
    row.messageStatus = messageStatus;
    row.resolvedAt = new Date();
    row.leaseUntil = new Date(Date.now() + QUEUED_LEASE_MS);
    return true;
  };
  const store: Store = {
    waiting: async ({ guildIds, now, take, before }) =>
      rows
        .filter(
          (row) =>
            waiting(row, now) && (!guildIds || guildIds.includes(row.guildId)) && (!before || row.createdAt < before),
        )
        .slice(0, take)
        .map((row) => ({ ...row })),
    claim: async (id, now, leaseMs) => {
      const row = rows.find((r) => r.id === id);
      if (!row || !waiting(row, now)) return false;
      row.leaseUntil = new Date(now.getTime() + leaseMs);
      row.attempts += 1;
      return true;
    },
    renew: async (id, now, leaseMs) => {
      const row = rows.find((r) => r.id === id);
      if (!row || row.status !== 'CHECKING') return false;
      row.leaseUntil = new Date(now.getTime() + leaseMs);
      return true;
    },
    unannounced: async ({ guildIds, now, since, take }) =>
      rows
        .filter((row) => unsent(row, now, since) && guildIds.includes(row.guildId))
        .slice(0, take)
        .map((row) => ({
          id: row.id,
          guildId: row.guildId,
          login: row.login,
          displayName: row.displayName,
          messageStatus: row.messageStatus,
        })),
    claimAnnouncement: async (id, now, since, leaseMs) => {
      const row = rows.find((r) => r.id === id);
      if (!row || !unsent(row, now, since)) return false;
      row.leaseUntil = new Date(now.getTime() + leaseMs);
      return true;
    },
    announced: async (id, at) => {
      const row = rows.find((r) => r.id === id);
      if (row && row.status === 'QUEUED' && !row.announcedAt) {
        row.announcedAt = at;
        row.leaseUntil = null;
      }
    },
    refund: async ({ id, reason }) => {
      const row = rows.find((r) => r.id === id);
      if (!row || row.status !== 'CHECKING') return null;
      row.status = 'REFUNDED';
      row.refundReason = reason;
      row.leaseUntil = null;
      const balance = (balances.get(row.userId) ?? 0) + row.cost;
      balances.set(row.userId, balance);
      return { ...row, balance, refunded: row.cost };
    },
    openStream: async () => ({ ...stream }),
    log: async (guildId, entry) => void logs.push({ guildId, detail: entry.detail }),
  };
  const add = (extra: Partial<Row> = {}): Row => {
    const row: Row = {
      id: `w${rows.length + 1}`,
      guildId: 'g1',
      userId: '42',
      login: 'frogfan',
      displayName: 'FrogFan',
      text: 'hello pond',
      voice: 'polly-amy',
      cost: 2000,
      staff: false,
      streamId: 's1',
      status: 'CHECKING',
      createdAt: new Date(NOW.getTime() - 5_000),
      attempts: 0,
      leaseUntil: null,
      refundReason: null,
      resolvedAt: null,
      announcedAt: null,
      messageStatus: null,
      ...extra,
    };
    rows.push(row);
    return row;
  };
  return { store, rows, balances, logs, stream, add, queue };
}

function setup(
  options: {
    banned?: { status: number; banned: boolean | null };
    scopes?: string[] | null;
    enqueue?: (input: TtsEnqueueInput) => TtsEnqueueResult;
    stopping?: boolean;
    /** Twitch's chat modes (all off by default), or a status when it doesn't answer. */
    modes?: { emoteOnly?: boolean; subscribersOnly?: boolean; followersOnly?: boolean; followMinutes?: number } | number;
    /** When the viewer followed (null: they don't), or a status when Twitch doesn't answer. */
    follow?: Date | null | number;
    /** What AutoMod says (true = let through), or a status when Twitch doesn't answer. */
    automod?: boolean | number;
    /** Who Twitch lists in each role. */
    roles?: Partial<Record<'moderator' | 'vip' | 'subscriber', string[]>>;
    sendOk?: boolean;
  } = {},
) {
  const config = twitchChatConfigSchema.parse({
    channel: 'thesleepyfroggo',
    points: { enabled: true, name: 'Ribbits' },
    blockedTerms: { terms: [{ id: 't1', phrase: 'badword' }] },
    rewards: { viewerSite: true },
    tts: { enabled: true, web: { enabled: true, voices: ['polly-amy'] } },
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
  const banState = vi.fn(async () => options.banned ?? { status: 200, banned: false });
  const channelRole = vi.fn(
    async (role: 'moderator' | 'vip' | 'subscriber', _b: string, userId: string) => ({
      status: 200,
      listed: (options.roles?.[role] ?? []).includes(userId),
    }),
  );
  const chatModes = vi.fn(async () =>
    typeof options.modes === 'number'
      ? { status: options.modes, settings: null }
      : {
          status: 200,
          settings: {
            emoteOnly: false,
            subscribersOnly: false,
            followersOnly: false,
            followMinutes: 0,
            ...(options.modes ?? {}),
          },
        },
  );
  const followState = vi.fn(async () =>
    typeof options.follow === 'number'
      ? { status: options.follow, at: undefined }
      : { status: 200, at: options.follow === undefined ? new Date(NOW.getTime() - 86_400_000) : options.follow },
  );
  const automodPermitted = vi.fn(async () =>
    typeof options.automod === 'number'
      ? { status: options.automod, permitted: null }
      : { status: 200, permitted: options.automod ?? true },
  );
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
  const fake = fakeStore();
  const enqueue = vi.fn(async (_state: ChannelState, input: TtsEnqueueInput): Promise<TtsEnqueueResult> => {
    const result = options.enqueue?.(input) ?? { ok: true, id: 'm1', position: 2, status: 'queued' };
    // The real queue marks the request queued in the same transaction as its message.
    if (result.ok && input.web) fake.queue(input.web.requestId, result.status);
    return result;
  });
  let sendOk = options.sendOk ?? true;
  const logged: string[] = [];
  const rt = {
    ctx: { logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } },
    bot: { id: 'bot1', login: 'hopps' },
    helix: { banState, channelRole, chatModes, followState, account: async () => ({ scopes: [] }) },
    broadcasterHelix: vi.fn(async () => owner),
    tts: { enqueue, isStopping: options.stopping ?? false },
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
  const outbox = new TwitchTtsOutbox(rt, fake.store);
  const failSends = (fail: boolean) => {
    sendOk = !fail;
  };
  return {
    ...fake,
    state,
    said,
    logged,
    banState,
    channelRole,
    chatModes,
    followState,
    automodPermitted,
    enqueue,
    rt,
    outbox,
    failSends,
  };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterEach(() => vi.useRealTimers());

describe('the website TTS outbox', () => {
  it('puts a request that passes through the !tts queue, in the picked voice, then says so in chat', async () => {
    const { add, outbox, state, said, enqueue, banState, rows } = setup();
    add({ staff: true });
    await outbox.tick([state]);
    expect(banState).toHaveBeenCalledWith('b1', '42');
    expect(enqueue).toHaveBeenCalledWith(state, {
      source: 'web',
      user: { id: '42', login: 'frogfan', name: 'FrogFan' },
      text: 'hello pond',
      cost: 2000,
      exempt: true,
      voice: 'polly-amy',
      web: { requestId: 'w1' },
    });
    expect(said).toEqual(['FrogFan sent a TTS from the website (#2 in the queue).']);
    // The queue marked it queued; the outbox only leased it, then marked the line sent.
    expect(rows[0]).toMatchObject({ status: 'QUEUED', attempts: 1, leaseUntil: null });
    expect(rows[0]?.announcedAt).toBeInstanceOf(Date);
  });

  it('says it waits for a mod when mods approve each message', () => {
    expect(ttsWebAnnouncement('FrogFan', { position: 1, status: 'pending' })).toBe(
      'FrogFan sent a TTS from the website. It’s waiting for a mod to approve it.',
    );
    // A resent line: it's moved in the queue since, so no place.
    expect(ttsWebAnnouncement('FrogFan', { status: 'queued' })).toBe('FrogFan sent a TTS from the website.');
  });

  it('says nothing in chat when the queue refuses it (the queue refunds the request itself)', async () => {
    const { add, outbox, state, said, balances, rows } = setup({
      enqueue: () => ({ ok: false, reason: 'Text to speech is on cooldown for 30s.', refunded: true }),
    });
    add();
    await outbox.tick([state]);
    expect(said).toEqual([]);
    // Not refunded a second time here.
    expect(balances.get('42')).toBeUndefined();
    expect(rows[0]?.refundReason).toBeNull();
  });

  it('refunds text with a blocked term, before the queue sees it', async () => {
    const { add, outbox, state, said, enqueue, rows, balances, logged } = setup();
    add({ text: 'you B4DW0RD' });
    await outbox.tick([state]);
    expect(enqueue).not.toHaveBeenCalled();
    expect(said).toEqual([]);
    expect(rows[0]).toMatchObject({ status: 'REFUNDED', refundReason: 'blocked' });
    expect(balances.get('42')).toBe(2000);
    expect(logged[0]).toContain('Website: refunded (the message isn’t allowed here) “you B4DW0RD”');
    expect(logged[0]).toContain('(+2,000 back)');
  });

  it('refunds a banned or timed-out viewer, and anyone when the ban list can’t be read', async () => {
    const banned = setup({ banned: { status: 200, banned: true } });
    banned.add();
    await banned.outbox.tick([banned.state]);
    expect(banned.rows[0]?.refundReason).toBe('banned');
    expect(banned.enqueue).not.toHaveBeenCalled();

    const unchecked = setup({ scopes: null });
    unchecked.add();
    await unchecked.outbox.tick([unchecked.state]);
    expect(unchecked.rows[0]?.refundReason).toBe('unchecked');
    expect(unchecked.enqueue).not.toHaveBeenCalled();
  });

  it('keeps the lease when Twitch doesn’t answer the ban check, and tries again later', async () => {
    const { add, outbox, state, rows, enqueue } = setup({ banned: { status: 503, banned: null } });
    add();
    await outbox.tick([state]);
    expect(rows[0]).toMatchObject({ status: 'CHECKING', attempts: 1 });
    expect(rows[0]?.leaseUntil?.getTime()).toBe(NOW.getTime() + TTS_OUTBOX_LEASE_MS);
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('refunds a request whose stream has ended', async () => {
    const { add, outbox, state, rows, stream } = setup();
    stream.live = false;
    add();
    await outbox.tick([state]);
    expect(rows[0]?.refundReason).toBe('stream_ended');
  });

  it('refunds a request after too many tries, and stale ones in any server', async () => {
    const { add, outbox, state, rows, logs } = setup();
    add({ attempts: TTS_OUTBOX_MAX_ATTEMPTS });
    add({ guildId: 'other', createdAt: new Date(NOW.getTime() - TTS_WEB_STALE_MS - 1) });
    await outbox.tick([state]);
    expect(rows[0]?.refundReason).toBe('not_processed');
    expect(rows[1]?.refundReason).toBe('not_processed');
    // A server the bot doesn't run: logged straight to its mod log.
    expect(logs[0]?.guildId).toBe('other');
  });

  it('never refunds twice, and leaves rows alone while the bot shuts down', async () => {
    const stopping = setup({ stopping: true });
    stopping.add();
    await stopping.outbox.tick([stopping.state]);
    expect(stopping.enqueue).not.toHaveBeenCalled();
    expect(stopping.rows[0]?.status).toBe('CHECKING');

    const { add, outbox, state, balances } = setup();
    add({ text: 'badword' });
    await outbox.tick([state]);
    await outbox.tick([state]);
    expect(balances.get('42')).toBe(2000);
  });

  it('refunds what AutoMod would hold, as chat would, but lets a mod through', async () => {
    const held = setup({ automod: false, roles: { moderator: ['7'] } });
    held.add();
    held.add({ userId: '7', login: 'moddy', displayName: 'Moddy' });
    await held.outbox.tick([held.state]);
    expect(held.automodPermitted).toHaveBeenCalledWith('b1', 'w1', 'hello pond');
    expect(held.rows.map((row) => row.refundReason)).toEqual(['blocked', null]);
    expect(held.rows[1]?.status).toBe('QUEUED');
    expect(held.balances.get('42')).toBe(2000);
    expect(held.enqueue).toHaveBeenCalledTimes(1);
    expect(held.said).toEqual(['Moddy sent a TTS from the website (#2 in the queue).']);
  });

  it('refunds as unchecked when no token can ask AutoMod, once per while', async () => {
    // Bans readable (moderator:manage:banned_users) but AutoMod needs moderation:read.
    const { add, outbox, state, rows, enqueue, automodPermitted, rt } = setup({
      scopes: ['moderator:manage:banned_users', 'channel:read:vips'],
    });
    add();
    add({ userId: '7', login: 'other', displayName: 'Other' });
    await outbox.tick([state]);
    expect(rows.map((row) => row.refundReason)).toEqual(['unchecked', 'unchecked']);
    expect(automodPermitted).not.toHaveBeenCalled();
    expect(enqueue).not.toHaveBeenCalled();
    expect(vi.mocked(rt.ctx.logger.warn)).toHaveBeenCalledTimes(1);
  });

  it('keeps the lease when AutoMod or the chat modes don’t answer', async () => {
    for (const options of [{ automod: 429 }, { modes: 503 }, { modes: { followersOnly: true }, follow: 0 }]) {
      const { add, outbox, state, rows, enqueue } = setup(options);
      add();
      await outbox.tick([state]);
      expect(rows[0]).toMatchObject({ status: 'CHECKING', attempts: 1, refundReason: null });
      expect(enqueue).not.toHaveBeenCalled();
    }
  });

  it('refunds what the chat modes wouldn’t let into chat, with Twitch’s exemptions', async () => {
    const emote = setup({ modes: { emoteOnly: true }, roles: { vip: ['7'] } });
    emote.add();
    emote.add({ userId: '7', login: 'vippy', displayName: 'Vippy' });
    await emote.outbox.tick([emote.state]);
    expect(emote.rows.map((row) => row.refundReason)).toEqual(['emote_only', 'emote_only']);

    const subs = setup({ modes: { subscribersOnly: true }, roles: { subscriber: ['8'], vip: ['7'] } });
    subs.add();
    subs.add({ userId: '8', login: 'subby', displayName: 'Subby' });
    subs.add({ userId: '7', login: 'vippy', displayName: 'Vippy' });
    await subs.outbox.tick([subs.state]);
    expect(subs.rows.map((row) => row.refundReason)).toEqual(['subscribers_only', null, null]);

    // Followed 5 minutes ago in 10-minute followers-only chat; a VIP skips it.
    const followers = setup({
      modes: { followersOnly: true, followMinutes: 10 },
      follow: new Date(NOW.getTime() - 5 * 60_000),
      roles: { vip: ['7'] },
    });
    followers.add();
    followers.add({ userId: '7', login: 'vippy', displayName: 'Vippy' });
    await followers.outbox.tick([followers.state]);
    expect(followers.rows.map((row) => row.refundReason)).toEqual(['followers_only', null]);
    expect(followers.followState).toHaveBeenCalledTimes(1);

    const notFollowing = setup({ modes: { followersOnly: true }, follow: null });
    notFollowing.add();
    await notFollowing.outbox.tick([notFollowing.state]);
    expect(notFollowing.rows[0]?.refundReason).toBe('followers_only');
    expect(notFollowing.logged[0]).toContain('chat is followers-only right now');
  });

  it('asks Twitch who the viewer is at most once per request', async () => {
    const { add, outbox, state, channelRole } = setup({
      modes: { subscribersOnly: true },
      automod: false,
      roles: { subscriber: ['42'] },
    });
    add({ text: 'see evil.com' });
    state.config.filters.links.enabled = true;
    await outbox.tick([state]);
    // moderator, vip, subscriber: one round, for the text, the mode and AutoMod together.
    expect(channelRole).toHaveBeenCalledTimes(3);
  });

  it('holds the request while its voice is made, so no other bot takes it', async () => {
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    vi.setSystemTime(NOW);
    let finish!: (result: TtsEnqueueResult) => void;
    const { add, outbox, state, rows, store, rt } = setup();
    vi.mocked(rt.tts.enqueue).mockImplementationOnce(
      () => new Promise<TtsEnqueueResult>((resolve) => (finish = resolve)),
    );
    add();
    const running = outbox.tick([state]);
    await vi.waitFor(() => expect(rt.tts.enqueue).toHaveBeenCalled());
    // Longer than the lease: renewed meanwhile.
    for (let i = 0; i < 5; i++) await vi.advanceTimersByTimeAsync(TTS_OUTBOX_RENEW_MS);
    expect(rows[0]?.leaseUntil?.getTime()).toBeGreaterThan(Date.now());
    const other = new TwitchTtsOutbox(rt, store);
    await other.tick([state]);
    expect(rt.tts.enqueue).toHaveBeenCalledTimes(1);
    finish({ ok: false, reason: 'Text to speech is off.', refunded: true });
    await running;
  });

  it('sends the chat line again when it didn’t go out, while the message still waits', async () => {
    const { add, outbox, state, said, rows, failSends } = setup({ sendOk: false });
    add();
    await outbox.tick([state]);
    expect(rows[0]).toMatchObject({ status: 'QUEUED', announcedAt: null });
    // Held by the bot that queued it for a moment: not resent on the very next tick.
    await outbox.tick([state]);
    expect(said).toEqual([]);
    failSends(false);
    vi.setSystemTime(Date.now() + QUEUED_LEASE_MS + 1);
    await outbox.tick([state]);
    expect(said).toEqual(['FrogFan sent a TTS from the website.']);
    expect(rows[0]?.announcedAt).toBeInstanceOf(Date);
    vi.setSystemTime(Date.now() + TTS_ANNOUNCE_LEASE_MS + 1);
    await outbox.tick([state]);
    expect(said).toHaveLength(1);
  });

  it('drops a chat line once the message was read or skipped, or after the retry window', async () => {
    const read = setup({ sendOk: false });
    read.add();
    await read.outbox.tick([read.state]);
    read.rows[0]!.messageStatus = 'played';
    read.failSends(false);
    vi.setSystemTime(Date.now() + QUEUED_LEASE_MS + 1);
    await read.outbox.tick([read.state]);
    expect(read.said).toEqual([]);
    expect(read.rows[0]?.announcedAt).toBeInstanceOf(Date);

    const late = setup({ sendOk: false });
    late.add();
    await late.outbox.tick([late.state]);
    late.failSends(false);
    vi.setSystemTime(Date.now() + TTS_ANNOUNCE_RETRY_WINDOW_MS + 1);
    await late.outbox.tick([late.state]);
    expect(late.said).toEqual([]);
  });

  it('claims each request with the clock at that moment, not the tick’s', async () => {
    const { add, outbox, state, rows, rt } = setup();
    vi.mocked(rt.tts.enqueue).mockImplementation(async () => {
      // Making each voice takes a minute.
      vi.setSystemTime(Date.now() + 60_000);
      return { ok: false, reason: 'The voice engine couldn’t read that.', refunded: true };
    });
    add();
    add({ userId: '7', login: 'other', displayName: 'Other' });
    add({ userId: '8', login: 'third', displayName: 'Third' });
    await outbox.tick([state]);
    // The third was claimed two minutes into the tick: its lease runs from then.
    expect(rows[2]?.leaseUntil?.getTime()).toBe(NOW.getTime() + 120_000 + TTS_OUTBOX_LEASE_MS);
  });
});
