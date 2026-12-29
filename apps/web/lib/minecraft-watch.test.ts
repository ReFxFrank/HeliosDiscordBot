import { createHash, randomUUID } from 'node:crypto';
import { prisma, type PrismaClient } from '@refx/database';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleAgentRequest } from './minecraft-agent';
import type { McStore } from './minecraft-control-state';
import { codeLeftMs } from './minecraft-link';
import { loadLinkCard, minecraftLinkOpen } from './minecraft-link-card';
import {
  claimLink,
  drawLinkCode,
  makeLinkCode,
  readLinkCode,
  unlinkViewer,
  type LinkStore,
} from './minecraft-link-store';
import { answerWatch, readWatch } from './minecraft-watch';

/**
 * Watch rewards (section 7 of the watch rewards spec): codes, links and the
 * `watch` part of the agent's sync. The same rules run against a pretend
 * database and, unless VITEST_SKIP_INTEGRATION=1, a real Postgres. Redis is a
 * Map with a clock moved by hand.
 */

const MINUTE = 60_000;
const GUILD = `test-watch-${Date.now()}-${process.pid}`;
const KEY = 'test-key-not-a-secret';
const HASH = createHash('sha256').update(KEY).digest('hex');
const MOSS = '069a79f4-44e9-4726-a5be-fca90e38aaf5';
const FERN = '853c80ef-3c37-49fd-aa49-938b674adae6';
const ANN = { id: '111', login: 'ann' };
const BEN = { id: '222', login: 'ben' };

let clock = Date.now();

class MapStore implements LinkStore, McStore {
  values = new Map<string, { value: string; until: number }>();
  sets = new Map<string, { members: Set<string>; until: number }>();
  mode: 'up' | 'down' | 'hangs' = 'up';
  /** Only calls about link codes fail; the sync's own still work. */
  onlyLinks = true;
  private async reach(key: string) {
    if (this.onlyLinks && !key.startsWith('mc:link:')) return;
    if (this.mode === 'down') throw new Error('Redis is down');
    if (this.mode === 'hangs') await new Promise(() => undefined);
  }
  private live(key: string) {
    const entry = this.values.get(key);
    return entry && entry.until > clock ? entry.value : null;
  }
  async get(key: string) {
    await this.reach(key);
    return this.live(key);
  }
  async mget(...keys: string[]) {
    return keys.map((key) => this.live(key));
  }
  async set(key: string, value: string, _mode?: 'EX', seconds = 1e9, nx?: 'NX') {
    await this.reach(key);
    if (nx && this.live(key) !== null) return null;
    this.values.set(key, { value, until: clock + seconds * 1000 });
    return 'OK';
  }
  async del(...keys: string[]) {
    for (const key of keys) await this.reach(key);
    return keys.filter((key) => this.values.delete(key)).length;
  }
  /** Nobody has the console open. */
  async eval() {
    return null;
  }
  private members(key: string) {
    const entry = this.sets.get(key);
    if (entry && entry.until > clock) return entry;
    const fresh = { members: new Set<string>(), until: Number.POSITIVE_INFINITY };
    this.sets.set(key, fresh);
    return fresh;
  }
  async sadd(key: string, member: string) {
    await this.reach(key);
    this.members(key).members.add(member);
    return 1;
  }
  async scard(key: string) {
    await this.reach(key);
    return this.members(key).members.size;
  }
  async expire(key: string, seconds: number, _nx: 'NX') {
    await this.reach(key);
    const entry = this.members(key);
    if (entry.until === Number.POSITIVE_INFINITY) entry.until = clock + seconds * 1000;
    return 1;
  }
}

interface Row {
  guildId: string;
  twitchUserId: string;
  twitchLogin: string;
  minecraftUuid: string;
  minecraftName: string;
}

