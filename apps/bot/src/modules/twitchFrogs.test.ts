import {
  frogById,
  frogEventsKey,
  frogOverlayKey,
  frogPlayedKey,
  frogSeqKey,
  twitchChatConfigSchema,
  type FrogChanged,
  type FrogOpenRequest,
  type FrogOpenResult,
  type TwitchPermission,
} from '@refx/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleFrogCommand } from './twitchFrogCommands';
import type {
  ChannelState,
  Chatter,
  ChatEvent,
  ChatRuntime,
  SendResult,
} from './twitchChatRuntime';
import { TwitchFrogs, frogBoxMessage, frogBoxReply } from './twitchFrogs';

/**
 * Frog box in chat: nothing gives a frog away before the overlay has shown
 * it, and every held reply comes out in the end. Redis is a pretend one with
 * the overlay's two numbers; the transaction itself is tested in
 * twitchFrogOpen.test.ts.
 */

const db = vi.hoisted(() => ({
  holdings: [] as { frogId: number; copies: number; shinies: number }[],
  owners: [] as { userId: string; login: string; displayName: string }[],
  reading: null as Promise<void> | null,
}));
vi.mock('@refx/database', () => ({
  prisma: {},
  frogStore: () => ({}),
  frogHoldings: async () => {
    await db.reading;
    return db.holdings;
  },
  frogOwnersByLogin: async () => db.owners,
}));
const rules = vi.hoisted(() => ({
  open: vi.fn<(store: unknown, request: FrogOpenRequest) => Promise<FrogOpenResult>>(),
  edit: vi.fn(),
}));
vi.mock('@refx/shared', async (original) => ({
  ...(await original<object>()),
  openFrogBox: rules.open,
  editFrogs: rules.edit,
}));

const GUILD = 'g1';
const CHANNEL = 'b1';

/** The overlay's side of Redis. */
class PretendRedis {
  mode: 'up' | 'down' | 'hangs' = 'up';
  open = true;
  seq = 0;
  played = 0;
  events: { type: string; id: string }[] = [];
  private async reach() {
    if (this.mode === 'down') throw new Error('Redis is down');
    if (this.mode === 'hangs') await new Promise(() => undefined);
  }
  async mget(...keys: string[]) {
    await this.reach();
    expect(keys).toEqual([frogOverlayKey(GUILD), frogPlayedKey(GUILD)]);
    return [this.open ? '1' : null, this.played ? String(this.played) : null];
  }
  async eval(_script: string, _count: number, ...args: (string | number)[]) {
    await this.reach();
    if (args[0] === frogEventsKey(GUILD)) {
      this.events.push(JSON.parse(String(args[2])) as { type: string; id: string });
      return String(++this.seq);
    }
    expect(args[0]).toBe(frogSeqKey(GUILD));
    this.played = this.seq;
    return this.seq ? String(this.seq) : '';
  }
}

let redis: PretendRedis;
let said: string[];
let sending: SendResult;
let state: ChannelState | undefined;
let rt: ChatRuntime;
let frogs: TwitchFrogs;
let logged: { kind: string; action: string; userId?: string | null }[];
let findUser: ReturnType<typeof vi.fn>;
let rows = 0;

const settings = (frogBox: object = {}) =>
  twitchChatConfigSchema.parse({
    points: { enabled: true, name: 'Ribbits' },
    frogBox: { enabled: true, ...frogBox },
  });
const makeState = (frogBox: object = {}): ChannelState =>
  ({
    guildId: GUILD,
    login: 'pond',
    broadcasterId: CHANNEL,
    config: settings(frogBox),
    publicHome: 'pond',
    live: true,
    liveStream: { id: 's1', at: 0 },
    cooldowns: new Map(),
  }) as unknown as ChannelState;
