import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  FROGS,
  FROG_REDIS_TIMEOUT_MS,
  frogEventsAfter,
  twitchChatConfigSchema,
  type FrogChangeRow,
  type FrogStore,
  type FrogTx,
} from '@refx/shared';

/**
 * The Frogs page's buttons: access first; a test box only ever reaches the
 * overlay; clearing; finding viewers by id, not by name; and giving or
 * removing a frog exactly once. Redis, Twitch and the database are pretend.
 */

const GUILD = '1569957462147080303';
const LILY = { id: '101', login: 'lily', display_name: 'Lily' };
const FORM = 'form-0001';

const assertCanManage = vi.hoisted(() => vi.fn(async () => undefined));
const writeAuditLog = vi.hoisted(() => vi.fn(async (_entry: unknown) => undefined));
const twitchAppGet = vi.hoisted(() => vi.fn());
const applyTwitchChatConfig = vi.hoisted(() => vi.fn(async () => ({ ok: true })));
const db = vi.hoisted(() => ({
  viewers: [] as { userId: string; login: string; displayName: string }[],
  owners: [] as { userId: string; login: string; displayName: string }[],
  modLog: [] as Record<string, unknown>[],
  config: {} as unknown,
  /** Every read or write, so a test can say there were none. */
  used: [] as string[],
  store: null as unknown,
  held: new Map<string, { copies: number; shinies: number }>(),
}));

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('./auth-guards', () => ({
  requireSession: vi.fn(async () => ({ user: { id: 'manager' } })),
  assertCanManage,
}));
vi.mock('./audit', () => ({ writeAuditLog }));
vi.mock('./twitch-avatars', () => ({ twitchAppGet }));
vi.mock('./twitch-channel-claim', () => ({ applyTwitchChatConfig }));
vi.mock('./homepage', () => ({ forgetHomepageCache: vi.fn() }));
vi.mock('@refx/database', () => {
  const used = (what: string) => void db.used.push(what);
  type Where = { login?: string | { contains: string } };
  return {
    frogStore: () => {
      used('store');
      return db.store;
    },
    frogHoldings: async (_guild: string, userId: string) => {
      used('holdings');
      return [...db.held]
        .filter(([key]) => key.startsWith(`${userId}:`))
        .map(([key, held]) => ({ frogId: Number(key.split(':')[1]), ...held }));
    },
    frogOwnersByLogin: async () => {
      used('owners');
      return db.owners;
    },
    prisma: {
      guildModuleConfig: {
        findUnique: async () => {
          used('config');
          return { config: db.config };
        },
      },
      twitchViewer: {
        findMany: async ({ where: { login } }: { where: Where }) => {
          used('viewers');
          return db.viewers.filter((viewer) =>
            typeof login === 'string'
              ? viewer.login === login
              : viewer.login.includes(login?.contains ?? ''),
          );
        },
        findUnique: async (args: { where: { guildId_userId: { userId: string } } }) => {
          used('viewer');
          const { userId } = args.where.guildId_userId;
          const row = db.viewers.find((viewer) => viewer.userId === userId);
          return row ? { login: row.login, displayName: row.displayName } : null;
        },
      },
      twitchFrogChange: {
        findFirst: async () => {
          used('change');
          return null;
        },
      },
      twitchModLog: {
        create: async ({ data }: { data: Record<string, unknown> }) => {
          used('modlog');
          db.modLog.push(data);
        },
        createMany: async ({ data }: { data: Record<string, unknown>[] }) => {
          used('modlog');
          const fresh = data.filter((row) => !db.modLog.some((old) => old.id === row.id));
          db.modLog.push(...fresh);
          return { count: fresh.length };
        },
      },
    },
  };
});

