import {
  BONK_PUSH_LUA,
  bonkEventsKey,
  twitchChatConfigSchema,
  type TwitchBonkSoundEvent,
} from '@refx/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CHECK_IN_BATCH_MS,
  checkInReply,
  combinedCheckInReply,
  flushCheckIns,
  handleCheckIn,
} from './twitchCheckIn';
import type { ChannelState, Chatter, ChatRuntime } from './twitchChatRuntime';

// In-memory check-ins, Redis and balances standing in for the real ones.
const fake = vi.hoisted(() => {
  const seen = new Set<string>();
  const pushed: { guildId: string; body: Record<string, unknown> }[] = [];
  const balances = new Map<string, number>();
  const granted: { id: string; amount: number }[] = [];
  const hooks = {
    failPush: false,
    failGrant: false,
    /** What the next fresh check-in returns. */
    next: { streak: 1, total: 1 },
  };
  return { seen, pushed, balances, granted, hooks };
});

vi.mock('@refx/database', () => ({
  recordCheckIn: vi.fn(
    async (guildId: string, viewer: { id: string; login: string }, streamKey: string) => {
      const key = `${guildId}:${streamKey}:${viewer.id}`;
      if (fake.seen.has(key)) return { fresh: false };
      fake.seen.add(key);
      return { fresh: true, ...fake.hooks.next };
    },
  ),
}));
vi.mock('../services/redis', () => ({
  redis: {
    eval: vi.fn(async (script: string, numKeys: number, ...args: (string | number)[]) => {
      if (fake.hooks.failPush) throw new Error('redis down');
      expect(script).toBe(BONK_PUSH_LUA);
      expect(numKeys).toBe(2);
      const [events, , body] = args as [string, string, string];
      const guildId = events.slice('twitchbonk:events:'.length);
      expect(events).toBe(bonkEventsKey(guildId));
      fake.pushed.push({ guildId, body: JSON.parse(body) as Record<string, unknown> });
      return fake.pushed.length;
    }),
  },
}));
vi.mock('./twitchPointsData', () => ({
  grantPoints: vi.fn(async (_g: string, viewer: { id: string }, delta: number) => {
    if (fake.hooks.failGrant) throw new Error('connection reset');
    fake.granted.push({ id: viewer.id, amount: delta });
    const now = (fake.balances.get(viewer.id) ?? 0) + delta;
    fake.balances.set(viewer.id, now);
    return now;
  }),
}));

const person = (id: string): Chatter => ({
  id,
  login: id,
  name: id.toUpperCase(),
  level: 'everyone',
});

function setup(
  checkIn: Record<string, unknown> = {},
  opts: {
    points?: Record<string, unknown>;
    live?: boolean;
    /** What Helix reports (null: not listed yet). */
    streamId?: string | null;
    /** The id the stream.online event carried. */
    liveStreamId?: string | null;
    /** Logins on the Points ignore list. */
    ignored?: string[];
  } = {},
) {
  const replies: string[] = [];
  const said: string[] = [];
  const state = {
    guildId: 'g1',
    broadcasterId: 'b1',
    login: 'chan',
    live: opts.live ?? true,
    liveStream: opts.liveStreamId ? { id: opts.liveStreamId, at: Date.now() } : null,
    cooldowns: new Map(),
    config: twitchChatConfigSchema.parse({
      channel: 'chan',
      points: { enabled: true, name: 'Ribbits', ...opts.points },
      checkIn: { enabled: true, ...checkIn },
    }),
  } as unknown as ChannelState;
  const streamId = opts.streamId === undefined ? 's1' : opts.streamId;
  const ignored = new Set(opts.ignored ?? []);
  const warn = vi.fn();
  let current: ChannelState | undefined = state;
  const rt = {
    ctx: { logger: { warn, error: vi.fn() } },
    respond: vi.fn(
      async (_s: unknown, c: Chatter, message: string) => void replies.push(`${c.id}: ${message}`),
    ),
    say: vi.fn(async (_s: unknown, message: string) => void said.push(message)),
    stream: vi.fn(async () => (streamId ? { id: streamId } : null)),
    channelState: vi.fn(() => current),
    points: { ignored: (_s: unknown, login: string) => ignored.has(login) },
  } as unknown as ChatRuntime;
  /** The channel was removed from the bot (or swapped for a reloaded state). */
  const replaceState = (next: ChannelState | undefined) => void (current = next);
  return { rt, state, replies, said, warn, replaceState };
}