const chatter = (name: string, level: TwitchPermission = 'everyone'): Chatter => ({
  id: `id-${name.toLowerCase()}`,
  login: name.toLowerCase(),
  name,
  level,
  messageId: `m${++rows}`,
});
const change = (name: string, frogId = 18, over: Partial<FrogChanged> = {}): FrogChanged => ({
  id: `row${++rows}`,
  kind: 'open',
  viewer: { userId: `id-${name.toLowerCase()}`, login: name.toLowerCase(), displayName: name },
  frog: frogById(frogId)!,
  copies: 1,
  shinies: 0,
  isNew: true,
  merged: false,
  owned: 12,
  total: 24,
  cost: 150,
  ...over,
});
const box = (who: Chatter, ...args: string[]) => handleFrogCommand(rt, state!, who, 'open', args);
const pass = (seconds: number) => vi.advanceTimersByTimeAsync(seconds * 1_000);

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(1_800_000_000_000);
  redis = new PretendRedis();
  said = [];
  logged = [];
  sending = 'sent';
  state = makeState();
  db.holdings = [];
  db.owners = [];
  db.reading = null;
  rules.open.mockReset();
  rules.open.mockImplementation(async (_store, request) => ({
    ok: true,
    balance: 0,
    change: change(request.viewer.displayName),
  }));
  rules.edit.mockReset();
  findUser = vi.fn(async (login: string) => ({
    id: `id-${login}`,
    login,
    display_name: login[0]?.toUpperCase() + login.slice(1),
  }));
  const send = vi.fn(async (_state: unknown, message: string) => {
    if (sending === 'sent') said.push(message);
    return sending;
  });
  rt = {
    ctx: { logger: { warn: vi.fn(), info: vi.fn() } },
    helix: { findUser },
    points: { ignored: () => false },
    stream: vi.fn(async () => null),
    send,
    say: vi.fn(async (_s: unknown, message: string) => (await send(_s, message)) === 'sent'),
    respond: vi.fn(async (_s: unknown, who: Chatter, message: string) => {
      said.push(`@${who.name}, ${message}`);
    }),
    log: vi.fn(async (_s: unknown, entry: (typeof logged)[number]) => void logged.push(entry)),
    dashboardUrl: (path: string) => `https://pond.test${path}`,
    channelState: () => state,
  } as unknown as ChatRuntime;
  frogs = new TwitchFrogs(rt, redis);
  rt.frogs = frogs;
});
afterEach(() => void vi.useRealTimers());

describe('the reveal', () => {
  it('is named after the overlay showed it, plus the stream’s delay', async () => {
    await box(chatter('Lily'));
    expect(redis.events).toMatchObject([{ type: 'box', viewer: 'Lily', frog: { id: 18 } }]);
    await pass(20);
    expect(said).toEqual([]);
    redis.played = 1;
    await pass(5);
    expect(said).toEqual([]);
    await pass(2);
    expect(said).toEqual(['@Lily opened a box: Stargazer #18, Epic, NEW! 12 of 24.']);
    await pass(60);
    expect(said).toHaveLength(1);
  });

  it('puts replies that come due together in one message', async () => {
    for (const name of ['Lily', 'Tad', 'Fern']) await box(chatter(name));
    redis.played = 2;
    await pass(7);
    expect(said).toEqual([
      'Boxes: @Lily Stargazer #18 (Epic, new) · @Tad Stargazer #18 (Epic, new)',
    ]);
    redis.played = 3;
    await pass(12);
    expect(said).toHaveLength(2);
  });

  it('says there is a line, once', async () => {
    for (let i = 0; i < 6; i++) await box(chatter(`Frog${i}`));
    await pass(20);
    expect(said).toEqual(['6 boxes in line. They open one after the other.']);
    // The line empties, and another one starts within the minute.
    redis.played = 6;
    await pass(15);
    for (let i = 0; i < 6; i++) await box(chatter(`More${i}`));
    await pass(10);
    expect(said.filter((line) => line.includes('in line'))).toHaveLength(1);
  });

  it('is not given away by !frogs or !showfrog', async () => {
    const lily = chatter('Lily');
    db.holdings = [{ frogId: 18, copies: 1, shinies: 0 }];
    await box(lily);
    await handleFrogCommand(rt, state!, lily, 'collection', []);
    await pass(11);
    await handleFrogCommand(rt, state!, lily, 'show', ['18']);
    expect(said).toHaveLength(2);
    for (const line of said) expect(line).toContain('your box is still opening');
    expect(redis.events).toHaveLength(1);
  });

  it('is not given away by a !frogs that was being read when the box was opened', async () => {
    const lily = chatter('Lily');
    let read = () => undefined as void;
    db.reading = new Promise((done) => (read = done));
    db.holdings = [{ frogId: 18, copies: 1, shinies: 0 }];
    const asked = handleFrogCommand(rt, state!, lily, 'collection', []);
    await box(lily);
    read();
    await asked;
    expect(said.join()).toContain('your box is still opening');
    expect(redis.events.map((event) => event.type)).toEqual(['box']);
  });
});