/** What the frog Redis calls need: strings with NX, the scripts' effects, MGET. */
const strings = new Map<string, string>();
let list: string[] = [];
let seq = 0;
const fake = {
  set: vi.fn(async (key: string, value: string, ...rest: unknown[]): Promise<string | null> => {
    if (rest.includes('NX') && strings.has(key)) return null;
    strings.set(key, value);
    return 'OK';
  }),
  mget: vi.fn(async (...keys: string[]): Promise<(string | null)[]> =>
    keys.map((key) => strings.get(key) ?? null),
  ),
  eval: vi.fn(async (_lua: string, keys: number, ...rest: unknown[]): Promise<unknown> => {
    if (keys === 3) return seq > 0 ? String(seq) : '';
    seq += 1;
    list.push(JSON.stringify({ ...JSON.parse(String(rest[2])), seq }));
    return String(seq);
  }),
};
vi.mock('./redis', () => ({ getRedis: () => fake }));

const { editViewerFrogs, findFrogViewers, frogBoxClear, frogBoxTest, frogViewerHeld } =
  await import('./twitch-frogs-actions');
const { saveTwitchSection } = await import('./twitch-chat-actions');

/** A pretend store, one change at a time. `loseCommit` saves, then loses the answer. */
let rows: FrogChangeRow[] = [];
let loseCommit = false;
let storeDown = false;
let queue: Promise<unknown> = Promise.resolve();
const none = { copies: 0, shinies: 0 };
const store: FrogStore = {
  transaction(fn) {
    const run = queue.then(async () => {
      if (storeDown) throw new Error('database is down');
      const put = (userId: string, frogId: number, held: typeof none) => {
        db.held.set(`${userId}:${frogId}`, held);
        return held;
      };
      const get = (userId: string, frogId: number) => db.held.get(`${userId}:${frogId}`) ?? none;
      const tx: FrogTx = {
        lockViewer: async () => undefined,
        findChange: async (_guild, key) => rows.find((row) => row.requestKey === key) ?? null,
        usage: async () => ({ lastOpenAt: null, streamCount: 0 }),
        spendPoints: async () => {
          throw new Error('a give never charges');
        },
        balance: async () => 0,
        addCopy: async (_guild, userId, frogId) => {
          const { copies, shinies } = get(userId, frogId);
          return put(
            userId,
            frogId,
            copies === 4 ? { copies: 0, shinies: shinies + 1 } : { copies: copies + 1, shinies },
          );
        },
        removeCopy: async (_guild, userId, frogId) => {
          const { copies, shinies } = get(userId, frogId);
          if (copies + shinies === 0) return null;
          return put(
            userId,
            frogId,
            copies > 0 ? { copies: copies - 1, shinies } : { copies: 4, shinies: shinies - 1 },
          );
        },
        ownedIds: async (_guild, userId) =>
          [...db.held]
            .filter(([key, held]) => key.startsWith(`${userId}:`) && held.copies + held.shinies > 0)
            .map(([key]) => Number(key.split(':')[1])),
        createChange: async (row) => {
          const id = `change${rows.length + 1}`;
          rows.push({ ...row, id });
          return { id };
        },
      };
      const result = await fn(tx);
      if (loseCommit) {
        // And stay gone, so the check afterwards fails too.
        loseCommit = false;
        storeDown = true;
        throw new Error('connection lost');
      }
      return result;
    });
    queue = run.catch(() => undefined);
    return run;
  },
};

const settings = { volume: 40, position: 'left', size: 90 } as const;
const events = () => frogEventsAfter(list, 0);
const openOverlay = () => strings.set(`twitchfrogs:overlay:${GUILD}`, '1');
const hang = () => new Promise<never>(() => undefined);

beforeEach(() => {
  vi.clearAllMocks();
  strings.clear();
  list = [];
  seq = 0;
  rows = [];
  loseCommit = false;
  storeDown = false;
  queue = Promise.resolve();
  Object.assign(db, { viewers: [], owners: [], modLog: [], used: [], config: {}, store });
  db.held.clear();
  twitchAppGet.mockResolvedValue({ data: [LILY] });
});

