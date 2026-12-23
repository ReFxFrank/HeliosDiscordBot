import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Who may link, unlink and remove a link: the two actions on /rewards/me, the
 * card's status address, and the dashboard's Remove, called directly the way a
 * script would. What the rules behind them do is in minecraft-watch.test.ts.
 */

const HOME = '1569957462147080303';
const OTHER = '100000000000000001';
const MOSS = '069a79f4-44e9-4726-a5be-fca90e38aaf5';

const fake = vi.hoisted(() => ({
  viewer: null as null | { sub: string; login: string },
  site: null as unknown,
  ipAllowed: true,
  codeAllowed: true,
  redisUp: true,
  open: true,
  manages: ['1569957462147080303'],
  signedIn: true,
  links: [] as Record<string, string>[],
}));

vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'cf-connecting-ip': '203.0.113.9' }),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('./dashboard-paths', () => ({ homeGuildId: () => HOME }));
vi.mock('./redis', () => ({
  getRedis: () => ({
    ping: async () => {
      if (!fake.redisUp) throw new Error('down');
      return 'PONG';
    },
  }),
}));
vi.mock('./public-rate-limit', () => ({
  clientIp: () => '203.0.113.9',
  countPublicView: async () => fake.ipAllowed,
}));
const codeAllowed = vi.hoisted(() =>
  vi.fn(async (_guild: string, _id: string) => fake.codeAllowed),
);
vi.mock('./viewer-rate-limit', () => ({
  viewerActionAllowed: async () => fake.ipAllowed,
  viewerLinkCodeAllowed: codeAllowed,
}));
vi.mock('./viewer-session', () => {
  class ViewerSignInRequired extends Error {}
  return {
    ViewerSignInRequired,
    readViewer: async () => fake.viewer,
    requireViewer: async () => {
      if (!fake.viewer) throw new ViewerSignInRequired();
      return fake.viewer;
    },
  };
});
vi.mock('./viewer-site', () => ({
  loadViewerSite: async () => fake.site,
  viewerSitePath: () => '/rewards/me',
}));
vi.mock('./minecraft-link-card', () => ({ minecraftLinkOpen: () => fake.open }));
const store = vi.hoisted(() => ({
  readLink: vi.fn(async (_deps: unknown, _id: string): Promise<unknown> => null),
  makeLinkCode: vi.fn(async (_deps: unknown, _viewer: unknown) => ({
    code: 'K7M4XQ',
    leftMs: 600_000,
  })),
  unlinkViewer: vi.fn(async (_deps: unknown, _id: string) => undefined),
  dropLinkCode: vi.fn(async (_deps: unknown, _id: string) => undefined),
}));
vi.mock('./minecraft-link-store', () => store);
vi.mock('./auth-guards', () => ({
  requireSession: async () => {
    if (!fake.signedIn) throw new Error('Unauthorized');
    return { user: { id: '42' } };
  },
  assertCanManage: async (_session: unknown, guildId: string) => {
    if (!fake.manages.includes(guildId)) throw new Error('Forbidden: no Manage Server.');
  },
}));
const audit = vi.hoisted(() => vi.fn(async (_entry: unknown, _db: unknown) => undefined));
vi.mock('./audit', () => ({ writeAuditLog: audit }));
vi.mock('@refx/database', () => {
  const fits = (row: Record<string, string>, where: Record<string, string>) =>
    Object.entries(where).every(([key, value]) => row[key] === value);
  const minecraftLink = {
    findMany: async ({ where }: { where: Record<string, string> }) =>
      fake.links.filter((row) => fits(row, where)),
    deleteMany: async ({ where }: { where: Record<string, string> }) => {
      const before = fake.links.length;
      fake.links = fake.links.filter((row) => !fits(row, where));
      return { count: before - fake.links.length };
    },
  };
  return {
    prisma: { $transaction: (work: (tx: unknown) => unknown) => work({ minecraftLink }) },
  };
});

const { linkMinecraftAction, unlinkMinecraftAction } = await import('./viewer-minecraft-actions');
const { removeMinecraftLink } = await import('./twitch-minecraft-actions');
const { GET } = await import('../app/api/viewer/minecraft-link/route');