describe('when the overlay cannot show it', () => {
  it('chat names the frog straight away: not open', async () => {
    redis.open = false;
    await box(chatter('Lily'));
    expect(said).toHaveLength(1);
    expect(redis.events).toEqual([]);
  });

  it('a rush shares messages instead of using up the send budget', async () => {
    redis.open = false;
    for (let i = 0; i < 40; i++) {
      await box(chatter(`Frog${i}`));
      await pass(0.1);
    }
    expect(said).toHaveLength(1);
    await pass(10);
    expect(said.length).toBeLessThanOrEqual(6);
    for (let i = 0; i < 40; i++) expect(said.join(' ')).toContain(`@Frog${i} `);
    // And an old rush says nothing about the overlay later on.
    said = [];
    redis.open = true;
    redis.played = 0;
    await box(chatter('Late'));
    await pass(20);
    expect(said).toEqual([]);
  });

  it.each(['down', 'hangs'] as const)(
    'chat names the frog straight away: Redis %s',
    async (mode) => {
      redis.mode = mode;
      const opened = box(chatter('Lily'));
      await pass(2);
      await opened;
      expect(said).toHaveLength(1);
    },
  );

  it('one missed check changes nothing, with 30 boxes waiting', async () => {
    for (let i = 0; i < 30; i++) await box(chatter(`Frog${i}`));
    await pass(5);
    said = [];
    redis.mode = 'down';
    await pass(1);
    redis.mode = 'up';
    await pass(15);
    expect(said).toEqual([]);
  });

  it('20 seconds without Redis counts as closed', async () => {
    await box(chatter('Lily'));
    redis.mode = 'down';
    await pass(18);
    expect(said).toEqual([]);
    await pass(5);
    expect(said).toHaveLength(1);
  });

  it('everything waiting is posted when the overlay closes', async () => {
    await box(chatter('Lily'));
    await box(chatter('Tad'));
    redis.open = false;
    await pass(1);
    expect(said).toHaveLength(1);
    expect(said[0]).toContain('@Tad');
  });

  it('no progress for 45 seconds releases old boxes, not one opened a moment ago', async () => {
    await box(chatter('Lily'));
    await pass(40);
    await box(chatter('Tad'));
    await pass(6);
    expect(said).toEqual([expect.stringContaining('@Lily')]);
    await pass(36);
    expect(said).toHaveLength(1);
    await pass(5);
    expect(said[1]).toContain('@Tad');
  });

  it('nothing is held longer than 5 minutes, even in a line that keeps moving', async () => {
    await box(chatter('Lily'));
    redis.seq = 500;
    await box(chatter('Tad'));
    for (let i = 0; i < 9; i++) {
      await pass(30);
      redis.played = i + 2;
    }
    expect(said).toEqual([expect.stringContaining('@Lily')]);
    await pass(35);
    expect(said[1]).toContain('@Tad');
  });

  it.each(['off', 'removed', 'moved'] as const)(
    'all is posted when the feature is %s',
    async (how) => {
      await box(chatter('Lily'));
      if (how === 'off') state = makeState({ enabled: false });
      else state = how === 'removed' ? undefined : { ...makeState(), guildId: 'other' };
      await pass(1);
      expect(said).toHaveLength(1);
    },
  );
});