describe('Send test box', () => {
  it('sends the chosen frog with the settings as edited, and never touches the database', async () => {
    openOverlay();
    await expect(frogBoxTest(GUILD, { frogId: 18, settings })).resolves.toEqual({
      ok: true,
      frog: 'Stargazer #18',
    });
    expect(assertCanManage).toHaveBeenCalledWith({ user: { id: 'manager' } }, GUILD);
    expect(events()).toMatchObject([
      {
        type: 'box',
        source: 'test',
        frog: { id: 18, name: 'Stargazer', rarity: 'epic' },
        isNew: true,
        total: 24,
        settings,
      },
    ]);
    expect(events()[0]?.id).toMatch(/^test-/);
    expect(db.used).toEqual([]);
    expect(writeAuditLog).not.toHaveBeenCalled();
  });

  it('picks any frog when none is chosen', async () => {
    openOverlay();
    expect((await frogBoxTest(GUILD, { frogId: null, settings })).ok).toBe(true);
    const [event] = events();
    expect(FROGS.map((frog) => frog.id)).toContain(event?.type === 'box' && event.frog.id);
  });

  it('says when the overlay isn’t open', async () => {
    expect((await frogBoxTest(GUILD, { frogId: 1, settings })).note).toMatch(/isn’t open in OBS/);
    expect(events()).toHaveLength(1);
  });

  it('sends one at a time', async () => {
    await frogBoxTest(GUILD, { frogId: 1, settings });
    expect((await frogBoxTest(GUILD, { frogId: 1, settings })).error).toMatch(/One test at a time/);
    expect(events()).toHaveLength(1);
  });

  it('refuses an unknown frog and settings that are out of range', async () => {
    for (const input of [
      { frogId: 999, settings },
      { frogId: 1.5, settings },
      { frogId: 1, settings: { ...settings, volume: Number.NaN } },
      { frogId: 1, settings: { ...settings, size: 400 } },
      { frogId: 1, settings: { ...settings, position: 'top' as never } },
      null as never,
    ]) {
      expect((await frogBoxTest(GUILD, input)).ok).toBe(false);
    }
    expect(list).toEqual([]);
  });

  it('gives up when Redis hangs', async () => {
    fake.set.mockImplementationOnce(hang);
    const start = Date.now();
    expect((await frogBoxTest(GUILD, { frogId: 1, settings })).error).toMatch(/Couldn’t send/);
    expect(Date.now() - start).toBeLessThan(FROG_REDIS_TIMEOUT_MS + 1_000);
  });

  it('still counts as sent when only the overlay check hangs', async () => {
    fake.mget.mockImplementationOnce(hang);
    expect(await frogBoxTest(GUILD, { frogId: 1, settings })).toEqual({
      ok: true,
      frog: 'Puddle #1',
    });
  });
});

describe('Clear screen', () => {
  it('clears, and logs who did it', async () => {
    seq = 7;
    await expect(frogBoxClear(GUILD)).resolves.toEqual({ ok: true, cleared: true });
    expect(db.modLog).toMatchObject([
      { kind: 'frog', action: 'clear', actor: 'dashboard:manager' },
    ]);
    // Nobody's collection is opened, let alone changed.
    expect(db.used).toEqual(['modlog']);
  });

  it('says when there was nothing to clear', async () => {
    await expect(frogBoxClear(GUILD)).resolves.toEqual({ ok: true, cleared: false });
    expect(db.used).toEqual([]);
  });

  it('gives up when Redis hangs', async () => {
    fake.eval.mockImplementationOnce(hang);
    expect((await frogBoxClear(GUILD)).ok).toBe(false);
    expect(db.used).toEqual([]);
  });
});

