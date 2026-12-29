import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import * as React from 'react';
import type { ReactElement } from 'react';

/**
 * Who gets what of the console: every answer the website gives about the
 * Minecraft server (the page's first render, the live view, the console read),
 * for an admin, a manager, somebody from another server and nobody at all.
 * The stores are full of console lines, commands and answers, all marked
 * SECRET, so whatever reaches a manager would show.
 */

// The page is compiled for React's classic runtime here.
(globalThis as { React?: typeof React }).React = React;

const HOME = '1569957462147080303';
const NOW = 1_798_000_000_000;
const WATCHING = 'mc:console:watching';

const fake = vi.hoisted(() => ({
  session: null as null | { user: { id: string; name: string }; guilds: { id: string }[] },
  redis: 'up' as 'up' | 'down' | 'hangs',
  database: 'up' as 'up' | 'down',
  /** Every key a Redis call named. */
  touched: [] as string[],
  capabilities: ['announce', 'kick', 'event_start', 'console'],
}));

const rows = [
  { action: 'console', userId: 'admin', status: 'refused', message: 'SECRET answer 1' },
  { action: 'console', userId: 'other-admin', status: 'done', message: 'SECRET answer 2' },
  { action: 'console', userId: 'manager', status: 'done', message: 'SECRET answer 3' },
  { action: 'announce', userId: 'manager', status: 'done', message: 'Said.' },
  { action: 'event_start', userId: 'admin', status: 'done', message: 'Started.' },
].map((row, i) => ({
  ...row,
  id: `00000000-0000-4000-8000-00000000000${i}`,
  guildId: HOME,
  userName: row.userId,
  args: row.action === 'console' ? { command: 'say SECRET command' } : { text: 'Hi' },
  createdAt: new Date(NOW - i * 1000),
}));

vi.mock('@refx/database', () => ({
  prisma: {
    minecraftCommand: {
      updateMany: async () => ({ count: 0 }),
      // The database's own filter: what the query doesn't leave out comes back.
      findMany: async ({
        where,
        take,
        select,
      }: {
        where: { guildId: string; userId?: string; action?: string | { not: string } };
        take: number;
        select?: Record<string, true>;
      }) => {
        if (fake.database === 'down') throw new Error('no database');
        const { guildId, userId, action } = where;
        return rows
          .filter(
            (row) =>
              row.guildId === guildId &&
              (userId === undefined || row.userId === userId) &&
              (action === undefined ||
                (typeof action === 'string' ? row.action === action : row.action !== action.not)),
          )
          .slice(0, take)
          .map((row) =>
            select ? Object.fromEntries(Object.entries(row).filter(([key]) => select[key])) : row,
          );
      },
    },
  },
}));
vi.mock('./redis', () => {
  const reach = async (keys: string[]) => {
    fake.touched.push(...keys);
    if (fake.redis === 'down') throw new Error('Redis is down');
    if (fake.redis === 'hangs') await new Promise(() => undefined);
  };
  return {
    getRedis: () => ({
      mget: async (...keys: string[]) => {
        await reach(keys);
        return [
          JSON.stringify({
            at: NOW - 1_000,
            capabilities: fake.capabilities,
            job: null,
            server: { state: 'running', stateSince: 1, players: [], maxPlayers: 20 },
          }),
          String(NOW - 1_000),
        ];
      },
      set: async (key: string) => reach([key]),
      eval: async (_script: string, count: number, ...args: (string | number)[]) => {
        await reach(args.slice(0, count).map(String));
        const s = '<b>SECRET line</b>';
        return [[JSON.stringify({ n: 12, t: NOW, k: 'chat', s })], 0];
      },
    }),
  };
});
vi.mock('../auth', () => ({ auth: async () => fake.session }));
vi.mock('./auth-guards', () => ({
  getManageableGuilds: (session: typeof fake.session) => session?.guilds ?? [],
  isOwner: (session: typeof fake.session) => session?.user.id === 'owner',
  // As the real one: anybody else is sent away before the page reads anything.
  guardGuildAccess: async (id: string) => {
    if (!fake.session?.guilds.some((guild) => guild.id === id)) throw new Error('NEXT_REDIRECT');
    return { session: fake.session };
  },
}));
vi.mock('./minecraft-stats', () => ({ getMinecraftView: async () => null }));
vi.mock('../components/minecraft-control/control', () => ({ MinecraftControl: () => null }));
vi.mock('../components/ui/page-header', () => ({ PageHeader: () => null }));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
}));

const view = await import('../app/api/servers/[id]/minecraft/route');
const console_ = await import('../app/api/servers/[id]/minecraft/console/route');
const page = await import('../app/servers/[id]/minecraft/page');

const params = (id: string) => ({ params: Promise.resolve({ id }) });
const readView = (id = HOME) => view.GET(new Request(`https://x.test/api/${id}`), params(id));
const readConsole = (after: string | null = '0', id = HOME) =>
  console_.GET(
    new Request(`https://x.test/api${after === null ? '' : `?after=${after}`}`),
    params(id),
  );
