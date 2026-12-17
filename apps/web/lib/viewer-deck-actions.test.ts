import { beforeEach, describe, expect, it, vi } from 'vitest';
import { twitchChatConfigSchema } from '@refx/shared';

/**
 * The mods' Frog Deck presses: the gates in order (arguments, the per-IP
 * limit, the page's gate, the session, the per-mod limit, the broadcaster or
 * a mod asked of Twitch fresh, the saved button and its "mods can press"),
 * then the shared press with the mod named. A press only ever names a
 * button: what it does comes from the saved deck.
 */

const GUILD = '1569957462147080303';

const config = twitchChatConfigSchema.parse({
  channel: 'thesleepyfroggo',
  rewards: { viewerSite: true },
  deck: {
    modsEnabled: true,
    buttons: [
      {
        id: 'deck-brb',
        label: 'BRB',
        icon: 'coffee',
        color: 'green',
        action: { type: 'scene', scene: 'BRB' },
      },
      {
        id: 'deck-end',
        label: 'End Stream',
        icon: 'power',
        color: 'pink',
        action: { type: 'stream', mode: 'stop' },
      },
      {
        id: 'deck-live',
        label: 'Go Live',
        icon: 'radio',
        color: 'green',
        action: { type: 'stream', mode: 'start' },
      },
      {
        id: 'deck-secret',
        label: 'Secret',
        icon: 'eye',
        color: 'cream',
        mods: false,
        action: { type: 'scene', scene: 'Secret' },
      },
    ],
  },
});

const fake = vi.hoisted(() => ({
  site: null as unknown,
  viewer: null as unknown,
  actionAllowed: true,
  modAllowed: true,
  statusAllowed: true,
  access: { kind: 'staff', role: 'moderator' } as Record<string, unknown>,
  status: null as unknown,
  pressFails: false,
}));

vi.mock('next/headers', () => ({
  headers: async () => new Headers({ 'cf-connecting-ip': '203.0.113.9' }),
}));
const loadSite = vi.hoisted(() => vi.fn(async (_guildId: string, _part?: string) => fake.site));
vi.mock('./viewer-site', () => ({ loadViewerSite: loadSite }));
const readViewer = vi.hoisted(() => vi.fn(async () => fake.viewer));
vi.mock('./viewer-session', () => ({ readViewer }));
const actionAllowed = vi.hoisted(() => vi.fn(async () => fake.actionAllowed));
const modAllowed = vi.hoisted(() => vi.fn(async () => fake.modAllowed));
const statusAllowed = vi.hoisted(() => vi.fn(async () => fake.statusAllowed));
vi.mock('./viewer-rate-limit', () => ({
  viewerActionAllowed: actionAllowed,
  viewerDeckModAllowed: modAllowed,
  viewerDeckStatusAllowed: statusAllowed,
}));
const access = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => fake.access));
vi.mock('./viewer-tts-queue', () => ({ loadTtsQueueAccess: access }));
const runDeckPress = vi.hoisted(() =>
  vi.fn(async (input: { confirm: boolean; action: { type: string } }) => {
    if (fake.pressFails) throw new Error('redis down');
    if (input.action.type === 'stream' && !input.confirm) {
      return { ok: false, reason: 'confirm', message: 'Tap again to end the stream.' };
    }
    return { ok: true, message: 'Sent to OBS.', pressId: 'press-0001' };
  }),
);
vi.mock('./frog-deck-press', () => ({
  runDeckPress,
  prismaDeckDeps: { readStatus: async () => fake.status },
}));
vi.mock('@refx/database', () => ({ prisma: {} }));
vi.mock('./redis', () => ({ getRedis: () => ({}) }));

const { modDeckPress, modDeckStatus } = await import('./viewer-deck-actions');

beforeEach(() => {
  fake.site = { guild: { id: GUILD }, channel: 'thesleepyfroggo', config };
  fake.viewer = { sub: '77', login: 'mossymod', name: 'MossyMod' };
  fake.actionAllowed = true;
  fake.modAllowed = true;
  fake.statusAllowed = true;
  fake.access = { kind: 'staff', role: 'moderator' };
  fake.status = null;
  fake.pressFails = false;
  vi.clearAllMocks();
});

