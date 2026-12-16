import { afterEach, describe, expect, it, vi } from 'vitest';
import { FIVEM_REDIS_KEYS, parseModuleConfig } from '@refx/shared';
import { FivemService, parsePlayers, pollFivem } from './fivem';

const GUILD_ID = '1005197251225858180';

/** A FivemService over a fake guild with no panel/alert channels, and a controllable poll. */
function fakeService() {
  const store = new Map<string, string>();
  const guild = { id: GUILD_ID };
  const ctx = {
    client: { guilds: { cache: new Map([[GUILD_ID, guild]]) } },
    logger: { warn: vi.fn(), debug: vi.fn(), info: vi.fn(), error: vi.fn() },
    config: {
      isEnabled: vi.fn(async () => true),
      getConfig: vi.fn(async () => ({
        host: 'play.refx.gg',
        port: 30120,
        pollIntervalSeconds: 30,
        offlineAfterFailures: 3,
        alertsChannelId: null,
        panelChannelId: null,
        restartWarnMinutes: [],
      })),
    },
    redis: {
      get: vi.fn(async (key: string) => store.get(key) ?? null),
      set: vi.fn(async (key: string, value: string) => {
        store.set(key, value);
        return 'OK';
      }),
      del: vi.fn(async () => 1),
    },
  };
  const releases: Array<() => void> = [];
  const poll = vi.fn(
    () =>
      new Promise<{ online: true; players: []; maxPlayers: number; hostname: string }>(
        (resolve) => {
          releases.push(() =>
            resolve({ online: true, players: [], maxPlayers: 64, hostname: 'x' }),
          );
        },
      ),
  );
  const service = new FivemService(ctx as never, poll as never);
  const releaseAll = async () => {
    while (releases.length > 0) releases.shift()!();
    await new Promise((resolve) => setTimeout(resolve, 0));
  };
  return { service, poll, releaseAll };
}

describe('FivemService.refresh', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('runs a single poll for a concurrent burst of dashboard refreshes', async () => {
    const { service, poll, releaseAll } = fakeService();
    const burst = Array.from({ length: 50 }, () => service.refresh(GUILD_ID));
    // Let every refresh get past its awaits while the one poll is still running.
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(poll).toHaveBeenCalledTimes(1);
    await releaseAll();
    await Promise.all(burst);
    expect(poll).toHaveBeenCalledTimes(1);
  });

  it('rate-limits forced polls per guild from when the poll started', async () => {
    let now = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    const { service, poll, releaseAll } = fakeService();
    const first = service.refresh(GUILD_ID);
    await new Promise((resolve) => setTimeout(resolve, 0));
    await releaseAll();
    await first;
    expect(poll).toHaveBeenCalledTimes(1);

    now += 5_000; // inside the window: served from the last snapshot
    await service.refresh(GUILD_ID);
    expect(poll).toHaveBeenCalledTimes(1);

    now += 6_000; // past it: polls again
    const later = service.refresh(GUILD_ID);
    await new Promise((resolve) => setTimeout(resolve, 0));
    await releaseAll();
    await later;
    expect(poll).toHaveBeenCalledTimes(2);
  });
});

