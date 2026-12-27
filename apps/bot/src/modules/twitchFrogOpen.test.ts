import { frogHoldings, frogOwnersByLogin, frogStore, prisma } from '@refx/database';
import {
  editFrogs,
  openFrogBox,
  twitchChatConfigSchema,
  type FrogChangeRow,
  type FrogOpenRequest,
  type FrogStore,
  type FrogTx,
  type FrogViewer,
} from '@refx/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

/**
 * Opening boxes, and mods giving and removing frogs. The same rules run on a
 * pretend store and, unless VITEST_SKIP_INTEGRATION=1, on a real Postgres.
 */

const GUILD = `test-frogs-${Date.now()}-${process.pid}`;
const LILY: FrogViewer = { userId: '101', login: 'lily', displayName: 'Lily' };
const TAD: FrogViewer = { userId: '102', login: 'tad', displayName: 'Tad' };
const START = Date.UTC(2026, 11, 27, 12);

/** What a test needs besides the store itself. */
interface World {
  store: FrogStore;
  reset(): Promise<void>;
  points(userId: string, points?: number): Promise<number | null>;
  held(userId: string): Promise<Record<number, string>>;
  history(userId: string): Promise<FrogChangeRow[]>;
  endStream(at: Date): Promise<void>;
}

function pretend(): World {
  let points = new Map<string, number>();
  let frogs = new Map<string, { copies: number; shinies: number }>();
  let rows: FrogChangeRow[] = [];
  let ended: Date | null = null;
  const locks = new Map<string, Promise<void>>();
  const mine = (userId: string) =>
    [...frogs]
      .filter(([key, held]) => key.startsWith(`${userId}:`) && held.copies + held.shinies > 0)
      .map(([key, held]) => [Number(key.split(':')[1]), held] as const);
  const store: FrogStore = {
    async transaction(fn) {
      const undo: (() => void)[] = [];
      const release: (() => void)[] = [];
      const setPoints = (userId: string, value: number) => {
        const before = points.get(userId) ?? 0;
        undo.push(() => points.set(userId, before));
        points.set(userId, value);
      };
      const setFrog = (key: string, held: { copies: number; shinies: number }) => {
        const before = frogs.get(key);
        undo.push(() => (before ? frogs.set(key, before) : frogs.delete(key)));
        frogs.set(key, held);
        return held;
      };
      const tx: FrogTx = {
        async lockViewer(_guild, userId) {
          const before = locks.get(userId) ?? Promise.resolve();
          let free = () => undefined as void;
          locks.set(
            userId,
            before.then(() => new Promise<void>((done) => (free = done))),
          );
          release.push(() => free());
          await before;
        },
        findChange: async (_guild, key) => rows.find((row) => row.requestKey === key) ?? null,
        usage: async ({ userId, streamId }) => {
          const opens = rows.filter((row) => row.userId === userId && row.kind === 'open');
          return {
            lastOpenAt: opens.at(-1)?.at ?? null,
            streamCount: opens.filter(
              (row) => row.streamId === streamId && (streamId || !ended || row.at >= ended),
            ).length,
          };
        },
        spendPoints: async (_guild, userId, amount) => {
          const have = points.get(userId) ?? 0;
          if (have < amount) return null;
          setPoints(userId, have - amount);
          return have - amount;
        },
        balance: async (_guild, userId) => points.get(userId) ?? 0,
        addCopy: async (_guild, userId, frogId) => {
          const key = `${userId}:${frogId}`;
          const { copies, shinies } = frogs.get(key) ?? { copies: 0, shinies: 0 };
          return setFrog(
            key,
            copies === 4 ? { copies: 0, shinies: shinies + 1 } : { copies: copies + 1, shinies },
          );
        },
        removeCopy: async (_guild, userId, frogId) => {
          const key = `${userId}:${frogId}`;
          const { copies, shinies } = frogs.get(key) ?? { copies: 0, shinies: 0 };
          if (copies + shinies === 0) return null;
          return setFrog(
            key,
            copies > 0 ? { copies: copies - 1, shinies } : { copies: 4, shinies: shinies - 1 },
          );
        },
        ownedIds: async (_guild, userId) => mine(userId).map(([id]) => id),
        createChange: async (row) => {
          const saved = { ...row, id: `row${rows.length + 1}` };
          rows.push(saved);
          undo.push(() => (rows = rows.filter((other) => other !== saved)));
          return { id: saved.id };
        },
      };
      try {
        return await fn(tx);
      } catch (error) {
        for (const step of undo.reverse()) step();
        throw error;
      } finally {
        for (const free of release) free();
      }
    },
  };
  return {
    store,
    async reset() {
      points = new Map();
      frogs = new Map();
      rows = [];
      ended = null;
    },
    async points(userId, value) {
      if (value !== undefined) points.set(userId, value);
      return points.get(userId) ?? null;
    },
    held: async (userId) =>
      Object.fromEntries(mine(userId).map(([id, held]) => [id, `${held.copies}+${held.shinies}`])),
    history: async (userId) => rows.filter((row) => row.userId === userId),
    endStream: async (at) => void (ended = at),
  };
}