const sounds = () => fake.pushed.map((p) => p.body as unknown as TwitchBonkSoundEvent);

beforeEach(async () => {
  // A window left open by the last test would batch this one's first reply.
  await flushCheckIns();
  fake.seen.clear();
  fake.pushed.length = 0;
  fake.balances.clear();
  fake.granted.length = 0;
  fake.hooks.failPush = false;
  fake.hooks.failGrant = false;
  fake.hooks.next = { streak: 1, total: 1 };
});

afterEach(() => {
  vi.useRealTimers();
});

describe('!ribbit check-in', () => {
  it('does nothing while check-ins are off', async () => {
    const { rt, state, replies } = setup({ enabled: false });
    await handleCheckIn(rt, state, person('a'));
    expect(replies).toEqual([]);
    expect(fake.pushed).toEqual([]);
    expect(fake.granted).toEqual([]);
    expect(rt.stream).not.toHaveBeenCalled();
  });

  it('says check-ins open when live while offline, once every few seconds', async () => {
    const { rt, state, replies } = setup({}, { live: false });
    await handleCheckIn(rt, state, person('a'));
    await handleCheckIn(rt, state, person('a'));
    expect(replies).toEqual(['a: check-ins open when the stream is live.']);
    expect(fake.seen.size).toBe(0);
    expect(fake.pushed).toEqual([]);
  });

  it('asks to try again when Twitch has no stream yet', async () => {
    const { rt, state, replies } = setup({}, { streamId: null });
    await handleCheckIn(rt, state, person('a'));
    expect(replies).toEqual(['a: I can’t see the stream yet, try again in a minute.']);
    expect(fake.seen.size).toBe(0);
    expect(fake.pushed).toEqual([]);
  });

  it('checks in a first-timer: sound, points and a reply', async () => {
    const { rt, state, replies } = setup({ sound: 'ribbit', volume: 65 });
    await handleCheckIn(rt, state, person('a'));
    expect(fake.seen.has('g1:s1:a')).toBe(true);
    expect(fake.granted).toEqual([{ id: 'a', amount: 50 }]);
    expect(sounds()).toEqual([
      expect.objectContaining({
        type: 'sound',
        sound: 'ribbit',
        volume: 65,
        source: 'checkin',
        by: 'A',
      }),
    ]);
    expect(fake.pushed[0]?.guildId).toBe('g1');
    expect(replies).toEqual([
      'a: ribbit! 🐸 You’re checked in for this stream (your first check-in!). +50 Ribbits, you have 50.',
    ]);
  });

  it('adds the streak bonus, capped', async () => {
    const { rt, state, replies } = setup({ reward: 50, streakBonus: 10, streakCap: 3 });
    fake.balances.set('a', 1200);
    fake.hooks.next = { streak: 3, total: 12 };
    await handleCheckIn(rt, state, person('a'));
    expect(fake.granted).toEqual([{ id: 'a', amount: 70 }]);
    expect(replies).toEqual([
      'a: ribbit! 🐸 You’re checked in, 3 streams in a row (12 check-ins so far). +70 Ribbits, you have 1,270.',
    ]);

    // A long streak stops growing at the cap: 50 + 10 × 3.
    fake.hooks.next = { streak: 10, total: 20 };
    await handleCheckIn(rt, state, person('b'));
    expect(fake.granted[1]).toEqual({ id: 'b', amount: 80 });
  });

  it('refuses a second check-in on the same stream, and only complains once in a while', async () => {
    const { rt, state, replies } = setup();
    await handleCheckIn(rt, state, person('a'));
    await handleCheckIn(rt, state, person('a'));
    await handleCheckIn(rt, state, person('a'));
    expect(fake.granted).toHaveLength(1);
    expect(fake.pushed).toHaveLength(1);
    expect(replies).toHaveLength(2);
    expect(replies[1]).toBe('a: you already checked in this stream. See you next time!');
  });

  it('gives no points while Points is off, but still plays the sound', async () => {
    const { rt, state, replies } = setup({}, { points: { enabled: false } });
    await handleCheckIn(rt, state, person('a'));
    expect(fake.granted).toEqual([]);
    expect(fake.pushed).toHaveLength(1);
    expect(replies).toEqual([
      'a: ribbit! 🐸 You’re checked in for this stream (your first check-in!).',
    ]);
  });

  it('gives no points when the reward and bonus are 0', async () => {
    const { rt, state, replies } = setup({ reward: 0, streakBonus: 0 });
    fake.hooks.next = { streak: 4, total: 9 };
    await handleCheckIn(rt, state, person('a'));
    expect(fake.granted).toEqual([]);
    expect(replies).toEqual([
      'a: ribbit! 🐸 You’re checked in, 4 streams in a row (9 check-ins so far).',
    ]);
  });

  it('still plays the sound and replies when granting points fails', async () => {
    const { rt, state, replies, warn } = setup();
    fake.hooks.failGrant = true;
    await handleCheckIn(rt, state, person('a'));
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 50 }),
      'Twitch check-in points failed',
    );
    expect(fake.pushed).toHaveLength(1);
    expect(replies).toEqual([
      'a: ribbit! 🐸 You’re checked in for this stream (your first check-in!).',
    ]);
  });

  it('still gives points and replies when the sound can’t be pushed', async () => {
    const { rt, state, replies, warn } = setup();
    fake.hooks.failPush = true;
    await handleCheckIn(rt, state, person('a'));
    expect(warn).toHaveBeenCalledWith(expect.anything(), 'Twitch check-in sound push failed');
    expect(fake.granted).toEqual([{ id: 'a', amount: 50 }]);
    expect(replies).toHaveLength(1);
  });

  it('stays quiet in chat when replies are off', async () => {
    const { rt, state, replies } = setup({ reply: false });
    await handleCheckIn(rt, state, person('a'));
    expect(replies).toEqual([]);
    expect(fake.granted).toHaveLength(1);
    expect(fake.pushed).toHaveLength(1);
  });

  it('never throws when the database is down', async () => {
    const { rt, state, replies, warn } = setup();
    const { recordCheckIn } = await import('@refx/database');
    vi.mocked(recordCheckIn).mockRejectedValueOnce(new Error('db down'));
    await expect(handleCheckIn(rt, state, person('a'))).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith(expect.anything(), 'Twitch check-in failed');
    expect(replies).toEqual([]);
    expect(fake.pushed).toEqual([]);
  });
});