describe('finding a viewer', () => {
  it('puts who has the name on Twitch now first, and marks who had it before', async () => {
    db.viewers = [
      { userId: '55', login: 'lily', displayName: 'OldLily' },
      { userId: '66', login: 'lilypad', displayName: 'LilyPad' },
    ];
    db.owners = [{ userId: '77', login: 'renamed', displayName: 'Renamed' }];
    db.held.set('77:1', { copies: 2, shinies: 0 });
    const result = await findFrogViewers(GUILD, ' @Lily ');
    expect(twitchAppGet).toHaveBeenCalledWith('/users', { login: 'lily' });
    expect(result.twitch).toBe('found');
    expect(result.viewers?.map(({ userId, note }) => [userId, note])).toEqual([
      ['101', null],
      ['55', 'old-name'],
      ['77', 'old-name'],
      ['66', null],
    ]);
    expect(result.viewers?.[2]?.held).toEqual([{ frogId: 1, copies: 2, shinies: 0 }]);
  });

  it('tells "nobody has that name" from "Twitch didn’t answer"', async () => {
    db.viewers = [{ userId: '55', login: 'lily', displayName: 'Lily' }];
    twitchAppGet.mockResolvedValue({ data: [] });
    expect(await findFrogViewers(GUILD, 'lily')).toMatchObject({
      twitch: 'none',
      viewers: [{ userId: '55', note: 'gone' }],
    });
    twitchAppGet.mockResolvedValue(null);
    expect(await findFrogViewers(GUILD, 'lily')).toMatchObject({
      twitch: 'no-answer',
      viewers: [{ userId: '55', note: null }],
    });
  });

  it('asks nobody about something that can’t be a name', async () => {
    for (const name of ['', 'two words', 'a'.repeat(26), '<b>', 7 as never]) {
      expect((await findFrogViewers(GUILD, name)).ok).toBe(false);
    }
    expect(twitchAppGet).not.toHaveBeenCalled();
    expect(db.used).toEqual([]);
  });
});

const ask = (over: Partial<Parameters<typeof editViewerFrogs>[1]> = {}) =>
  editViewerFrogs(GUILD, { kind: 'give', userId: '101', frogId: 1, requestId: FORM, ...over });

describe('reading again what a viewer has', () => {
  it('answers with today’s frogs, for an id only', async () => {
    db.held.set('101:3', { copies: 1, shinies: 1 });
    expect(await frogViewerHeld(GUILD, '101')).toEqual({
      ok: true,
      held: [{ frogId: 3, copies: 1, shinies: 1 }],
    });
    expect(await frogViewerHeld(GUILD, 'lily')).toEqual({ ok: false });
  });
});

describe('giving and removing a frog', () => {
  it('gives one, by the Twitch id, and logs it in both logs', async () => {
    await expect(ask()).resolves.toEqual({
      ok: true,
      message: 'Gave Lily one Puddle #1. They have 1 copy now.',
      held: { copies: 1, shinies: 0 },
    });
    expect(twitchAppGet).toHaveBeenCalledWith('/users', { id: '101' });
    expect(rows).toMatchObject([
      {
        kind: 'give',
        userId: '101',
        by: 'dashboard:manager',
        source: 'dashboard',
        requestKey: `dash:${FORM}`,
        cost: 0,
      },
    ]);
    expect(db.modLog).toMatchObject([
      {
        kind: 'frog',
        action: 'give',
        detail: 'Gave Puddle #1. Now: 1 copy',
        userId: '101',
        actor: 'dashboard:manager',
      },
    ]);
    expect(writeAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({
        guildId: GUILD,
        userId: 'manager',
        action: 'twitch.frogs.give',
        after: expect.objectContaining({ login: 'lily', frogId: 1, copies: 1 }),
      }),
    );
  });

  it('changes nothing on a second click, and logs it once', async () => {
    const [first, second] = await Promise.all([ask(), ask()]);
    expect(first.message).toBe('Gave Lily one Puddle #1. They have 1 copy now.');
    expect(second).toMatchObject({ ok: true, held: { copies: 1, shinies: 0 } });
    expect(second.message).toMatch(/already saved.*Nothing changed twice/);
    expect(rows).toHaveLength(1);
    expect(db.modLog).toHaveLength(1);
    expect(writeAuditLog).toHaveBeenCalledTimes(1);
  });

  it('says so when the fifth copy makes a Shiny, and undoes exactly that', async () => {
    db.held.set('101:1', { copies: 4, shinies: 0 });
    expect((await ask()).message).toBe(
      'Gave Lily one Puddle #1. Five copies became a Shiny! They have 1 Shiny now.',
    );
    expect(await ask({ kind: 'remove', requestId: 'form-0002' })).toEqual({
      ok: true,
      message:
        'Took one Puddle #1 from Lily. A Shiny went back to 4 copies. They have 4 copies now.',
      held: { copies: 4, shinies: 0 },
    });
  });

  it('refuses what they don’t have, unknown frogs and a used form', async () => {
    expect(await ask({ kind: 'remove' })).toMatchObject({
      ok: false,
      error: 'Lily doesn’t have that frog. Nothing changed.',
    });
    expect((await ask({ frogId: 999 })).error).toMatch(/no such frog/);
    await ask();
    expect(await ask({ frogId: 2 })).toMatchObject({ ok: false, newRequest: true });
    expect(rows).toHaveLength(1);
    expect(db.modLog).toHaveLength(1);
  });

  it('says nothing changed when the database is down', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    storeDown = true;
    expect((await ask()).error).toMatch(/Nothing changed/);
    expect(db.modLog).toEqual([]);
    errors.mockRestore();
  });

  it('admits it isn’t sure after a lost answer, and the next press finds out and logs it', async () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    loseCommit = true;
    const lost = await ask();
    expect(lost.ok).toBe(false);
    expect(lost.error).toMatch(/may have been saved/);
    expect(db.modLog).toEqual([]);

    storeDown = false;
    expect((await ask()).message).toMatch(/already saved/);
    expect(db.held.get('101:1')).toEqual({ copies: 1, shinies: 0 });
    expect(db.modLog).toHaveLength(1);
    expect(writeAuditLog).toHaveBeenCalledTimes(1);
    errors.mockRestore();
  });

  it('uses the names the bot knows when Twitch doesn’t answer, and refuses a stranger', async () => {
    twitchAppGet.mockResolvedValue(null);
    expect((await ask()).error).toMatch(/Twitch didn’t answer/);
    expect(rows).toEqual([]);
    db.viewers = [{ userId: '101', login: 'lily', displayName: 'Lily' }];
    expect((await ask()).ok).toBe(true);
  });

  it('checks its input', async () => {
    for (const over of [
      { userId: 'lily' },
      { frogId: -1 },
      { kind: 'open' as never },
      { requestId: 'x' },
      { requestId: 'chat:12345678' },
    ]) {
      expect((await ask(over)).ok).toBe(false);
    }
    expect(db.used).toEqual([]);
  });
});

