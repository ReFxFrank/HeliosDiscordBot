import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Approve / Reject on the mods' queue page: its gates in order (arguments,
 * the per-IP limit, the page's gate, the session, the per-mod limit, then
 * the broadcaster or a mod asked of Twitch fresh), then the shared core,
 * with the mod named as the reviewer.
 */

const GUILD = '1569957462147080303';
const ID = '0f6b2a8e-5d7c-4b1e-9a3f-2c8d1e6b7a90';

const fake = vi.hoisted(() => ({
  site: null as unknown,
  viewer: null as unknown,
  actionAllowed: true,
  modAllowed: true,
  access: { kind: 'staff', role: 'moderator' } as Record<string, unknown>,
  result: { ok: true, status: 'queued' } as Record<string, unknown>,
  failReview: false,
}));

vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'cf-connecting-ip': '203.0.113.9' }),
}));
const revalidatePath = vi.hoisted(() => vi.fn());
vi.mock('next/cache', () => ({ revalidatePath }));
const loadSite = vi.hoisted(() => vi.fn(async (_guildId: string, _part?: string) => fake.site));
vi.mock('./viewer-site', () => ({
  loadViewerSite: loadSite,
  viewerSitePath: (channel: string, page?: string) => `/c/${channel}/${page}`,
}));
const readViewer = vi.hoisted(() => vi.fn(async () => fake.viewer));
vi.mock('./viewer-session', () => ({ readViewer }));
const actionAllowed = vi.hoisted(() => vi.fn(async () => fake.actionAllowed));
const modAllowed = vi.hoisted(() => vi.fn(async () => fake.modAllowed));
vi.mock('./viewer-rate-limit', () => ({ viewerActionAllowed: actionAllowed, viewerTtsModAllowed: modAllowed }));
const access = vi.hoisted(() => vi.fn(async () => fake.access));
vi.mock('./viewer-tts-queue', () => ({ loadTtsQueueAccess: access }));
const review = vi.hoisted(() =>
  vi.fn(async () => {
    if (fake.failReview) throw new Error('db down');
    return fake.result;
  }),
);
vi.mock('./tts-review', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  reviewTtsMessage: review,
}));
vi.mock('@refx/database', () => ({ prisma: {} }));
vi.mock('./redis', () => ({ getRedis: () => ({}) }));

const { reviewQueuedTtsAction } = await import('./viewer-tts-queue-actions');

beforeEach(() => {
  fake.site = { guild: { id: GUILD }, channel: 'thesleepyfroggo', config: {} };
  fake.viewer = { sub: '77', login: 'mossymod', name: 'MossyMod' };
  fake.actionAllowed = true;
  fake.modAllowed = true;
  fake.access = { kind: 'staff', role: 'moderator' };
  fake.result = { ok: true, status: 'queued' };
  fake.failReview = false;
  vi.clearAllMocks();
});

describe('reviewQueuedTtsAction', () => {
  it('approves through the shared core as this mod, after a fresh role check', async () => {
    const result = await reviewQueuedTtsAction(GUILD, ID, 'approve');
    expect(result).toEqual({ ok: true, message: 'Approved. It plays in order.' });
    expect(loadSite).toHaveBeenCalledWith(GUILD, 'ttsqueue');
    expect(access).toHaveBeenCalledWith(GUILD, 'thesleepyfroggo', fake.viewer, { fresh: true });
    expect(modAllowed).toHaveBeenCalledWith(GUILD, '77');
    expect(review).toHaveBeenCalledWith({
      guildId: GUILD,
      id: ID,
      decision: 'approve',
      reviewer: { kind: 'mod-page', twitchUserId: '77', login: 'mossymod' },
    });
    expect(revalidatePath).toHaveBeenCalledWith('/c/thesleepyfroggo/ttsqueue');
  });

  it('rejects, and words the refund neutrally (the page words it by source)', async () => {
    fake.result = { ok: true, status: 'rejected' };
    const result = await reviewQueuedTtsAction(GUILD, ID, 'reject');
    expect(result.ok).toBe(true);
    expect(result.message).toBe('Rejected. Anything paid with points is refunded.');
  });

  it('refuses bad arguments before anything is read', async () => {
    expect((await reviewQueuedTtsAction('nope', ID, 'approve')).reason).toBe('unavailable');
    expect((await reviewQueuedTtsAction(GUILD, '../../etc', 'approve')).reason).toBe('gone');
    expect((await reviewQueuedTtsAction(GUILD, ID, 'skip')).reason).toBe('error');
    expect(actionAllowed).not.toHaveBeenCalled();
    expect(review).not.toHaveBeenCalled();
  });

  it('stops at the per-IP limit before the site or the session is read', async () => {
    fake.actionAllowed = false;
    expect((await reviewQueuedTtsAction(GUILD, ID, 'approve')).reason).toBe('rate_limited');
    expect(loadSite).not.toHaveBeenCalled();
    expect(readViewer).not.toHaveBeenCalled();
  });

  it('is unavailable when the page is closed', async () => {
    fake.site = null;
    expect((await reviewQueuedTtsAction(GUILD, ID, 'approve')).reason).toBe('unavailable');
    expect(readViewer).not.toHaveBeenCalled();
  });

  it('needs a signed-in viewer', async () => {
    fake.viewer = null;
    expect((await reviewQueuedTtsAction(GUILD, ID, 'approve')).reason).toBe('signin');
    expect(access).not.toHaveBeenCalled();
  });

  it('stops at the per-mod limit', async () => {
    fake.modAllowed = false;
    expect((await reviewQueuedTtsAction(GUILD, ID, 'approve')).reason).toBe('rate_limited');
    expect(access).not.toHaveBeenCalled();
  });

  it('refuses anyone who isn’t the broadcaster or a mod right now', async () => {
    for (const kind of [{ kind: 'denied' }, { kind: 'no-mod-check', check: 'reconnect' }]) {
      fake.access = kind;
      const result = await reviewQueuedTtsAction(GUILD, ID, 'approve');
      expect(result).toMatchObject({ ok: false, reason: 'forbidden' });
    }
    expect(review).not.toHaveBeenCalled();
  });

  it('refuses when Twitch didn’t answer, and says so', async () => {
    fake.access = { kind: 'unchecked' };
    expect(await reviewQueuedTtsAction(GUILD, ID, 'approve')).toEqual({
      ok: false,
      reason: 'unchecked',
      message: 'Twitch didn’t answer whether you’re a mod. Try again in a moment.',
    });
    expect(review).not.toHaveBeenCalled();
  });

  it('tells the second mod it was already handled', async () => {
    fake.result = { ok: false, reason: 'handled' };
    expect(await reviewQueuedTtsAction(GUILD, ID, 'reject')).toEqual({
      ok: false,
      reason: 'handled',
      message: 'Already handled (another mod, or it expired).',
    });
  });

  it('never shows internals when the database fails', async () => {
    fake.failReview = true;
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const result = await reviewQueuedTtsAction(GUILD, ID, 'approve');
    expect(result).toEqual({ ok: false, reason: 'error', message: 'Something went wrong. Try again in a moment.' });
  });
});