describe('sending', () => {
  it('tries again while the send budget is used up', async () => {
    redis.open = false;
    sending = 'budget';
    await box(chatter('Lily'));
    await pass(60);
    expect(said).toEqual([]);
    sending = 'sent';
    await pass(6);
    expect(said).toHaveLength(1);
  });

  it('gives up on the budget after 5 minutes', async () => {
    redis.open = false;
    sending = 'budget';
    await box(chatter('Lily'));
    await pass(320);
    sending = 'sent';
    await pass(60);
    expect(said).toEqual([]);
  });

  it('never tries again after Twitch refused it or timed out', async () => {
    redis.open = false;
    sending = 'failed';
    await box(chatter('Lily'));
    await pass(60);
    expect(rt.send).toHaveBeenCalledTimes(1);
  });

  it('splits a long line over messages, and names everybody', async () => {
    const names = Array.from({ length: 30 }, (_, i) => `LongFroggyViewerName${i}`);
    for (const name of names) await box(chatter(name));
    redis.played = 30;
    await pass(30);
    const text = said.join(' ');
    for (const name of names) expect(text).toContain(`@${name} `);
    for (const message of said) expect(message.length).toBeLessThanOrEqual(450);
  });
});

describe('shutting down', () => {
  it('waits for a box being saved, posts everything and takes no more', async () => {
    await box(chatter('Lily'));
    let save = () => undefined as void;
    rules.open.mockImplementationOnce(async (_store, request) => {
      await new Promise<void>((done) => (save = done));
      return { ok: true, balance: 0, change: change(request.viewer.displayName) };
    });
    const half = box(chatter('Tad'));
    await pass(0);
    const stopped = frogs.shutdown();
    await box(chatter('Fern'));
    expect(rules.open).toHaveBeenCalledTimes(2);
    save();
    await half;
    await pass(1);
    await stopped;
    expect(said.join(' ')).toContain('@Lily');
    expect(said.join(' ')).toContain('@Tad');
    expect(said.join(' ')).not.toContain('Fern');
  });
});

describe('!frogbox', () => {
  it('asks for a box with the message, the stream and a real random number', async () => {
    const lily = chatter('Lily');
    await box(lily, 'please');
    const request = rules.open.mock.calls[0]?.[1];
    expect(request).toMatchObject({
      guildId: GUILD,
      streamId: 's1',
      requestKey: `chat:${lily.messageId}`,
      viewer: { userId: 'id-lily', login: 'lily', displayName: 'Lily' },
    });
    expect(request?.random(1)).toBe(0);
    for (let i = 0; i < 50; i++) expect(request?.random(24)).toBeLessThan(24);
  });

  it.each([
    [{ reason: 'cooldown', retryAfterMs: 44_100 }, 'you can open another box in 45s.'],
    [{ reason: 'short', balance: 1_040 }, 'a box costs 150 Ribbits, and you have 1,040.'],
    [{ reason: 'stream_limit' }, 'you’ve opened all 0 of your boxes this stream.'],
    [{ reason: 'failed', error: new Error('x') }, 'that box didn’t open. Nothing was charged.'],
    [
      { reason: 'unsure', error: new Error('x') },
      'I couldn’t confirm that box. Check !frogs to see if it’s yours.',
    ],
  ])('says why not: %o', async (refusal, reply) => {
    rules.open.mockResolvedValue({ ok: false, ...refusal } as FrogOpenResult);
    await box(chatter('Lily'));
    expect(said).toEqual([`@Lily, ${reply}`]);
  });

  it('stays quiet about the same message again, and never says one person’s errors twice in a row', async () => {
    rules.open.mockResolvedValue({ ok: false, reason: 'repeat' });
    await box(chatter('Lily'));
    expect(said).toEqual([]);
    rules.open.mockResolvedValue({ ok: false, reason: 'cooldown', retryAfterMs: 9_000 });
    for (let i = 0; i < 4; i++) {
      await pass(2.1);
      await box(chatter('Lily'));
    }
    expect(said).toHaveLength(1);
  });

  it('is refused without the database when it can be', async () => {
    state!.live = false;
    await box(chatter('Lily'));
    state = makeState({ permission: 'subscriber' });
    await box(chatter('Tad'));
    expect(said).toEqual(['@Lily, boxes can be opened while the stream is live.']);
    expect(rules.open).not.toHaveBeenCalled();
  });

  it('says the odds, at most every few seconds', async () => {
    await box(chatter('Lily'), 'ODDS');
    await box(chatter('Tad'), 'odds');
    expect(said).toEqual([
      'Frog box odds: Common 60%, Rare 27%, Epic 10%, Legendary 3%. A box costs 150 Ribbits.',
    ]);
    expect(rules.open).not.toHaveBeenCalled();
  });
});

