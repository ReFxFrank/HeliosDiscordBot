import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BOT_GUILDS_SENTINEL,
  BOT_SHARD_COUNT_KEY,
  botGuildsKey,
  shardIdForGuild,
} from '@refx/shared';

const strings = new Map<string, string>();
const sets = new Map<string, Set<string>>();
let hang = false;
const never = <T>() => new Promise<T>(() => undefined);
const redis = {
  get: vi.fn(async (key: string) => (hang ? never<string | null>() : (strings.get(key) ?? null))),
  exists: vi.fn(async (key: string) => (hang ? never<number>() : sets.has(key) ? 1 : 0)),
  sismember: vi.fn(async (key: string, member: string) =>
    hang ? never<number>() : sets.get(key)?.has(member) ? 1 : 0,
  ),
};
vi.mock('./redis', () => ({ getRedis: () => redis }));

const findUnique = vi.fn();
const upsert = vi.fn();
vi.mock('@refx/database', () => ({ prisma: { guild: { findUnique, upsert } } }));

const { botSetPresence, clearBotPresenceMemo, isBotInGuild, isSnowflake } =
  await import('./bot-presence');
const { BOT_NOT_IN_GUILD, ensureGuildRow } = await import('./guild-row');

const GUILD = '1569957462147080303';
const OTHER = '1005197251225858180';
const fetchMock = vi.fn();

/** What the bot publishes: one set per shard plus the shard count. */
function publish(guildIds: string[], count = 1): void {
  strings.set(BOT_SHARD_COUNT_KEY, String(count));
  for (let shard = 0; shard < count; shard++) {
    const members = guildIds.filter(
      (id) => (count === 1 ? 0 : shardIdForGuild(id, count)) === shard,
    );
    sets.set(botGuildsKey(shard), new Set([BOT_GUILDS_SENTINEL, ...members]));
  }
}

beforeEach(() => {
  strings.clear();
  sets.clear();
  hang = false;
  for (const fn of Object.values(redis)) fn.mockClear();
  clearBotPresenceMemo();
  findUnique.mockReset();
  upsert.mockReset();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('isSnowflake', () => {
  it('accepts Discord ids only', () => {
    expect(isSnowflake(GUILD)).toBe(true);
    expect(isSnowflake('123')).toBe(false);
    expect(isSnowflake(`../${GUILD}`)).toBe(false);
    expect(isSnowflake(Number(GUILD))).toBe(false);
  });
});

describe('isBotInGuild', () => {
  it('says yes when the bot’s guild set lists the server', async () => {
    publish([GUILD]);
    expect(await isBotInGuild(GUILD)).toBe(true);
  });

  it('says no for a server the bot isn’t in, even when a Guild row exists', async () => {
    publish([OTHER]);
    findUnique.mockResolvedValue({ leftAt: null });
    expect(await isBotInGuild(GUILD)).toBe(false);
    expect(findUnique).not.toHaveBeenCalled();
  });

  it('never asks Discord, whatever the answer', async () => {
    publish([OTHER]);
    await isBotInGuild(GUILD);
    clearBotPresenceMemo();
    strings.clear();
    sets.clear();
    findUnique.mockResolvedValue(null);
    await isBotInGuild(GUILD);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('finds the server in the right shard’s set', async () => {
    publish([GUILD, OTHER], 4);
    expect(await isBotInGuild(GUILD)).toBe(true);
    expect(await isBotInGuild(OTHER)).toBe(true);
    clearBotPresenceMemo();
    publish([OTHER], 4);
    expect(await isBotInGuild(GUILD)).toBe(false);
  });

  it('never looks anything up for something that is not an id', async () => {
    expect(await isBotInGuild('../users/@me')).toBe(false);
    expect(redis.get).not.toHaveBeenCalledWith(expect.stringContaining('users'));
    expect(findUnique).not.toHaveBeenCalled();
  });

  it('falls back to the bot’s Guild row when the bot hasn’t published a set', async () => {
    findUnique.mockResolvedValue({ leftAt: null });
    expect(await isBotInGuild(GUILD)).toBe(true);

    clearBotPresenceMemo();
    findUnique.mockResolvedValue({ leftAt: new Date() });
    expect(await isBotInGuild(GUILD)).toBe(false);

    clearBotPresenceMemo();
    findUnique.mockResolvedValue(null);
    expect(await isBotInGuild(GUILD)).toBe(false);
  });

  it('falls back to the Guild row when the shard’s set has expired', async () => {
    strings.set(BOT_SHARD_COUNT_KEY, '1');
    findUnique.mockResolvedValue({ leftAt: null });
    expect(await isBotInGuild(GUILD)).toBe(true);
  });

  it('falls back to the Guild row when Redis doesn’t answer in time', async () => {
    vi.useFakeTimers();
    hang = true;
    findUnique.mockResolvedValue({ leftAt: null });
    const answer = isBotInGuild(GUILD);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(await answer).toBe(true);
  });

  it('opens a freshly invited server within seconds', async () => {
    vi.useFakeTimers();
    publish([]);
    expect(await isBotInGuild(GUILD)).toBe(false);
    publish([GUILD]); // the bot's guildCreate
    await vi.advanceTimersByTimeAsync(6_000);
    expect(await isBotInGuild(GUILD)).toBe(true);
  });

  it('shares one lookup between parallel checks', async () => {
    publish([GUILD]);
    const answers = await Promise.all([isBotInGuild(GUILD), isBotInGuild(GUILD)]);
    expect(answers).toEqual([true, true]);
    expect(redis.get).toHaveBeenCalledTimes(1);
  });
});

describe('botSetPresence', () => {
  it('is unknown, never absent, when the bot hasn’t said', async () => {
    expect(await botSetPresence(GUILD)).toBe('unknown');
  });
});

describe('ensureGuildRow', () => {
  it('does nothing when the row is there', async () => {
    findUnique.mockResolvedValue({ id: GUILD });
    await ensureGuildRow(GUILD);
    expect(upsert).not.toHaveBeenCalled();
  });

  it('creates a missing row only when the bot’s set confirms it is in the server', async () => {
    findUnique.mockResolvedValue(null);
    publish([GUILD]);
    await ensureGuildRow(GUILD);
    expect(upsert).toHaveBeenCalledTimes(1);
  });

  it('refuses instead of creating a row for a server the bot isn’t in', async () => {
    findUnique.mockResolvedValue(null);
    publish([OTHER]);
    await expect(ensureGuildRow(GUILD)).rejects.toThrow(BOT_NOT_IN_GUILD);
    strings.clear();
    sets.clear();
    await expect(ensureGuildRow(GUILD)).rejects.toThrow(BOT_NOT_IN_GUILD);
    expect(upsert).not.toHaveBeenCalled();
  });
});