describe('modDeckPress', () => {
  it('lets a mod press a saved button, after a fresh role check, named in the press', async () => {
    const result = await modDeckPress(GUILD, 'deck-brb', false);
    expect(result).toEqual({ ok: true, message: 'Sent to OBS.', pressId: 'press-0001' });
    expect(loadSite).toHaveBeenCalledWith(GUILD, 'deck');
    expect(access).toHaveBeenCalledWith(GUILD, 'thesleepyfroggo', fake.viewer, { fresh: true });
    expect(modAllowed).toHaveBeenCalledWith(GUILD, '77');
    expect(runDeckPress).toHaveBeenCalledWith(
      {
        guildId: GUILD,
        action: { type: 'scene', scene: 'BRB' },
        label: 'BRB',
        buttonId: 'deck-brb',
        confirm: false,
        config,
        who: { kind: 'mod', twitchUserId: '77', login: 'mossymod', name: 'MossyMod' },
      },
      expect.anything(),
    );
  });

  it('lets the broadcaster press too', async () => {
    fake.access = { kind: 'staff', role: 'broadcaster' };
    expect((await modDeckPress(GUILD, 'deck-brb', false)).ok).toBe(true);
  });

  it('lets mods end the stream, with the second tap', async () => {
    expect(await modDeckPress(GUILD, 'deck-end', false)).toMatchObject({
      ok: false,
      reason: 'confirm',
    });
    expect(await modDeckPress(GUILD, 'deck-end', 'yes')).toMatchObject({
      ok: false,
      reason: 'confirm',
    });
    expect(await modDeckPress(GUILD, 'deck-end', true)).toMatchObject({ ok: true });
    expect(runDeckPress).toHaveBeenLastCalledWith(
      expect.objectContaining({ action: { type: 'stream', mode: 'stop' }, confirm: true }),
      expect.anything(),
    );
  });

  it('refuses buttons the streamer kept for herself (Go Live by default)', async () => {
    expect(await modDeckPress(GUILD, 'deck-live', true)).toEqual({
      ok: false,
      reason: 'forbidden',
      message: 'Only the streamer can press that one.',
    });
    expect(await modDeckPress(GUILD, 'deck-secret', false)).toMatchObject({ reason: 'forbidden' });
    expect(runDeckPress).not.toHaveBeenCalled();
  });

  it('refuses unknown buttons and bad arguments before anything is read', async () => {
    expect(await modDeckPress(GUILD, 'deck-nope', false)).toMatchObject({ reason: 'gone' });
    expect(await modDeckPress(GUILD, 'DROP TABLE', false)).toMatchObject({ reason: 'gone' });
    expect(await modDeckPress(GUILD, { type: 'stream', mode: 'stop' }, true)).toMatchObject({
      reason: 'gone',
    });
    expect(await modDeckPress('not-a-guild', 'deck-brb', false)).toMatchObject({
      reason: 'unavailable',
    });
    expect(runDeckPress).not.toHaveBeenCalled();
  });

  it('refuses viewers who aren’t mods, and says when Twitch didn’t answer', async () => {
    fake.access = { kind: 'denied' };
    expect(await modDeckPress(GUILD, 'deck-brb', false)).toMatchObject({
      ok: false,
      reason: 'forbidden',
    });
    fake.access = { kind: 'no-mod-check', check: 'missing' };
    expect(await modDeckPress(GUILD, 'deck-brb', false)).toMatchObject({
      ok: false,
      reason: 'forbidden',
    });
    fake.access = { kind: 'unchecked' };
    expect(await modDeckPress(GUILD, 'deck-brb', false)).toMatchObject({
      ok: false,
      reason: 'unchecked',
    });
    expect(runDeckPress).not.toHaveBeenCalled();
  });

  it('needs a signed-in viewer', async () => {
    fake.viewer = null;
    expect(await modDeckPress(GUILD, 'deck-brb', false)).toMatchObject({ reason: 'signin' });
    expect(access).not.toHaveBeenCalled();
  });

  it('is closed while the deck isn’t open to mods', async () => {
    fake.site = null;
    expect(await modDeckPress(GUILD, 'deck-brb', false)).toMatchObject({ reason: 'unavailable' });
    expect(readViewer).not.toHaveBeenCalled();
  });

  it('stops at the per-IP and per-mod limits before asking Twitch', async () => {
    fake.actionAllowed = false;
    expect(await modDeckPress(GUILD, 'deck-brb', false)).toMatchObject({ reason: 'rate_limited' });
    expect(loadSite).not.toHaveBeenCalled();
    fake.actionAllowed = true;
    fake.modAllowed = false;
    expect(await modDeckPress(GUILD, 'deck-brb', false)).toMatchObject({ reason: 'rate_limited' });
    expect(access).not.toHaveBeenCalled();
  });

  it('answers instead of throwing when the press fails', async () => {
    fake.pressFails = true;
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await modDeckPress(GUILD, 'deck-brb', false)).toMatchObject({
      ok: false,
      reason: 'error',
    });
    error.mockRestore();
  });
});