describe('FivemService.refresh panel posts', () => {
  const PANEL = '400000000000000001';

  function panelService() {
    const store = new Map<string, string>();
    let posted = 0;
    const edits: string[] = [];
    const send = vi.fn(async () => {
      posted += 1;
      return { id: `m${posted}` };
    });
    const channel = {
      id: PANEL,
      isTextBased: () => true,
      isDMBased: () => false,
      send,
      messages: {
        fetch: vi.fn(async (id: string) => ({
          edit: vi.fn(async () => {
            edits.push(id);
          }),
        })),
      },
    };
    const guild = {
      id: GUILD_ID,
      iconURL: () => null,
      channels: { cache: new Map([[PANEL, channel]]) },
    };
    const config = parseModuleConfig('FIVEM', { host: 'play.refx.gg', panelChannelId: PANEL });
    store.set(
      FIVEM_REDIS_KEYS.status(GUILD_ID),
      JSON.stringify({
        online: true,
        players: [],
        maxPlayers: 64,
        hostname: 'x',
        onlineSince: null,
        checkedAt: new Date(0).toISOString(),
      }),
    );
    const ctx = {
      client: { guilds: { cache: new Map([[GUILD_ID, guild]]) } },
      logger: { warn: vi.fn(), debug: vi.fn(), info: vi.fn(), error: vi.fn() },
      config: { isEnabled: vi.fn(async () => true), getConfig: vi.fn(async () => config) },
      redis: {
        get: vi.fn(async (key: string) => store.get(key) ?? null),
        set: vi.fn(async (key: string, value: string) => {
          store.set(key, value);
          return 'OK';
        }),
        del: vi.fn(async (key: string) => (store.delete(key) ? 1 : 0)),
      },
    };
    const poll = vi.fn(async () => ({ online: true, players: [], maxPlayers: 64, hostname: 'x' }));
    const service = new FivemService(ctx as never, poll as never);
    return { service, send, edits, poll, store };
  }

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('posts one panel for a burst of "Post panel" clicks', async () => {
    const { service, send, poll } = panelService();
    await Promise.all(Array.from({ length: 20 }, () => service.refresh(GUILD_ID, true)));
    expect(poll).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('folds rate-limited refreshes into at most two panel edits', async () => {
    let now = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    const { service, send, edits } = panelService();
    await service.refresh(GUILD_ID, true); // polls and posts m1
    expect(send).toHaveBeenCalledTimes(1);
    now += 1_000;
    await Promise.all(Array.from({ length: 20 }, () => service.refresh(GUILD_ID, true)));
    expect(send).toHaveBeenCalledTimes(1); // still the one panel
    expect(edits.length).toBeGreaterThan(0);
    expect(edits.length).toBeLessThanOrEqual(2);
    expect(new Set(edits)).toEqual(new Set(['m1']));
  });

  it('lets a later "Post panel" post a new one once the window has passed', async () => {
    let now = 1_000_000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    const { service, send, store } = panelService();
    await service.refresh(GUILD_ID, true);
    now += 11_000;
    await service.refresh(GUILD_ID, true);
    expect(send).toHaveBeenCalledTimes(2);
    expect([...store.values()]).toContain(`${PANEL}:m2`);
  });
});

describe('parsePlayers', () => {
  it('maps and sorts a normal players.json', () => {
    expect(
      parsePlayers([
        { id: 2, name: 'B', ping: 40, identifiers: ['discord:290391933057236992'] },
        { id: 1, name: 'A', ping: 30, identifiers: [] },
      ]),
    ).toEqual([
      { id: 1, name: 'A', ping: 30, discordId: null },
      { id: 2, name: 'B', ping: 40, discordId: '290391933057236992' },
    ]);
  });

  it('treats a wrong shape as no player list instead of throwing', () => {
    expect(parsePlayers({ players: [] })).toEqual([]);
    expect(parsePlayers(null)).toEqual([]);
    expect(parsePlayers('nope')).toEqual([]);
  });

  it('skips junk entries and junk identifiers', () => {
    expect(
      parsePlayers([
        null,
        5,
        'x',
        { id: 'NaN', name: 7, ping: {}, identifiers: [1, {}, 'discord:x'] },
      ]),
    ).toEqual([{ id: 0, name: 'Unknown', ping: 0, discordId: null }]);
  });

  it('caps the list at FiveM’s slot limit', () => {
    const huge = Array.from({ length: 5000 }, (_, i) => ({ id: i, name: `p${i}` }));
    expect(parsePlayers(huge)).toHaveLength(2048);
  });
});

describe('pollFivem', () => {
  it('asks the guarded fetcher for the two fixed paths with size caps', async () => {
    const fetcher = vi.fn(async (_host: string, _port: number, path: string) =>
      path === '/dynamic.json'
        ? { hostname: '^1ReFx ^7RP', sv_maxclients: '128' }
        : [{ id: 1, name: 'A' }],
    );
    const snapshot = await pollFivem({ host: ' play.refx.gg ', port: 30120 }, fetcher);
    expect(snapshot).toEqual({
      online: true,
      players: [{ id: 1, name: 'A', ping: 0, discordId: null }],
      maxPlayers: 128,
      hostname: 'ReFx RP',
    });
    expect(fetcher).toHaveBeenCalledWith('play.refx.gg', 30120, '/dynamic.json', 256 * 1024);
    expect(fetcher).toHaveBeenCalledWith('play.refx.gg', 30120, '/players.json', 2 * 1024 * 1024);
  });

  it('still reports online when players.json is locked down', async () => {
    const fetcher = vi.fn(async (_h: string, _p: number, path: string) => {
      if (path === '/players.json') throw new Error('HTTP 403');
      return { sv_maxclients: 64 };
    });
    await expect(pollFivem({ host: 'play.refx.gg', port: 30120 }, fetcher)).resolves.toMatchObject({
      online: true,
      players: [],
      maxPlayers: 64,
    });
  });

  it('counts a non-object dynamic.json as a failed poll', async () => {
    const fetcher = vi.fn(async () => [1, 2, 3]);
    await expect(pollFivem({ host: 'play.refx.gg', port: 30120 }, fetcher)).rejects.toThrow();
  });

  it('refuses internal hosts through the default fetcher without any request', async () => {
    await expect(pollFivem({ host: 'tts:5000/voices#', port: 30120 })).rejects.toThrow(
      /Invalid FiveM host/,
    );
    await expect(pollFivem({ host: 'postgres', port: 5432 })).rejects.toThrow(/Invalid FiveM host/);
    await expect(pollFivem({ host: '169.254.169.254', port: 80 })).rejects.toThrow(
      /Invalid FiveM host/,
    );
  });
});
