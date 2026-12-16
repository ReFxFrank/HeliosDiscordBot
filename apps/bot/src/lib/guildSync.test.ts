import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Client } from 'discord.js';

const findMany = vi.fn();
const updateMany = vi.fn();
vi.mock('@refx/database', () => ({ prisma: { guild: { findMany, updateMany } } }));

const {
  BOT_GUILDS_SENTINEL,
  BOT_GUILDS_TTL_SECONDS,
  BOT_SHARD_COUNT_KEY,
  botGuildsKey,
  shardIdForGuild,
} = await import('@refx/shared');
const {
  markDepartedGuilds,
  noteGuildJoined,
  noteGuildLeft,
  publishGuildSet,
  resetGuildSetState,
  writeGuildSet,
} = await import('./guildSync');

/** A fake ioredis MULTI that records the commands and applies them on exec. */
function fakeStore() {
  const sets = new Map<string, Set<string>>();
  const strings = new Map<string, string>();
  const ttls = new Map<string, number>();
  let execs = 0;
  const store = {
    multi() {
      const ops: (() => void)[] = [];
      const tx = {
        del(key: string) {
          ops.push(() => {
            sets.delete(key);
            ttls.delete(key);
          });
          return tx;
        },
        sadd(key: string, ...members: string[]) {
          ops.push(() => {
            const set = sets.get(key) ?? new Set<string>();
            for (const member of members) set.add(member);
            sets.set(key, set);
          });
          return tx;
        },
        expire(key: string, seconds: number) {
          ops.push(() => ttls.set(key, seconds));
          return tx;
        },
        set(key: string, value: string, _mode: string, seconds: number) {
          ops.push(() => {
            strings.set(key, value);
            ttls.set(key, seconds);
          });
          return tx;
        },
        async exec() {
          execs += 1;
          for (const op of ops) op();
          return [];
        },
      };
      return tx;
    },
  };
  return { store: store as never, sets, strings, ttls, execs: () => execs };
}

const G1 = '1005197251225858180';
const G2 = '1569957462147080303';

function fakeClient(guildIds: string[], shard?: { ids: number[]; count: number }): Client {
  return {
    isReady: () => true,
    shard: shard ?? null,
    options: {},
    guilds: { cache: new Map(guildIds.map((id) => [id, { id }])) },
  } as unknown as Client;
}

beforeEach(() => {
  resetGuildSetState();
  findMany.mockReset();
  updateMany.mockReset();
});
afterEach(() => resetGuildSetState());

describe('writeGuildSet', () => {
  it('replaces the shard’s set with the guilds in the cache, plus the sentinel and a TTL', async () => {
    const { store, sets, strings, ttls } = fakeStore();
    sets.set(botGuildsKey(0), new Set(['999999999999999999']));
    await writeGuildSet(store, fakeClient([G1, G2]));
    expect(sets.get(botGuildsKey(0))).toEqual(new Set([BOT_GUILDS_SENTINEL, G1, G2]));
    expect(ttls.get(botGuildsKey(0))).toBe(BOT_GUILDS_TTL_SECONDS);
    expect(strings.get(BOT_SHARD_COUNT_KEY)).toBe('1');
  });

  it('keeps a key for a shard in no guilds, so "no guilds" isn’t read as "unknown"', async () => {
    const { store, sets } = fakeStore();
    await writeGuildSet(store, fakeClient([]));
    expect(sets.get(botGuildsKey(0))).toEqual(new Set([BOT_GUILDS_SENTINEL]));
  });

  it('writes only this process’s shards, each with its own guilds', async () => {
    const { store, sets, strings } = fakeStore();
    const mine = [G1, G2].filter((id) => shardIdForGuild(id, 2) === 1);
    await writeGuildSet(store, fakeClient(mine, { ids: [1], count: 2 }));
    expect(sets.has(botGuildsKey(0))).toBe(false);
    expect(sets.get(botGuildsKey(1))).toEqual(new Set([BOT_GUILDS_SENTINEL, ...mine]));
    expect(strings.get(BOT_SHARD_COUNT_KEY)).toBe('2');
  });

  it('leaves out a guild the bot just left, until it rejoins', async () => {
    const { store, sets } = fakeStore();
    noteGuildLeft(G2);
    await writeGuildSet(store, fakeClient([G1, G2]));
    expect(sets.get(botGuildsKey(0))?.has(G2)).toBe(false);
    noteGuildJoined(G2);
    await writeGuildSet(store, fakeClient([G1, G2]));
    expect(sets.get(botGuildsKey(0))?.has(G2)).toBe(true);
  });

  it('writes nothing before the client is ready', async () => {
    const { store, execs } = fakeStore();
    const client = { ...fakeClient([G1]), isReady: () => false } as unknown as Client;
    await writeGuildSet(store, client);
    expect(execs()).toBe(0);
  });
});