function postgres(): World {
  return {
    store: frogStore(),
    async reset() {
      const where = { guildId: GUILD };
      await prisma.twitchFrog.deleteMany({ where });
      await prisma.twitchFrogChange.deleteMany({ where });
      await prisma.twitchViewer.deleteMany({ where });
      await prisma.twitchStream.deleteMany({ where });
    },
    async points(userId, points) {
      const key = { guildId: GUILD, userId };
      if (points !== undefined) {
        await prisma.twitchViewer.upsert({
          where: { guildId_userId: key },
          update: { points },
          create: { ...key, login: userId, displayName: userId, points },
        });
      }
      const row = await prisma.twitchViewer.findUnique({ where: { guildId_userId: key } });
      return row?.points ?? null;
    },
    held: async (userId) =>
      Object.fromEntries(
        (await frogHoldings(GUILD, userId)).map((row) => [
          row.frogId,
          `${row.copies}+${row.shinies}`,
        ]),
      ),
    history: async (userId) =>
      (
        await prisma.twitchFrogChange.findMany({
          where: { guildId: GUILD, userId },
          orderBy: { createdAt: 'asc' },
        })
      ).map((row) => ({ ...row, kind: row.kind as FrogChangeRow['kind'], at: row.createdAt })),
    endStream: async (endedAt) => {
      await prisma.twitchStream.create({
        data: {
          guildId: GUILD,
          broadcasterId: '1',
          startedAt: new Date(endedAt.getTime() - 60_000),
          endedAt,
        },
      });
    },
  };
}

const worlds: [string, () => World, boolean][] = [
  ['pretend store', pretend, true],
  ['Postgres (integration)', postgres, process.env.VITEST_SKIP_INTEGRATION !== '1'],
];