/** Everything the first render hands to the browser. */
const renderPage = async (id = HOME) => {
  const element = (await page.default(params(id))) as ReactElement;
  return JSON.stringify(element);
};
const signIn = (id: string, guilds = [HOME]) => {
  fake.session = { user: { id, name: id }, guilds: guilds.map((guild) => ({ id: guild })) };
};

const env = { ...process.env };
beforeEach(() => {
  vi.useFakeTimers({ now: NOW });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  process.env.HOMEPAGE_GUILD_ID = HOME;
  process.env.MC_ADMIN_IDS = 'admin, other-admin';
  Object.assign(fake, { redis: 'up', database: 'up', touched: [], session: null });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  process.env = { ...env };
});

describe('an admin', () => {
  it('gets the lines, their own commands, and is known to be looking', async () => {
    signIn('admin');
    const answer = await readConsole('5');
    expect(answer.status).toBe(200);
    expect(answer.headers.get('cache-control')).toBe('no-store');
    expect(await answer.json()).toEqual({
      lines: [{ n: 12, t: NOW, k: 'chat', s: '<b>SECRET line</b>' }],
      last: 12,
      gap: true,
      commands: [{ id: rows[0]!.id, status: 'refused', message: 'SECRET answer 1' }],
    });
    expect(fake.touched).toContain(WATCHING);
    signIn('owner');
    expect((await readConsole(null)).status).toBe(200);
  });

  it('has no console rows in the history either, and only opening the console counts as looking', async () => {
    signIn('admin');
    const text = (await (await readView()).text()) + (await renderPage());
    expect(text).not.toContain('SECRET');
    expect(text).toContain('Started.');
    expect(text).toContain('"console"');
    expect(fake.touched).not.toContain(WATCHING);
  });

  it('is told what is wrong with the number, or that Redis or the database is down', async () => {
    signIn('admin');
    for (const bad of ['x', '-1', '1.5', '1e3', '', '99999999999999999', '9999999999999999']) {
      expect((await readConsole(bad)).status, bad).toBe(400);
    }
    expect(fake.touched).toEqual([]);
    fake.database = 'down';
    expect(await (await readConsole()).json()).toMatchObject({ last: 12, commands: null });
    fake.database = 'up';
    fake.redis = 'down';
    expect((await readConsole()).status).toBe(503);
    fake.redis = 'hangs';
    const waiting = readConsole();
    await vi.advanceTimersByTimeAsync(1_600);
    expect((await waiting).status).toBe(503);
  });
});

describe('a manager', () => {
  beforeEach(() => signIn('manager'));

  it('gets no line, command or answer anywhere, not even their own from when they were an admin', async () => {
    const refused = await readConsole();
    expect(refused.status).toBe(404);
    const stranger = await (async () => {
      signIn('stranger', ['999999999999999999']);
      return readConsole();
    })();
    signIn('manager');
    // The same words as for a stranger, so it doesn't say that there is one.
    const said = await refused.text();
    expect(said).toBe(await stranger.text());

    const live = await (await readView()).text();
    const first = await renderPage();
    for (const [where, text] of Object.entries({ said, live, first })) {
      expect(text, where).not.toContain('SECRET');
      expect(text, where).not.toContain('"console"');
    }
    // What they do get is still there.
    expect(live).toContain('Started.');
    expect(JSON.parse(live).snapshot.capabilities).toEqual(['announce', 'kick', 'event_start']);
    expect(first).toContain('"admin":false');
  });

  it('never counts as looking, and nothing of the console is even read for them', async () => {
    await readConsole();
    await readView();
    await renderPage();
    expect(fake.touched).toContain('mc:watching');
    expect(fake.touched.filter((key) => key.startsWith('mc:console'))).toEqual([]);
  });

  it('stops being an admin as soon as their id is taken out', async () => {
    signIn('admin');
    expect((await readConsole()).status).toBe(200);
    process.env.MC_ADMIN_IDS = '';
    expect((await readConsole()).status).toBe(404);
  });
});

describe('everybody else', () => {
  it('signed out, from another server, asking about another server, or without a home server', async () => {
    expect((await readConsole()).status).toBe(401);
    expect((await readView()).status).toBe(401);
    // In MC_ADMIN_IDS, but without Manage Server there.
    signIn('admin', ['999999999999999999']);
    expect((await readConsole()).status).toBe(404);
    expect((await readView()).status).toBe(404);
    signIn('admin', [HOME, '999999999999999999']);
    expect((await readConsole('0', '999999999999999999')).status).toBe(404);
    await expect(renderPage('999999999999999999')).rejects.toThrow('NEXT_NOT_FOUND');
    delete process.env.HOMEPAGE_GUILD_ID;
    expect((await readConsole()).status).toBe(404);
    signIn('stranger', []);
    await expect(renderPage()).rejects.toThrow('NEXT_REDIRECT');
    expect(fake.touched).toEqual([]);
  });
});