/** Just enough of the database for these rules, unique keys included. */
function pretendDb() {
  let links: Row[] = [];
  let viewers: { userId: string; login: string; watchSeconds: number }[] = [];
  const fits = (row: Row, where: Partial<Row> & { OR?: Partial<Row>[] }): boolean =>
    Object.entries(where).every(([key, value]) =>
      key === 'OR'
        ? (value as Partial<Row>[]).some((part) => fits(row, part))
        : row[key as keyof Row] === value,
    );
  const db = {
    guild: { create: async () => undefined, deleteMany: async () => undefined },
    twitchViewer: {
      create: async ({ data }: { data: (typeof viewers)[number] }) => void viewers.push(data),
      deleteMany: async () => void (viewers = []),
    },
    minecraftLink: {
      create: async ({ data }: { data: Row }) => {
        const taken = links.some(
          (row) =>
            row.twitchUserId === data.twitchUserId || row.minecraftUuid === data.minecraftUuid,
        );
        if (taken) throw Object.assign(new Error('Unique constraint failed'), { code: 'P2002' });
        links.push(data);
      },
      findUnique: async ({ where }: { where: { guildId_twitchUserId: Partial<Row> } }) =>
        links.find((row) => fits(row, where.guildId_twitchUserId)) ?? null,
      findMany: async ({ where }: { where: Partial<Row> }) =>
        links.filter((row) => fits(row, where)),
      deleteMany: async ({ where }: { where: Partial<Row> }) =>
        void (links = links.filter((row) => !fits(row, where))),
    },
    $queryRaw: async (_sql: unknown, guildId: string, list: { values: unknown[] }) =>
      links
        .filter((row) => row.guildId === guildId && list.values.includes(row.minecraftUuid))
        .map((row) => {
          const viewer = viewers.find((entry) => entry.userId === row.twitchUserId);
          return {
            uuid: row.minecraftUuid,
            id: row.twitchUserId,
            login: viewer?.login ?? row.twitchLogin,
            seconds: viewer?.watchSeconds ?? 0,
          };
        }),
    $transaction: async () => ({ rows: [], busy: false }),
    $disconnect: async () => undefined,
  };
  return db as unknown as PrismaClient;
}

const databases: [string, () => PrismaClient, boolean][] = [
  ['pretend database', pretendDb, true],
  ['Postgres (integration)', () => prisma, process.env.VITEST_SKIP_INTEGRATION !== '1'],
];

beforeEach(() => {
  clock = Date.now();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'info').mockImplementation(() => undefined);
});