describe('someone who can’t manage the server', () => {
  it('can’t press anything', async () => {
    assertCanManage.mockRejectedValue(new Error('Forbidden'));
    await expect(frogBoxTest(GUILD, { frogId: 1, settings })).rejects.toThrow('Forbidden');
    await expect(frogBoxClear(GUILD)).rejects.toThrow('Forbidden');
    await expect(findFrogViewers(GUILD, 'lily')).rejects.toThrow('Forbidden');
    await expect(frogViewerHeld(GUILD, '101')).rejects.toThrow('Forbidden');
    await expect(ask()).rejects.toThrow('Forbidden');
    expect(fake.set).not.toHaveBeenCalled();
    expect(fake.eval).not.toHaveBeenCalled();
    expect(db.used).toEqual([]);
    assertCanManage.mockResolvedValue(undefined);
  });
});

describe('saving the settings', () => {
  const box = twitchChatConfigSchema.parse({}).frogBox;

  it('saves the section', async () => {
    const next = { ...box, enabled: true, cost: 200 };
    await expect(saveTwitchSection(GUILD, 'frogBox', next)).resolves.toMatchObject({ ok: true });
    expect(applyTwitchChatConfig).toHaveBeenCalledWith(
      GUILD,
      expect.objectContaining({ frogBox: next }),
      'manager',
    );
  });

  it('refuses odds that don’t add up, and a name that’s taken', async () => {
    const odds = { ...box.odds, common: 59.9 };
    expect((await saveTwitchSection(GUILD, 'frogBox', { ...box, odds })).error).toMatch(
      /exactly 100%/,
    );
    db.config = { commands: [{ id: 'c1', name: 'frogs', response: 'ribbit' }] };
    expect((await saveTwitchSection(GUILD, 'frogBox', { ...box, enabled: true })).error).toMatch(
      /!frogs is a/,
    );
    expect(applyTwitchChatConfig).not.toHaveBeenCalled();
  });
});