beforeEach(() => {
  Object.assign(fake, {
    viewer: { sub: '111', login: 'ann' },
    site: { channel: 'thesleepyfroggo', config: {} },
    ipAllowed: true,
    codeAllowed: true,
    redisUp: true,
    open: true,
    manages: [HOME],
    signedIn: true,
    links: [
      {
        guildId: HOME,
        twitchUserId: '111',
        twitchLogin: 'ann',
        minecraftUuid: MOSS,
        minecraftName: 'Moss',
      },
    ],
  });
  vi.clearAllMocks();
  store.readLink.mockResolvedValue(null);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('getting a code', () => {
  it('makes one for whoever is signed in', async () => {
    expect(await linkMinecraftAction()).toEqual({
      ok: true,
      code: { code: 'K7M4XQ', leftMs: 600_000 },
    });
    expect(codeAllowed).toHaveBeenCalledWith(HOME, '111');
    expect(store.makeLinkCode.mock.calls[0]?.[1]).toEqual({ id: '111', login: 'ann' });
  });

  it('makes none when anything is off', async () => {
    for (const [over, text] of [
      [{ viewer: null }, /signed out/],
      [{ site: null }, /isn’t possible/],
      [{ open: false }, /isn’t possible/],
      [{ ipAllowed: false }, /a lot at once/],
      [{ codeAllowed: false }, /a lot at once/],
      [{ ipAllowed: false, redisUp: false }, /it’s us/],
      [{ codeAllowed: false, redisUp: false }, /it’s us/],
    ] as const) {
      const before = { ...fake };
      Object.assign(fake, over);
      const result = await linkMinecraftAction();
      expect(result.ok, JSON.stringify(over)).toBe(false);
      expect(!result.ok && result.message).toMatch(text);
      Object.assign(fake, before);
    }
    expect(store.makeLinkCode).not.toHaveBeenCalled();
  });

  it('says so when Redis goes away in the middle, without logging the code', async () => {
    store.makeLinkCode.mockRejectedValueOnce(
      Object.assign(new Error('Redis did not answer'), { command: { args: ['K7M4XQ'] } }),
    );
    expect(await linkMinecraftAction()).toMatchObject({ ok: false });
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('K7M4XQ');
  });

  it('gives the link instead when there is one already', async () => {
    store.readLink.mockResolvedValue({ uuid: MOSS, name: 'Moss' });
    expect(await linkMinecraftAction()).toEqual({ ok: true, player: { uuid: MOSS, name: 'Moss' } });
    expect(store.makeLinkCode).not.toHaveBeenCalled();
  });
});

describe('unlinking on the page', () => {
  it('is only ever the session’s own link, whatever is sent along', async () => {
    const sneaky = unlinkMinecraftAction as (...args: unknown[]) => Promise<{ ok: boolean }>;
    expect(await sneaky('222', { twitchUserId: '222' })).toEqual({ ok: true });
    expect(store.unlinkViewer).toHaveBeenCalledTimes(1);
    expect(store.unlinkViewer.mock.calls[0]?.[1]).toBe('111');
  });

  it('needs a session, and works while linking is switched off', async () => {
    fake.site = null;
    expect(await unlinkMinecraftAction()).toEqual({ ok: true });
    fake.viewer = null;
    expect(await unlinkMinecraftAction()).toMatchObject({ ok: false });
    expect(store.unlinkViewer).toHaveBeenCalledTimes(1);
  });
});

describe('the card’s status address', () => {
  const ask = () => GET(new Request('https://thesleepyfroggo.com/api/viewer/minecraft-link'));

  it('says only the viewer’s own link', async () => {
    store.readLink.mockResolvedValue({ uuid: MOSS, name: 'Moss' });
    const answer = await ask();
    expect(await answer.json()).toEqual({ player: { uuid: MOSS, name: 'Moss' } });
    expect(answer.headers.get('cache-control')).toBe('no-store');
    expect(store.readLink.mock.calls[0]?.[1]).toBe('111');
  });

  it('says nothing without a session, over the limit or without a database', async () => {
    fake.viewer = null;
    expect((await ask()).status).toBe(401);
    fake.ipAllowed = false;
    expect((await ask()).status).toBe(429);
    fake.ipAllowed = true;
    fake.viewer = { sub: '111', login: 'ann' };
    store.readLink.mockRejectedValue(new Error('db down'));
    expect((await ask()).status).toBe(503);
  });
});

describe('removing a link in the dashboard', () => {
  it('takes it away and writes down who did it', async () => {
    expect(await removeMinecraftLink(HOME, '111', MOSS)).toEqual({ ok: true });
    expect(fake.links).toEqual([]);
    expect(store.dropLinkCode.mock.calls[0]?.[1]).toBe('111');
    expect(audit).toHaveBeenCalledWith(
      {
        guildId: HOME,
        userId: '42',
        action: 'twitch.minecraft.unlink',
        module: 'TWITCH_CHAT',
        before: { userId: '111', login: 'ann', minecraftName: 'Moss', minecraftUuid: MOSS },
      },
      expect.anything(),
    );
  });

  it('is refused without a session or Manage Server', async () => {
    fake.manages = [];
    await expect(removeMinecraftLink(HOME, '111', MOSS)).rejects.toThrow('Forbidden');
    fake.signedIn = false;
    await expect(removeMinecraftLink(HOME, '111', MOSS)).rejects.toThrow('Unauthorized');
    expect(fake.links).toHaveLength(1);
    expect(audit).not.toHaveBeenCalled();
  });

  it('leaves another server, a changed link and nonsense alone', async () => {
    fake.manages = [HOME, OTHER];
    for (const args of [
      [OTHER, '111', MOSS],
      [HOME, '222', MOSS],
      [HOME, '111', '853c80ef-3c37-49fd-aa49-938b674adae6'],
      [HOME, '111', 'x'],
      [HOME, { not: '111' } as unknown as string, MOSS],
    ] as const) {
      const [guildId, viewer, player] = args;
      expect((await removeMinecraftLink(guildId, viewer, player)).ok, String(args)).toBe(false);
    }
    expect(fake.links).toHaveLength(1);
    expect(audit).not.toHaveBeenCalled();
  });

  it('still removes it while Redis is down', async () => {
    store.dropLinkCode.mockRejectedValueOnce(new Error('down'));
    expect(await removeMinecraftLink(HOME, '111', MOSS)).toEqual({ ok: true });
  });
});