describe.each(databases)('watch rewards, %s', (name, open, run) => {
  const real = name.startsWith('Postgres');
  describe.runIf(run)('rules', () => {
    const db = open();
    let store = new MapStore();
    const deps = () => ({ db, store, guildId: GUILD });
    const newCode = async (viewer: typeof ANN) =>
      (await makeLinkCode({ store, guildId: GUILD }, viewer, clock)).code;
    const claim = (uuid: string, code: string, player = 'Moss') =>
      claimLink(deps(), { uuid, name: player, code });
    const links = async () =>
      (await db.minecraftLink.findMany({ where: { guildId: GUILD } }))
        .map((row) => `${row.twitchLogin}=${row.minecraftUuid}`)
        .sort();
    const watch = (claims: unknown[], online: string[] | null = [MOSS, FERN], on = db) =>
      answerWatch(readWatch({ claims }) ?? [], online && online.map((uuid) => ({ uuid })), {
        ...deps(),
        db: on,
      });

    beforeAll(async () => {
      await db.guild.create({ data: { id: GUILD } });
    });
    beforeEach(async () => {
      store = new MapStore();
      await db.minecraftLink.deleteMany({ where: { guildId: GUILD } });
      await db.twitchViewer.deleteMany({ where: { guildId: GUILD } });
    });
    afterAll(async () => {
      await db.guild.deleteMany({ where: { id: GUILD } });
      await db.$disconnect();
    });

    describe('a code', () => {
      it('links once, and is wrong for the next player', async () => {
        const code = await newCode(ANN);
        expect(await claim(MOSS, code)).toBe('linked');
        expect(await claim(FERN, code)).toBe('wrong');
        expect(await links()).toEqual([`ann=${MOSS}`]);
      });

      it('works for 10 minutes', async () => {
        const code = await newCode(ANN);
        clock += 10 * MINUTE - 1;
        expect(await readLinkCode(deps(), ANN.id, clock)).toEqual({ code, leftMs: 1 });
        clock += 1;
        expect(await readLinkCode(deps(), ANN.id, clock)).toBeNull();
        expect(await claim(MOSS, code)).toBe('wrong');
        expect(await links()).toEqual([]);
      });

      it('is replaced by a new one', async () => {
        const old = await newCode(ANN);
        const code = await newCode(ANN);
        expect(await claim(MOSS, old)).toBe('wrong');
        expect(await claim(MOSS, code)).toBe('linked');
      });

      it('works in small letters', async () => {
        const code = await newCode(ANN);
        expect(await claim(MOSS, code.toLowerCase())).toBe('linked');
      });

      it('links one of two players who type it at once', async () => {
        const code = await newCode(ANN);
        const answers = await Promise.all([claim(MOSS, code), claim(FERN, code, 'Fern')]);
        expect(answers.filter((answer) => answer === 'linked')).toHaveLength(1);
        expect(await links()).toHaveLength(1);
      });

      it('is never made over somebody else’s', async () => {
        const draws = ['AAAAAA', 'AAAAAA', 'BBBBBB'];
        const draw = () => draws.shift() as string;
        await makeLinkCode({ store, guildId: GUILD }, ANN, clock, draw);
        const second = await makeLinkCode({ store, guildId: GUILD }, BEN, clock, draw);
        expect(second.code).toBe('BBBBBB');
        expect(await claim(MOSS, 'AAAAAA')).toBe('linked');
        expect(await links()).toEqual([`ann=${MOSS}`]);
      });
    });

    describe('guessing', () => {
      const guess = (n: number) => `AAAAA${'ABCDEFGHJKLM'[n]}`;

      it('ends after 10 wrong codes in an hour, also for the right one', async () => {
        for (let n = 0; n < 10; n++) expect(await claim(MOSS, guess(n))).toBe('wrong');
        const code = await newCode(ANN);
        expect(await claim(MOSS, code)).toBe('wrong');
        expect(await links()).toEqual([]);
        // Only that player, and only for the hour.
        expect(await claim(FERN, code)).toBe('linked');
        clock += 60 * MINUTE;
        expect(await claim(MOSS, await newCode(BEN))).toBe('linked');
      });

      it('counts the same wrong code once', async () => {
        for (let n = 0; n < 15; n++) expect(await claim(MOSS, guess(0))).toBe('wrong');
        for (let n = 1; n < 9; n++) await claim(MOSS, guess(n));
        expect(await claim(MOSS, await newCode(ANN))).toBe('linked');
      });
    });

    describe('a lost answer', () => {
      it('is linked again for the same claim', async () => {
        const code = await newCode(ANN);
        expect(await claim(MOSS, code)).toBe('linked');
        clock += 9 * MINUTE;
        expect(await claim(MOSS, code)).toBe('linked');
        expect(await links()).toHaveLength(1);
      });

      it('is linked when only the note about it was lost', async () => {
        const code = await newCode(ANN);
        const before = new Map(store.values);
        expect(await claim(MOSS, code)).toBe('linked');
        store.values = before;
        expect(await claim(MOSS, code)).toBe('linked');
        expect(await links()).toHaveLength(1);
      });

      it('is linked when the same claim overtakes one the database held up', async () => {
        const code = await newCode(ANN);
        // The second one has looked for the note, and only then the first one finishes.
        let first: Promise<unknown> | undefined;
        const get = store.get.bind(store);
        store.get = async (key: string) => {
          if (key.startsWith('mc:link:code:') && !first) {
            first = claim(MOSS, code);
            expect(await first).toBe('linked');
          }
          return get(key);
        };
        expect(await claim(MOSS, code)).toBe('linked');
        expect(await links()).toEqual([`ann=${MOSS}`]);
        // And it wasn't counted as a wrong code.
        expect(store.sets.get(`mc:link:wrong:${MOSS}`)?.members.size ?? 0).toBe(0);
      });

      it('is wrong once they unlinked, and never links again', async () => {
        const code = await newCode(ANN);
        const before = new Map(store.values);
        await claim(MOSS, code);
        // The worst case: the note was lost, and the code would still fit.
        store.values = before;
        await unlinkViewer(deps(), ANN.id);
        expect(await claim(MOSS, code)).toBe('wrong');
        expect(await links()).toEqual([]);
      });
    });

    describe('one viewer, one player', () => {
      it('is taken when the player has another viewer, and changes nothing', async () => {
        await claim(MOSS, await newCode(ANN));
        const code = await newCode(BEN);
        expect(await claim(MOSS, code)).toBe('taken');
        expect(await claim(MOSS, code)).toBe('taken');
        expect(await links()).toEqual([`ann=${MOSS}`]);
        // Unlinked first, the same code still does it.
        await unlinkViewer(deps(), ANN.id);
        expect(await claim(MOSS, code)).toBe('linked');
        expect(await links()).toEqual([`ben=${MOSS}`]);
      });

      it('is taken when the viewer has another player', async () => {
        await claim(MOSS, await newCode(ANN));
        expect(await claim(FERN, await newCode(ANN), 'Fern')).toBe('taken');
        expect(await links()).toEqual([`ann=${MOSS}`]);
      });

      it('unlinks only the viewer who asks', async () => {
        await claim(MOSS, await newCode(ANN));
        await claim(FERN, await newCode(BEN), 'Fern');
        await unlinkViewer(deps(), ANN.id);
        expect(await links()).toEqual([`ben=${FERN}`]);
      });
    });

    describe('the answer', () => {
      const seen = (viewer: typeof ANN, watchSeconds: number, login = viewer.login) =>
        db.twitchViewer.create({
          data: {
            guildId: GUILD,
            userId: viewer.id,
            login,
            displayName: login,
            watchSeconds,
          },
        });

      it('counts a claim of the same request, with whole minutes and today’s login', async () => {
        await seen(ANN, 754 * 60 + 59, 'ann_renamed');
        const code = await newCode(ANN);
        expect(await watch([{ uuid: MOSS, name: 'Moss', code }])).toEqual({
          claims: [{ uuid: MOSS, code, status: 'linked' }],
          viewers: [{ uuid: MOSS, id: '111', login: 'ann_renamed', minutes: 754 }],
        });
      });

      it('is 0 minutes and the login from linking for a viewer nobody counted yet', async () => {
        await claim(MOSS, await newCode(ANN));
        expect((await watch([])).viewers).toEqual([
          { uuid: MOSS, id: '111', login: 'ann', minutes: 0 },
        ]);
      });

      it('has only who is online, and nobody after an unlink', async () => {
        await claim(MOSS, await newCode(ANN));
        await claim(FERN, await newCode(BEN), 'Fern');
        expect((await watch([], [FERN])).viewers?.map((v) => v.uuid)).toEqual([FERN]);
        await unlinkViewer(deps(), BEN.id);
        expect((await watch([], [FERN])).viewers).toEqual([]);
        expect((await watch([], [])).viewers).toEqual([]);
      });

      it('has no viewers without the player list', async () => {
        const code = await newCode(ANN);
        const answer = await watch([{ uuid: MOSS, name: 'Moss', code }], null);
        expect(answer.claims).toHaveLength(1);
        expect(answer).not.toHaveProperty('viewers');
      });

      it('has no viewers, and no "wrong", when the table can’t be read', async () => {
        const broken = {
          minecraftLink: { create: async () => Promise.reject(new Error('no table')) },
          $queryRaw: async () => Promise.reject(new Error('no table')),
        } as unknown as PrismaClient;
        const code = await newCode(ANN);
        const claims = [{ uuid: MOSS, name: 'Moss', code }];
        expect(await watch(claims, [MOSS], broken)).toEqual({ claims: [] });
        // The code wasn't used up by that.
        expect((await watch(claims)).claims[0]?.status).toBe('linked');
      });

      it('leaves claims out when Redis is down, and still has the viewers', async () => {
        await claim(MOSS, await newCode(ANN));
        store.mode = 'down';
        const answer = await watch([{ uuid: FERN, name: 'Fern', code: 'AAAAAA' }]);
        expect(answer.claims).toEqual([]);
        expect(answer.viewers).toHaveLength(1);
        // An outage never counts against a player.
        expect(store.sets.get(`mc:link:wrong:${FERN}`)).toBeUndefined();
      });

      it('takes 2 seconds at most when nothing answers', async () => {
        store.mode = 'hangs';
        const stuck = {
          $queryRaw: () => new Promise(() => undefined),
        } as unknown as PrismaClient;
        const claims = Array.from({ length: 10 }, (_, n) => ({
          uuid: MOSS,
          name: 'Moss',
          code: `AAAAA${n + 2 > 9 ? 'A' : n + 2}`,
        }));
        const started = performance.now();
        expect(await watch(claims, [MOSS], stuck)).toEqual({ claims: [] });
        expect(performance.now() - started).toBeLessThan(2_300);
      });

      it('never logs a code', async () => {
        store.mode = 'down';
        await watch([{ uuid: MOSS, name: 'Moss', code: 'K7M4XQ' }]);
        const logged = JSON.stringify(vi.mocked(console.error).mock.calls);
        expect(logged).toContain('a code was not checked');
        expect(logged).not.toContain('K7M4XQ');
      });
    });

    describe('the sync', () => {
      const server = {
        state: 'running',
        stateSince: 1_000,
        tps: 20,
        mspt: 1,
        maxPlayers: 20,
        players: [{ uuid: MOSS, name: 'Moss' }],
        memoryGb: 1,
        diskFreeGb: 1,
        lastBackup: null,
      };
      const bootId = randomUUID();
      let seq = 0;
      const call = async (over: object, on = db) => {
        const body = {
          v: 1,
          agent: { version: '1.1.0', bootId, seq: ++seq },
          capabilities: ['kick'],
          server,
          job: null,
          results: [],
          ...over,
        };
        const answer = await handleAgentRequest(
          new Request('https://thesleepyfroggo.com/api/mc-agent/v1/sync', {
            method: 'POST',
            body: JSON.stringify(body),
            headers: { authorization: `Bearer ${KEY}` },
          }),
          {
            db: on,
            store: () => store,
            keyHashes: HASH,
            guildId: GUILD,
            now: () => clock,
            countWrongKey: async () => undefined,
          },
        );
        expect(answer.status).toBe(200);
        return (await answer.json()) as Record<string, unknown>;
      };

      it('has no watch part when the request had none, or a bad one', async () => {
        expect(await call({})).not.toHaveProperty('watch');
        for (const watch of [null, 'yes', [], {}, { claims: 'all' }]) {
          expect(await call({ watch }), JSON.stringify(watch)).not.toHaveProperty('watch');
        }
      });

      it('answers codes and leaves the viewers out when the server part is bad', async () => {
        const code = await newCode(ANN);
        const claims = [{ uuid: MOSS, name: 'Moss', code }];
        const answer = await call({ server: { ...server, state: 'on fire' }, watch: { claims } });
        expect(answer.watch).toEqual({ claims: [{ uuid: MOSS, code, status: 'linked' }] });
      });

      it('has the viewers when only the job or the abilities are bad', async () => {
        await claim(MOSS, await newCode(ANN));
        for (const over of [{ job: { step: 'dancing' } }, { capabilities: 'all' }]) {
          const answer = await call({ ...over, watch: { claims: [] } });
          expect(answer.watch, JSON.stringify(over)).toMatchObject({ viewers: [{ uuid: MOSS }] });
        }
      });

      it('answers a request that comes again', async () => {
        const claims = [{ uuid: MOSS, name: 'Moss', code: await newCode(ANN) }];
        await call({ watch: { claims } });
        seq--;
        const again = await call({ watch: { claims } });
        expect(again.watch).toMatchObject({ claims: [{ status: 'linked' }] });
      });

      it.runIf(real)('still sends a kick when a link is refused or can’t be read', async () => {
        await claim(MOSS, await newCode(ANN));
        const claims = [{ uuid: MOSS, name: 'Moss', code: await newCode(BEN) }];
        const kick = async () => {
          const id = randomUUID();
          await prisma.minecraftCommand.create({
            data: {
              id,
              guildId: GUILD,
              userId: 'frank',
              userName: 'Frank',
              action: 'kick',
              args: { uuid: MOSS, name: 'Moss', reason: '' },
            },
          });
          return id;
        };
        clock = Date.now();
        const id = await kick();
        const refused = await call({ watch: { claims } });
        expect(refused.commands).toMatchObject([{ id, action: 'kick' }]);
        expect(refused.watch).toMatchObject({ claims: [{ status: 'taken' }] });
        await prisma.minecraftCommand.deleteMany({ where: { guildId: GUILD } });

        const second = await kick();
        const broken = new Proxy(prisma, {
          get: (target, key) =>
            key === '$queryRaw' || key === 'minecraftLink'
              ? key === '$queryRaw'
                ? async () => Promise.reject(new Error('no table'))
                : { create: async () => Promise.reject(new Error('no table')) }
              : Reflect.get(target, key),
        });
        const unread = await call({ watch: { claims } }, broken);
        expect(unread.commands).toMatchObject([{ id: second, action: 'kick' }]);
        expect(unread.watch).toEqual({ claims: [] });
      });
    });

    it('starts the card with the link, or a code that still works', async () => {
      expect(await loadLinkCard(deps(), ANN.id, clock)).toEqual({
        player: null,
        code: null,
        unreadable: false,
      });
      const code = await newCode(ANN);
      expect((await loadLinkCard(deps(), ANN.id, clock)).code?.code).toBe(code);
      expect((await loadLinkCard(deps(), BEN.id, clock)).code).toBeNull();
      await claim(MOSS, code);
      expect(await loadLinkCard(deps(), ANN.id, clock)).toEqual({
        player: { uuid: MOSS, name: 'Moss' },
        code: null,
        unreadable: false,
      });
      const broken = {
        minecraftLink: { findUnique: async () => Promise.reject(new Error('no table')) },
      } as unknown as PrismaClient;
      expect(await loadLinkCard({ ...deps(), db: broken }, ANN.id)).toMatchObject({
        player: null,
        unreadable: true,
      });
    });
  });
});