describe('mod words', () => {
  it('from anyone else do nothing, and cost nothing', async () => {
    for (const words of [['clear'], ['give', 'lily', '1'], ['remove', 'lily', '1']]) {
      await box(chatter('Tad', 'vip'), ...words);
    }
    expect(said).toEqual([]);
    expect(rules.open).not.toHaveBeenCalled();
    expect(rules.edit).not.toHaveBeenCalled();
  });

  it('clear releases the names of what was waiting', async () => {
    await box(chatter('Lily'));
    await box(chatter('Mod', 'moderator'), 'clear');
    expect(said).toEqual(['@Mod, frog screen cleared. Everyone keeps their frogs.']);
    await pass(8);
    expect(said[1]).toContain('@Lily opened a box');
    expect(logged).toMatchObject([{ kind: 'frog', action: 'clear' }]);
  });

  it('give and remove act on the Twitch account, say what changed and are logged', async () => {
    rules.edit.mockResolvedValue({
      ok: true,
      repeat: false,
      change: change('Lily', 1, { kind: 'give', copies: 3, isNew: false }),
    });
    const mod = chatter('Mod', 'moderator');
    await box(mod, 'give', '@Lily', '#001');
    expect(rules.edit.mock.calls[0]?.[1]).toMatchObject({
      kind: 'give',
      frogId: 1,
      viewer: { userId: 'id-lily', login: 'lily', displayName: 'Lily' },
      by: 'twitch:id-mod:mod',
      requestKey: `chat:${mod.messageId}`,
    });
    expect(said).toEqual(['@Mod, gave Lily one Puddle #1. They have 3 copies now.']);
    expect(logged).toMatchObject([{ kind: 'frog', action: 'give', userId: 'id-lily' }]);
  });

  it('change nothing when Twitch does not answer', async () => {
    findUser.mockResolvedValue(undefined);
    db.owners = [{ userId: 'x', login: 'lily', displayName: 'Lily' }];
    await box(chatter('Mod', 'moderator'), 'remove', 'lily', '1');
    expect(said[0]).toContain('Twitch didn’t answer, so nothing changed');
    expect(rules.edit).not.toHaveBeenCalled();
  });

  it('remove uses our own records for an account that is gone, if only one fits', async () => {
    findUser.mockResolvedValue(null);
    rules.edit.mockResolvedValue({ ok: false, reason: 'not_owned' });
    const mod = chatter('Mod', 'moderator');
    await box(mod, 'remove', 'lily', '1');
    await box(mod, 'give', 'lily', '1');
    expect(said.every((line) => line.includes('no one called lily'))).toBe(true);
    db.owners = [{ userId: 'x', login: 'lily', displayName: 'Lily' }];
    await box(mod, 'give', 'lily', '1');
    expect(rules.edit).not.toHaveBeenCalled();
    await box(mod, 'remove', 'lily', '1');
    expect(rules.edit.mock.calls[0]?.[1]).toMatchObject({ viewer: { userId: 'x' } });
    db.owners.push({ userId: 'y', login: 'lily', displayName: 'Lily' });
    await box(mod, 'remove', 'lily', '1');
    expect(rules.edit).toHaveBeenCalledTimes(1);
    expect(said.at(-1)).toContain('more than one viewer was called lily');
  });

  it('explain themselves when typed wrong', async () => {
    const mod = chatter('Mod', 'moderator');
    await box(mod, 'give', 'lily');
    await box(mod, 'give', 'lily', '99');
    expect(said).toEqual([
      '@Mod, usage: !frogbox give <user> <frog number>',
      '@Mod, there’s no frog #99.',
    ]);
  });
});