describe('modDeckStatus', () => {
  const MOD_PRESS = '0f8e7d6c-5b4a-4392-8170-6f5e4d3c2b1a';
  const STREAMER_PRESS = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';

  it('gives mods the state of their buttons only', async () => {
    fake.status = {
      at: Date.now(),
      vts: 'connected',
      model: null,
      calibrated: false,
      calibration: { step: 'idle', message: null },
      obs: {
        state: 'connected',
        scene: 'Secret',
        scenes: ['BRB', 'Secret'],
        inputs: [],
        media: [],
        items: [],
        streaming: true,
        results: [
          // The streamer's own press of a button kept for herself, from the dashboard.
          { id: STREAMER_PRESS, ok: true, message: 'Switched to “Secret”.' },
          { id: MOD_PRESS, ok: true, message: 'Switched to “BRB”.' },
        ],
      },
    };
    const { live } = await modDeckStatus(GUILD, [MOD_PRESS]);
    expect(live).toMatchObject({ overlay: true, obs: 'connected', streaming: true, scene: null });
    expect(live?.results).toEqual([{ id: MOD_PRESS, ok: true, message: 'Switched to “BRB”.' }]);
    expect(JSON.stringify(live)).not.toContain('Secret');
    expect(access).toHaveBeenCalledWith(GUILD, 'thesleepyfroggo', fake.viewer);

    // Without press ids (or with junk), no answers at all.
    expect((await modDeckStatus(GUILD)).live?.results).toEqual([]);
    expect((await modDeckStatus(GUILD, 'all')).live?.results).toEqual([]);
    expect((await modDeckStatus(GUILD, [{ id: STREAMER_PRESS }, '*'])).live?.results).toEqual([]);
    // At most DECK_OBS_RESULTS_MAX ids are looked at.
    const many = [...Array.from({ length: 8 }, (_, i) => `press-000${i}`), STREAMER_PRESS];
    expect((await modDeckStatus(GUILD, many)).live?.results).toEqual([]);
  });

  it('gives nothing to anyone else', async () => {
    fake.access = { kind: 'denied' };
    expect(await modDeckStatus(GUILD)).toEqual({ live: null });
    fake.access = { kind: 'staff', role: 'moderator' };
    fake.viewer = null;
    expect(await modDeckStatus(GUILD)).toEqual({ live: null });
    fake.site = null;
    expect(await modDeckStatus(GUILD)).toEqual({ live: null });
    fake.statusAllowed = false;
    // Only slowed down: the deck keeps what it shows instead of reloading the page.
    expect(await modDeckStatus(GUILD)).toEqual({ live: null, busy: true });
    expect(await modDeckStatus('nope')).toEqual({ live: null });
  });
});