describe('the time left on a code', () => {
  const code = { code: 'K7M4XQ', leftMs: 10 * MINUTE };
  it('is what the server says the first time', () => {
    expect(codeLeftMs(code, undefined, 5_000)).toBe(10 * MINUTE);
  });
  it('goes on from before when an old page comes back', () => {
    const ends = 5_000 + 10 * MINUTE;
    expect(codeLeftMs(code, ends, 5_000 + 4 * MINUTE)).toBe(6 * MINUTE);
    expect(codeLeftMs(code, ends, 5_000 + 11 * MINUTE)).toBeLessThan(0);
  });
  it('is never more than the server says', () => {
    expect(codeLeftMs({ ...code, leftMs: 1_000 }, 1e9, 0)).toBe(1_000);
  });
});

describe('codes', () => {
  it('have 6 characters that can’t be mixed up', () => {
    for (let n = 0; n < 500; n++) expect(drawLinkCode()).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
  });
});

describe('reading the watch part', () => {
  const good = { uuid: MOSS, name: 'Moss', code: 'K7M4XQ' };

  it('keeps the good claims, each once, and what was sent for the answer', () => {
    const read = readWatch({
      claims: [
        good,
        good,
        null,
        { ...good, uuid: 'x' },
        { ...good, name: 'a b' },
        { ...good, code: 7 },
        { ...good, uuid: FERN.toUpperCase(), code: 'k7m4xq' },
      ],
    });
    expect(read?.map((claim) => claim.sent)).toEqual([
      { uuid: MOSS, code: 'K7M4XQ' },
      { uuid: FERN.toUpperCase(), code: 'k7m4xq' },
    ]);
    expect(read?.[1]?.uuid).toBe(FERN);
  });

  it('takes 10 claims at most', () => {
    const many = Array.from({ length: 15 }, (_, n) => ({ ...good, code: `CODE${n}` }));
    expect(readWatch({ claims: many })).toHaveLength(10);
  });
});

describe('where linking is open', () => {
  const HOME = '1569957462147080303';
  const env = { HOMEPAGE_GUILD_ID: HOME, MC_AGENT_KEY_SHA256: HASH };
  const config = (enabled: boolean) =>
    ({ points: { enabled } }) as Parameters<typeof minecraftLinkOpen>[1];

  it('is the home server, with points on and a game server to answer', () => {
    expect(minecraftLinkOpen(HOME, config(true), env)).toBe(true);
    expect(minecraftLinkOpen('100000000000000001', config(true), env)).toBe(false);
    expect(minecraftLinkOpen(HOME, config(false), env)).toBe(false);
    expect(minecraftLinkOpen(HOME, config(true), { HOMEPAGE_GUILD_ID: HOME })).toBe(false);
  });
});