describe.each(worlds)('frog boxes, %s', (name, make, run) => {
  describe.runIf(run)('rules', () => {
    const real = name.startsWith('Postgres');
    const world = make();
    let clock = START;
    let sent = 0;

    /** Always the first frog of the rarity at this point of the roll: 0 = Puddle #1. */
    const roll = (at: number) => (max: number) => (max === 1_000 ? at : 0);
    const request = (over: Partial<FrogOpenRequest> = {}, box: object = {}): FrogOpenRequest => ({
      guildId: GUILD,
      config: twitchChatConfigSchema.parse({
        points: { enabled: true, ignored: ['streamelements'] },
        frogBox: { enabled: true, cooldown: 0, ...box },
      }),
      viewer: LILY,
      level: 'everyone',
      live: true,
      streamId: 's1',
      requestKey: `chat:m${++sent}`,
      random: roll(0),
      now: () => clock,
      ...over,
    });
    const open = (over: Partial<FrogOpenRequest> = {}, box: object = {}, store = world.store) =>
      openFrogBox(store, request(over, box));
    const edit = (
      kind: 'give' | 'remove',
      frogId = 1,
      over: { requestKey?: string; viewer?: FrogViewer } = {},
      store = world.store,
    ) =>
      editFrogs(store, {
        guildId: GUILD,
        kind,
        viewer: LILY,
        frogId,
        by: 'twitch:9:mod',
        requestKey: `chat:m${++sent}`,
        now: () => clock,
        ...over,
      });
    /** The history, added up, must be the collection. */
    const addsUp = async (userId = LILY.userId) => {
      const sums = new Map<number, [number, number]>();
      for (const row of await world.history(userId)) {
        const [copies, shinies] = sums.get(row.frogId) ?? [0, 0];
        sums.set(row.frogId, [copies + row.copiesDelta, shinies + row.shiniesDelta]);
      }
      const total = [...sums].filter(([, [c, s]]) => c + s > 0);
      expect(Object.fromEntries(total.map(([id, [c, s]]) => [id, `${c}+${s}`]))).toEqual(
        await world.held(userId),
      );
    };
    /** The store, breaking at one step. */
    const broken = (
      step: keyof FrogTx,
      error = new Error('the database went away'),
    ): FrogStore => ({
      transaction: (fn) =>
        world.store.transaction((tx) =>
          fn({ ...tx, [step]: () => Promise.reject(error) } as FrogTx),
        ),
    });
    /** The store, losing the answer to its first COMMIT (saved or not), then `after`. */
    const lostCommit = (saved: boolean, after: 'works' | 'fails' = 'works'): FrogStore => {
      let first = true;
      return {
        async transaction(fn) {
          if (!first) {
            if (after === 'fails') throw new Error('still gone');
            return world.store.transaction(fn);
          }
          first = false;
          if (saved) await world.store.transaction(fn);
          else {
            await world.store
              .transaction(async (tx) => {
                await fn(tx);
                throw new Error('rolled back');
              })
              .catch(() => undefined);
          }
          throw new Error('connection lost');
        },
      };
    };

    beforeAll(async () => {
      if (real) await prisma.guild.create({ data: { id: GUILD } });
    });
    beforeEach(async () => {
      clock = START;
      await world.reset();
    });
    afterAll(async () => {
      if (!real) return;
      await prisma.guild.deleteMany({ where: { id: GUILD } });
      await prisma.$disconnect();
    });

    it('charges, gives the frog and writes it down', async () => {
      await world.points(LILY.userId, 500);
      const result = await open({ random: roll(870) });
      expect(result).toMatchObject({
        ok: true,
        balance: 350,
        change: {
          viewer: LILY,
          frog: { id: 18, name: 'Stargazer', rarity: 'epic' },
          copies: 1,
          shinies: 0,
          isNew: true,
          merged: false,
          owned: 1,
          total: 24,
          cost: 150,
        },
      });
      expect(await world.points(LILY.userId)).toBe(350);
      expect(await world.held(LILY.userId)).toEqual({ 18: '1+0' });
      const [row] = await world.history(LILY.userId);
      expect(row).toMatchObject({
        kind: 'open',
        cost: 150,
        streamId: 's1',
        source: 'chat',
        by: null,
      });
      expect(row?.at.getTime()).toBe(START);
      await addsUp();
    });

    it('opens exactly what the points cover, however many are tried at once', async () => {
      await world.points(LILY.userId, 500);
      const results = await Promise.all(Array.from({ length: 12 }, () => open()));
      expect(results.filter((result) => result.ok)).toHaveLength(3);
      expect(results.filter((result) => !result.ok && result.reason === 'short')).toHaveLength(9);
      expect(await world.points(LILY.userId)).toBe(50);
      expect(await world.held(LILY.userId)).toEqual({ 1: '3+0' });
      await addsUp();
    });

    it('opens one with the cooldown on, however many are tried at once', async () => {
      await world.points(LILY.userId, 5_000);
      const results = await Promise.all(
        Array.from({ length: 12 }, () => open({}, { cooldown: 60 })),
      );
      expect(results.filter((result) => result.ok)).toHaveLength(1);
      expect(await world.points(LILY.userId)).toBe(4_850);
      clock += 45_000;
      expect(await open({}, { cooldown: 60 })).toEqual({
        ok: false,
        reason: 'cooldown',
        retryAfterMs: 15_000,
      });
      clock += 15_000;
      expect((await open({}, { cooldown: 60 })).ok).toBe(true);
    });

    it('opens side by side for different viewers', async () => {
      await world.points(LILY.userId, 150);
      await world.points(TAD.userId, 150);
      const results = await Promise.all([open(), open({ viewer: TAD })]);
      expect(results.every((result) => result.ok)).toBe(true);
    });

    it('turns the fifth copy into a Shiny', async () => {
      for (let i = 0; i < 4; i++) await open({}, { cost: 0 });
      expect(await world.held(LILY.userId)).toEqual({ 1: '4+0' });
      const fifth = await open({}, { cost: 0 });
      expect(fifth).toMatchObject({
        ok: true,
        change: { copies: 0, shinies: 1, merged: true, isNew: false, owned: 1 },
      });
      const sixth = await open({}, { cost: 0 });
      expect(sixth).toMatchObject({
        ok: true,
        change: { copies: 1, shinies: 1, merged: false, isNew: false },
      });
      await addsUp();
    });

    it('merges once when two fifth copies race', async () => {
      for (let i = 0; i < 4; i++) await open({}, { cost: 0 });
      const both = await Promise.all([open({}, { cost: 0 }), open({}, { cost: 0 })]);
      expect(both.map((result) => result.ok && result.change.merged).sort()).toEqual([false, true]);
      expect(await world.held(LILY.userId)).toEqual({ 1: '1+1' });
      await addsUp();
    });

    it('takes nothing from a viewer who is short', async () => {
      await world.points(LILY.userId, 149);
      expect(await open()).toEqual({ ok: false, reason: 'short', balance: 149 });
      expect(await world.points(LILY.userId)).toBe(149);
      expect(await world.history(LILY.userId)).toEqual([]);
    });

    it.each(['findChange', 'usage', 'spendPoints', 'addCopy', 'ownedIds', 'createChange'] as const)(
      'changes nothing when %s fails',
      async (step) => {
        await world.points(LILY.userId, 500);
        await open();
        const failed = await open({}, {}, broken(step));
        expect(failed).toMatchObject({ ok: false, reason: 'failed' });
        expect(await world.points(LILY.userId)).toBe(350);
        expect(await world.held(LILY.userId)).toEqual({ 1: '1+0' });
        expect(await world.history(LILY.userId)).toHaveLength(1);
      },
    );

    it('gives a free box to someone with no points row', async () => {
      expect(await open({}, { cost: 0 })).toMatchObject({ ok: true, balance: null });
      expect(await world.points(LILY.userId)).toBeNull();
    });

    it('opens one box per Twitch message', async () => {
      await world.points(LILY.userId, 500);
      const twice = { requestKey: 'chat:same' };
      const results = await Promise.all([open(twice), open(twice)]);
      expect(results.map((result) => (result.ok ? 'opened' : result.reason)).sort()).toEqual([
        'opened',
        'repeat',
      ]);
      expect(await world.points(LILY.userId)).toBe(350);
    });

    it('keeps the collection through a rename, and not for whoever takes the old name', async () => {
      await open({}, { cost: 0 });
      await open({ viewer: { ...LILY, login: 'lilypad' } }, { cost: 0 });
      await open({ viewer: { ...TAD, login: 'lily' }, random: roll(600) }, { cost: 0 });
      expect(await world.held(LILY.userId)).toEqual({ 1: '2+0' });
      expect(await world.held(TAD.userId)).toEqual({ 11: '1+0' });
    });

    it('limits boxes per stream, counting an offline stretch as one', async () => {
      const box = { cost: 0, perStream: 2, liveOnly: false };
      await edit('give');
      for (const ok of [true, true, false]) expect((await open({}, box)).ok).toBe(ok);
      expect((await open({ streamId: 's2' }, box)).ok).toBe(true);
      clock += 60_000;
      await world.endStream(new Date(clock));
      clock += 1_000;
      const offline = { live: false, streamId: null };
      for (const ok of [true, true, false]) expect((await open(offline, box)).ok).toBe(ok);
      clock += 60_000;
      await world.endStream(new Date(clock));
      expect((await open(offline, box)).ok).toBe(true);
    });

    it('refuses before touching the database', async () => {
      const nothing: FrogStore = { transaction: () => Promise.reject(new Error('used')) };
      const reason = async (over: Partial<FrogOpenRequest>, box: object = {}) => {
        const result = await open(over, box, nothing);
        return result.ok || result.reason;
      };
      expect(await reason({}, { enabled: false })).toBe('disabled');
      expect(await reason({ viewer: { ...TAD, login: 'StreamElements' } })).toBe('ignored');
      expect(await reason({}, { permission: 'moderator' })).toBe('permission');
      expect(await reason({ live: false })).toBe('offline');
      expect(await reason({ streamId: null }, { perStream: 1 })).toBe('no_stream');
      const off = twitchChatConfigSchema.parse({ frogBox: { enabled: true } });
      expect(await reason({ config: { ...off, points: { ...off.points, enabled: false } } })).toBe(
        'points_off',
      );
    });

    describe('when the answer to COMMIT is lost', () => {
      it('finds the box that was saved, and does not open another', async () => {
        await world.points(LILY.userId, 500);
        const result = await open({ random: roll(870) }, {}, lostCommit(true));
        expect(result).toMatchObject({
          ok: true,
          balance: null,
          change: { frog: { id: 18 }, isNew: true, owned: 1, total: 24 },
        });
        expect(await world.points(LILY.userId)).toBe(350);
        expect(await world.history(LILY.userId)).toHaveLength(1);
      });

      it('knows nothing was taken when it was not saved', async () => {
        await world.points(LILY.userId, 500);
        expect(await open({}, {}, lostCommit(false))).toMatchObject({ reason: 'failed' });
        expect(await world.points(LILY.userId)).toBe(500);
      });

      it('says it is unsure when it cannot look', async () => {
        expect(await open({}, { cost: 0 }, lostCommit(true, 'fails'))).toMatchObject({
          reason: 'unsure',
        });
      });

      it('reports a give the same way', async () => {
        expect(await edit('give', 1, {}, lostCommit(true))).toMatchObject({
          ok: true,
          repeat: false,
          change: { kind: 'give', copies: 1 },
        });
        expect(await world.held(LILY.userId)).toEqual({ 1: '1+0' });
      });
    });

    describe('mods', () => {
      it('give and remove a frog, written down with who did it', async () => {
        expect(await edit('give', 7)).toMatchObject({
          ok: true,
          repeat: false,
          change: { isNew: true, owned: 1, cost: 0 },
        });
        expect(await edit('remove', 7)).toMatchObject({
          ok: true,
          change: { copies: 0, shinies: 0, isNew: false, owned: 0 },
        });
        const rows = await world.history(LILY.userId);
        expect(rows.map((row) => [row.kind, row.copiesDelta, row.by])).toEqual([
          ['give', 1, 'twitch:9:mod'],
          ['remove', -1, 'twitch:9:mod'],
        ]);
        await addsUp();
      });

      it('undo a give exactly, even one that made a Shiny', async () => {
        for (let i = 0; i < 4; i++) await edit('give');
        expect(await edit('give')).toMatchObject({ change: { merged: true, shinies: 1 } });
        expect(await edit('remove')).toMatchObject({
          change: { copies: 4, shinies: 0, merged: false },
        });
        expect(await world.held(LILY.userId)).toEqual({ 1: '4+0' });
        await addsUp();
      });

      it('are told when there is nothing to remove, or no such frog', async () => {
        expect(await edit('remove')).toEqual({ ok: false, reason: 'not_owned' });
        await edit('give');
        await edit('remove');
        expect(await edit('remove')).toEqual({ ok: false, reason: 'not_owned' });
        expect(await edit('give', 99)).toEqual({ ok: false, reason: 'unknown_frog' });
        expect(await world.history(LILY.userId)).toHaveLength(2);
      });

      it('change it once when a click is repeated', async () => {
        const again = { requestKey: 'dash:1' };
        expect(await edit('give', 1, again)).toMatchObject({ repeat: false });
        expect(await edit('give', 1, again)).toMatchObject({ ok: true, repeat: true });
        expect(await edit('give', 2, again)).toEqual({ ok: false, reason: 'key_used' });
        expect(await world.held(LILY.userId)).toEqual({ 1: '1+0' });
      });

      it('may do it while boxes are opening', async () => {
        await Promise.all([
          open({}, { cost: 0 }),
          edit('give'),
          open({}, { cost: 0 }),
          edit('give'),
          edit('give'),
          open({}, { cost: 0 }),
        ]);
        expect(await world.held(LILY.userId)).toEqual({ 1: '1+1' });
        await addsUp();
      });

      it('never start a wait or use up a box', async () => {
        await edit('give');
        expect((await open({}, { cost: 0, cooldown: 60, perStream: 1 })).ok).toBe(true);
      });

      it('make a frog new again by removing the last copy', async () => {
        await open({}, { cost: 0 });
        await edit('remove');
        expect(await open({}, { cost: 0 })).toMatchObject({ change: { isNew: true, owned: 1 } });
      });
    });

    it.runIf(real)('finds the owners of a login Twitch no longer knows', async () => {
      await edit('give');
      expect(await frogOwnersByLogin(GUILD, 'LILY')).toEqual([LILY]);
      await edit('give', 1, { viewer: { ...TAD, login: 'lily' } });
      expect(await frogOwnersByLogin(GUILD, 'lily')).toHaveLength(2);
      expect(await frogOwnersByLogin(GUILD, 'nobody')).toEqual([]);
    });

    it.runIf(real)('cannot store more than 4 copies, whatever the code does', async () => {
      const data = { guildId: GUILD, userId: LILY.userId, frogId: 1 };
      await expect(prisma.twitchFrog.create({ data: { ...data, copies: 5 } })).rejects.toThrow();
      await expect(prisma.twitchFrog.create({ data: { ...data, shinies: -1 } })).rejects.toThrow();
    });
  });
});