describe('check-ins right after going live', () => {
  it('uses the stream.online id while Helix doesn’t list the stream yet', async () => {
    const { rt, state, replies } = setup({}, { streamId: null, liveStreamId: 's9' });
    await handleCheckIn(rt, state, person('a'));
    expect(fake.seen.has('g1:s9:a')).toBe(true);
    expect(replies[0]).toContain('You’re checked in');
  });

  it('counts the same stream once Helix catches up (same id)', async () => {
    const early = setup({}, { streamId: null, liveStreamId: 's1' });
    await handleCheckIn(early.rt, early.state, person('a'));
    await flushCheckIns();
    const later = setup({}, { streamId: 's1', liveStreamId: 's1' });
    await handleCheckIn(later.rt, later.state, person('a'));
    expect(fake.granted).toHaveLength(1);
    expect(later.replies).toEqual(['a: you already checked in this stream. See you next time!']);
  });

  it('prefers the stream.online id: Helix can still list the stream that just ended', async () => {
    // Crash and restart: Helix still reports the old stream s1, the event said s2.
    const { rt, state } = setup({}, { streamId: 's1', liveStreamId: 's2' });
    await handleCheckIn(rt, state, person('a'));
    expect([...fake.seen]).toEqual(['g1:s2:a']);
  });

  it('falls back to Helix when the bot started mid-stream (no event seen)', async () => {
    const { rt, state } = setup({}, { streamId: 's3', liveStreamId: null });
    await handleCheckIn(rt, state, person('a'));
    expect([...fake.seen]).toEqual(['g1:s3:a']);
  });
});