describe('publishGuildSet', () => {
  it('folds calls made while one is running into a single re-run', async () => {
    const { store, execs } = fakeStore();
    const client = fakeClient([G1]);
    await Promise.all([
      publishGuildSet(client, store),
      publishGuildSet(client, store),
      publishGuildSet(client, store),
    ]);
    expect(execs()).toBe(2);
  });
});

describe('markDepartedGuilds', () => {
  it('stamps rows for guilds the bot isn’t in, never ones it is in or junk ids', async () => {
    findMany.mockResolvedValue([{ id: G1 }, { id: G2 }, { id: 'test-guild-web-1' }]);
    updateMany.mockResolvedValue({ count: 1 });
    expect(await markDepartedGuilds(fakeClient([G1]))).toBe(1);
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: { in: [G2] }, leftAt: null },
      data: { leftAt: expect.any(Date) },
    });
  });

  it('only touches rows of the shards this process runs', async () => {
    findMany.mockResolvedValue([{ id: G1 }, { id: G2 }]);
    updateMany.mockResolvedValue({ count: 1 });
    const shard = shardIdForGuild(G1, 2);
    await markDepartedGuilds(fakeClient([], { ids: [shard], count: 2 }));
    const stamped = (updateMany.mock.calls[0]?.[0] as { where: { id: { in: string[] } } }).where.id
      .in;
    expect(stamped).toContain(G1);
    for (const id of stamped) expect(shardIdForGuild(id, 2)).toBe(shard);
  });

  it('never stamps a guild that joins while the query is running', async () => {
    const client = fakeClient([G1]);
    const cache = client.guilds.cache as unknown as Map<string, { id: string }>;
    findMany.mockImplementation(async () => {
      // GUILD_CREATE lands mid-query: cache updated and the row upserted.
      cache.set(G2, { id: G2 });
      return [{ id: G1 }, { id: G2 }];
    });
    expect(await markDepartedGuilds(client)).toBe(0);
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('clears the stamp again for a guild that joins while the stamp is being written', async () => {
    const client = fakeClient([G1]);
    const cache = client.guilds.cache as unknown as Map<string, { id: string }>;
    findMany.mockResolvedValue([{ id: G1 }, { id: G2 }]);
    updateMany.mockImplementationOnce(async () => {
      cache.set(G2, { id: G2 }); // joined just before our write committed
      return { count: 1 };
    });
    updateMany.mockResolvedValueOnce({ count: 1 });
    await markDepartedGuilds(client);
    expect(updateMany).toHaveBeenCalledTimes(2);
    expect(updateMany).toHaveBeenLastCalledWith({
      where: { id: { in: [G2] } },
      data: { leftAt: null },
    });
  });

  it('does nothing when every row is a guild the bot is in', async () => {
    findMany.mockResolvedValue([{ id: G1 }]);
    expect(await markDepartedGuilds(fakeClient([G1]))).toBe(0);
    expect(updateMany).not.toHaveBeenCalled();
  });
});