describe('!frogs and !showfrog', () => {
  const mine = [
    { frogId: 1, copies: 2, shinies: 1 },
    { frogId: 18, copies: 1, shinies: 0 },
  ];

  it('show the collection on screen and in chat, then wait', async () => {
    db.holdings = mine;
    const lily = chatter('Lily');
    await handleFrogCommand(rt, state!, lily, 'collection', []);
    expect(said).toEqual([
      '@Lily, you have 2 of 24 frogs, and 1 Shiny. See them all: https://pond.test/frogs',
    ]);
    expect(redis.events).toMatchObject([{ type: 'collection', viewer: 'Lily' }]);
    await handleFrogCommand(rt, state!, lily, 'show', ['1']);
    expect(said[1]).toBe('@Lily, you can show your frogs again in 30s.');
    await pass(31);
    await handleFrogCommand(rt, state!, lily, 'show', ['#001']);
    expect(said[2]).toBe('@Lily shows Puddle #1, Common: 2 copies and 1 Shiny.');
    expect(redis.events.at(-1)).toMatchObject({ type: 'show', frog: { id: 1 } });
  });

  it('refuse without starting the wait', async () => {
    db.holdings = mine;
    const lily = chatter('Lily');
    const show = async (...args: string[]) => {
      await pass(11);
      await handleFrogCommand(rt, state!, lily, 'show', args);
      return said.at(-1);
    };
    expect(await show()).toContain('which frog?');
    expect(await show('lots')).toContain('which frog?');
    expect(await show('99')).toContain('no frog #99');
    expect(await show('7')).toContain('you don’t have frog #7 yet');
    redis.open = false;
    expect(await show('1')).toContain('the frog overlay isn’t open');
    redis.open = true;
    expect(await show('1')).toContain('@Lily shows Puddle');
  });

  it('say how to start to someone without frogs', async () => {
    await handleFrogCommand(rt, state!, chatter('Lily'), 'collection', []);
    expect(said).toEqual(['@Lily, you don’t have any frogs yet. !frogbox opens a box.']);
    expect(redis.events).toEqual([]);
  });
});

describe('the words', () => {
  it.each([
    [
      change('Lily', 1, { copies: 3, isNew: false }),
      '@Lily opened a box: Puddle #1, Common, 3 copies. 12 of 24.',
    ],
    [
      change('Lily', 1, { copies: 1, shinies: 1, isNew: false }),
      '@Lily opened a box: Puddle #1, Common, 1 copy and 1 Shiny. 12 of 24.',
    ],
    [change('Lily', 23), '@Lily opened a box: Moonpond #23, LEGENDARY, NEW! 12 of 24.'],
    [
      change('Lily', 1, { copies: 0, shinies: 1, merged: true, isNew: false }),
      '@Lily’s fifth Puddle #1 made a Shiny Puddle!',
    ],
    [
      change('Lily', 1, { copies: 0, shinies: 2, merged: true, isNew: false }),
      '@Lily’s fifth Puddle #1 made a Shiny Puddle! That’s 2 Shiny ones.',
    ],
  ])('%#', (what, text) => expect(frogBoxReply(what)).toBe(text));

  it('fit one very long name', () => {
    const long = change('x'.repeat(600));
    expect(frogBoxMessage([long, change('Tad')]).count).toBe(1);
  });
});

it('comes after Shared Chat, which never opens boxes here', async () => {
  const { handleChatMessage } = await import('./twitchChatCommands');
  const shared = {
    ...makeState(),
    history: { add: () => undefined },
    radiation: [],
    blocked: null,
    permits: new Map(),
    timerLines: new Map(),
    keywords: [],
  } as unknown as ChannelState;
  const event = (source: string | null): ChatEvent =>
    ({
      chatter_user_id: 'id-lily',
      chatter_user_login: 'lily',
      chatter_user_name: 'Lily',
      message_id: `x${source}`,
      message: { text: '!frogbox' },
      badges: [{ set_id: 'moderator' }],
      source_broadcaster_user_id: source,
    }) as unknown as ChatEvent;
  await handleChatMessage(rt, shared, event('partner'));
  expect(rules.open).not.toHaveBeenCalled();
  await handleChatMessage(rt, shared, event(null));
  expect(rules.open).toHaveBeenCalledTimes(1);
});