describe('ignored viewers', () => {
  it('check in and croak, but earn nothing', async () => {
    const { rt, state, replies } = setup({}, { ignored: ['nightbot'] });
    await handleCheckIn(rt, state, person('nightbot'));
    expect(fake.seen.has('g1:s1:nightbot')).toBe(true);
    expect(fake.granted).toEqual([]);
    expect(fake.pushed).toHaveLength(1);
    expect(replies).toEqual([
      'nightbot: ribbit! 🐸 You’re checked in for this stream (your first check-in!).',
    ]);
  });

  it('show no points in a combined message', async () => {
    vi.useFakeTimers();
    const { rt, state, said } = setup({}, { ignored: ['nightbot'] });
    await handleCheckIn(rt, state, person('a'));
    await handleCheckIn(rt, state, person('b'));
    await handleCheckIn(rt, state, person('nightbot'));
    await vi.advanceTimersByTimeAsync(CHECK_IN_BATCH_MS);
    expect(said).toEqual(['ribbit! 🐸 Checked in: B +50 Ribbits, NIGHTBOT']);
  });
});

describe('confirming a rush of check-ins', () => {
  beforeEach(() => void vi.useFakeTimers());

  it('replies to the first, then confirms the next few seconds’ in one message', async () => {
    const { rt, state, replies, said } = setup();
    await handleCheckIn(rt, state, person('a'));
    fake.hooks.next = { streak: 3, total: 3 };
    await handleCheckIn(rt, state, person('b'));
    fake.hooks.next = { streak: 1, total: 1 };
    await handleCheckIn(rt, state, person('c'));
    expect(replies).toEqual([
      'a: ribbit! 🐸 You’re checked in for this stream (your first check-in!). +50 Ribbits, you have 50.',
    ]);
    expect(said).toEqual([]);
    // Everyone still heard their ribbit and got their points straight away.
    expect(fake.pushed).toHaveLength(3);
    expect(fake.granted).toHaveLength(3);

    await vi.advanceTimersByTimeAsync(CHECK_IN_BATCH_MS);
    // B's streak bonus makes the amounts differ, so each gets their own.
    expect(said).toEqual(['ribbit! 🐸 Checked in: B (3 in a row) +70 Ribbits, C +50 Ribbits']);
    expect(replies).toHaveLength(1);
  });

  it('keeps collecting while it stays busy, and replies alone again once quiet', async () => {
    const { rt, state, replies, said } = setup();
    await handleCheckIn(rt, state, person('a'));
    await handleCheckIn(rt, state, person('b'));
    await vi.advanceTimersByTimeAsync(CHECK_IN_BATCH_MS);
    // Just after a combined message: still collecting, no lone reply.
    await handleCheckIn(rt, state, person('c'));
    await handleCheckIn(rt, state, person('d'));
    await vi.advanceTimersByTimeAsync(CHECK_IN_BATCH_MS);
    expect(said).toEqual([
      'ribbit! 🐸 Checked in: B +50 Ribbits',
      'ribbit! 🐸 Checked in: C, D +50 Ribbits each',
    ]);
    expect(replies).toHaveLength(1);

    // A whole window with nobody: the next check-in gets its own reply.
    await vi.advanceTimersByTimeAsync(CHECK_IN_BATCH_MS);
    await handleCheckIn(rt, state, person('e'));
    expect(replies).toHaveLength(2);
    expect(replies[1]).toMatch(/^e: ribbit! 🐸 You’re checked in/);
    expect(said).toHaveLength(2);
  });

  it('posts nothing for a window nobody joined', async () => {
    const { rt, state, said } = setup();
    await handleCheckIn(rt, state, person('a'));
    await vi.advanceTimersByTimeAsync(CHECK_IN_BATCH_MS * 3);
    expect(said).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('drops what’s waiting when the channel is removed', async () => {
    const { rt, state, said, replaceState } = setup();
    await handleCheckIn(rt, state, person('a'));
    await handleCheckIn(rt, state, person('b'));
    replaceState(undefined);
    await vi.advanceTimersByTimeAsync(CHECK_IN_BATCH_MS);
    expect(said).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('stays quiet if replies were switched off in the meantime', async () => {
    const { rt, state, said, replaceState } = setup();
    await handleCheckIn(rt, state, person('a'));
    await handleCheckIn(rt, state, person('b'));
    replaceState({
      ...state,
      config: { ...state.config, checkIn: { ...state.config.checkIn, reply: false } },
    });
    await vi.advanceTimersByTimeAsync(CHECK_IN_BATCH_MS);
    expect(said).toEqual([]);
  });

  it('posts what’s waiting at shutdown, and stops the window', async () => {
    const { rt, state, said } = setup();
    await handleCheckIn(rt, state, person('a'));
    await handleCheckIn(rt, state, person('b'));
    await flushCheckIns();
    expect(said).toEqual(['ribbit! 🐸 Checked in: B +50 Ribbits']);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('never collects when replies are off', async () => {
    const { rt, state, said, replies } = setup({ reply: false });
    await handleCheckIn(rt, state, person('a'));
    await handleCheckIn(rt, state, person('b'));
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(CHECK_IN_BATCH_MS);
    expect([...replies, ...said]).toEqual([]);
  });
});

describe('combinedCheckInReply', () => {
  const entry = (name: string, amount = 50, streak = 1) => ({ name, amount, streak });

  it('says "each" when everyone got the same points, with streaks over one', () => {
    expect(
      combinedCheckInReply([entry('Alice', 50, 3), entry('Bob'), entry('Carol')], 'Ribbits'),
    ).toBe('ribbit! 🐸 Checked in: Alice (3 in a row), Bob, Carol +50 Ribbits each');
  });

  it('gives per-name points when they differ', () => {
    expect(
      combinedCheckInReply([entry('Alice', 70, 3), entry('Bob', 50), entry('Bot', 0)], 'Ribbits'),
    ).toBe('ribbit! 🐸 Checked in: Alice (3 in a row) +70 Ribbits, Bob +50 Ribbits, Bot');
  });

  it('leaves points out when nobody got any', () => {
    expect(combinedCheckInReply([entry('Alice', 0, 2), entry('Bob', 0)], 'Ribbits')).toBe(
      'ribbit! 🐸 Checked in: Alice (2 in a row), Bob',
    );
  });

  it('ends with "and N more" when the names don’t fit', () => {
    const many = Array.from({ length: 60 }, (_, i) => entry(`viewer_number_${i + 1}`));
    const message = combinedCheckInReply(many, 'Ribbits');
    expect(message.length).toBeLessThanOrEqual(450);
    const more = /and (\d+) more \+50 Ribbits each$/.exec(message);
    expect(more).not.toBeNull();
    const shown = message.split(', ').length;
    expect(shown + Number(more?.[1])).toBe(60);
    expect(message).toContain('Checked in: viewer_number_1, viewer_number_2,');
  });

  it('fits right up to the limit without "more"', () => {
    const two = [entry('Alexandria_The_Great'), entry('Bartholomew_Longname')];
    const full = combinedCheckInReply(two, 'Ribbits');
    expect(combinedCheckInReply(two, 'Ribbits', full.length)).toBe(full);
    const cut = combinedCheckInReply(two, 'Ribbits', full.length - 1);
    expect(cut).toBe('ribbit! 🐸 Checked in: Alexandria_The_Great and 1 more +50 Ribbits each');
    expect(cut.length).toBeLessThan(full.length);
  });
});

describe('checkInReply', () => {
  it('words the first check-in, a streak and the points', () => {
    expect(checkInReply(1, 1, null)).toBe(
      'ribbit! 🐸 You’re checked in for this stream (your first check-in!).',
    );
    expect(checkInReply(1, 12, null)).toBe(
      'ribbit! 🐸 You’re checked in for this stream (12 check-ins so far).',
    );
    expect(checkInReply(3, 1234, { amount: 70, balance: 1234, currency: 'Ribbits' })).toBe(
      'ribbit! 🐸 You’re checked in, 3 streams in a row (1,234 check-ins so far). +70 Ribbits, you have 1,234.',
    );
  });
});
