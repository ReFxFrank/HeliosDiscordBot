import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TwitchBonkEventBody, TwitchBonkOverlayStatus, TwitchDeckAction } from '@refx/shared';

/**
 * One Frog Deck press after the caller checked who is pressing: the second
 * tap for the stream buttons, the channel's press limit, what goes to the
 * Bonk overlay or the bot, and the logs (audit for the streamer's stream
 * presses, the mod log for every mod press). Everything is passed in.
 */

vi.mock('@refx/database', () => ({ prisma: {} }));
vi.mock('./redis', () => ({ getRedis: () => ({}) }));
vi.mock('./audit', () => ({ writeAuditLog: vi.fn() }));
vi.mock('./viewer-rate-limit', () => ({ deckPressAllowed: vi.fn(async () => true) }));

const { runDeckPress, deckActor } = await import('./frog-deck-press');

const GUILD = '1569957462147080303';
const connected: TwitchBonkOverlayStatus = {
  at: Date.now(),
  vts: 'connected',
  model: { id: 'm', name: 'Froggo' },
  calibrated: true,
  calibration: { step: 'done', message: null },
  obs: {
    state: 'connected',
    scene: 'Live',
    scenes: [],
    inputs: [],
    media: [],
    items: [],
    streaming: true,
    results: [],
  },
};

function deps(over: Partial<Record<string, unknown>> = {}) {
  const pushed: TwitchBonkEventBody[] = [];
  const d = {
    push: vi.fn(async (_guildId: string, event: TwitchBonkEventBody) => {
      pushed.push(event);
      return pushed.length;
    }),
    say: vi.fn(async () => ({ ok: true, message: 'Sent to chat.' })),
    readStatus: vi.fn(async () => connected),
    allowed: vi.fn(async () => true),
    audit: vi.fn(async () => undefined),
    modLog: vi.fn(async () => undefined),
    newId: () => 'press-0001',
    ...over,
  };
  return { d, pushed };
}

const MOD = { kind: 'mod' as const, twitchUserId: '77', login: 'mossymod', name: 'MossyMod' };
const DASH = { kind: 'dashboard' as const, userId: '42' };
const press = (
  action: TwitchDeckAction,
  extra: Partial<Parameters<typeof runDeckPress>[0]> = {},
) => ({
  guildId: GUILD,
  action,
  label: 'End Stream',
  buttonId: 'deck-12',
  confirm: false,
  config: { modelActions: { actions: [] } } as never,
  who: MOD,
  ...extra,
});

beforeEach(() => vi.clearAllMocks());

describe('runDeckPress', () => {
  it('never ends the stream without the second tap, from the dashboard or a mod', async () => {
    for (const who of [MOD, DASH]) {
      const { d, pushed } = deps();
      const result = await runDeckPress(
        press({ type: 'stream', mode: 'stop' }, { who }),
        d as never,
      );
      expect(result).toEqual({
        ok: false,
        reason: 'confirm',
        message: 'Tap again to end the stream.',
      });
      expect(pushed).toEqual([]);
      expect(d.allowed).not.toHaveBeenCalled();
    }
  });

  it('lets a mod end the stream with the second tap, and logs it', async () => {
    const { d, pushed } = deps();
    const result = await runDeckPress(
      press({ type: 'stream', mode: 'stop' }, { confirm: true }),
      d as never,
    );
    expect(result).toEqual({ ok: true, message: 'Sent to OBS.', pressId: 'press-0001' });
    expect(pushed).toEqual([
      {
        type: 'deck',
        id: 'press-0001',
        obs: { type: 'stream', mode: 'stop' },
        by: 'MossyMod (mod)',
      },
    ]);
    expect(d.modLog).toHaveBeenCalledWith({
      guildId: GUILD,
      kind: 'deck',
      action: 'stream',
      detail: 'Pressed “End Stream” (End the stream) on the mod deck',
      actor: 'modpage:mossymod',
      data: { button: 'deck-12', via: 'mod-deck', moderatorId: '77' },
    });
    expect(d.audit).not.toHaveBeenCalled();
  });

  it('audits the streamer’s stream presses', async () => {
    const { d } = deps();
    await runDeckPress(
      press({ type: 'stream', mode: 'start' }, { confirm: true, who: DASH, label: 'Go Live' }),
      d as never,
    );
    expect(d.audit).toHaveBeenCalledWith({
      guildId: GUILD,
      userId: '42',
      action: 'twitch.deck.stream_start',
      module: 'TWITCH_CHAT',
      after: { button: 'deck-12', label: 'Go Live' },
    });
    expect(d.modLog).not.toHaveBeenCalled();
    // Other dashboard presses aren't audited.
    const other = deps();
    await runDeckPress(press({ type: 'scene', scene: 'BRB' }, { who: DASH }), other.d as never);
    expect(other.d.audit).not.toHaveBeenCalled();
  });

  it('stops at the channel’s press limit', async () => {
    const { d, pushed } = deps({ allowed: vi.fn(async () => false) });
    const result = await runDeckPress(press({ type: 'scene', scene: 'BRB' }), d as never);
    expect(result).toMatchObject({ ok: false, reason: 'rate_limited' });
    expect(pushed).toEqual([]);
    expect(d.modLog).not.toHaveBeenCalled();
  });

  it('lets the streamer press while the mods have used up their press window', async () => {
    const counts = new Map<string, number>();
    const allowed = vi.fn(async (guildId: string, kind: string) => {
      const key = `${guildId}:${kind}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
      return (counts.get(key) ?? 0) <= 10;
    });
    const { d, pushed } = deps({ allowed });
    for (let i = 0; i < 12; i++)
      await runDeckPress(press({ type: 'scene', scene: 'BRB' }), d as never);
    expect(await runDeckPress(press({ type: 'scene', scene: 'BRB' }), d as never)).toMatchObject({
      ok: false,
      reason: 'rate_limited',
    });
    expect(
      await runDeckPress(
        press({ type: 'stream', mode: 'stop' }, { who: DASH, confirm: true }),
        d as never,
      ),
    ).toMatchObject({ ok: true });
    expect(allowed).toHaveBeenLastCalledWith(GUILD, 'dashboard');
    expect(allowed).toHaveBeenCalledWith(GUILD, 'mod');
    expect(pushed.at(-1)).toMatchObject({ obs: { type: 'stream', mode: 'stop' }, by: 'Dashboard' });
  });

  it('says Sent to Streamlabs when the overlay talks to Streamlabs', async () => {
    const slobs = { ...connected, obs: { ...connected.obs!, app: 'streamlabs' as const } };
    const { d } = deps({ readStatus: vi.fn(async () => slobs) });
    expect((await runDeckPress(press({ type: 'scene', scene: 'BRB' }), d as never)).message).toBe(
      'Sent to Streamlabs.',
    );
  });

  it('tells mods who sets OBS or Streamlabs up, and the streamer where', async () => {
    const off = { ...connected, obs: { ...connected.obs!, state: 'off' as const } };
    const mod = deps({ readStatus: vi.fn(async () => off) });
    expect(
      (await runDeckPress(press({ type: 'scene', scene: 'BRB' }), mod.d as never)).message,
    ).toBe('Sent, but the streamer hasn’t connected OBS or Streamlabs to the deck yet.');
    const dash = deps({ readStatus: vi.fn(async () => off) });
    expect(
      (await runDeckPress(press({ type: 'scene', scene: 'BRB' }, { who: DASH }), dash.d as never))
        .message,
    ).toMatch(/Connect your streaming app on the Frog Deck page/);
  });

  it('warns when the overlay isn’t there, but still sends', async () => {
    const { d, pushed } = deps({ readStatus: vi.fn(async () => null) });
    const result = await runDeckPress(press({ type: 'scene', scene: 'BRB' }), d as never);
    expect(result).toMatchObject({
      ok: true,
      warn: true,
      message: expect.stringMatching(/isn’t open/),
    });
    expect(pushed).toHaveLength(1);
  });

  it('says things through the bot, and passes on its refusal', async () => {
    const ok = deps();
    expect(await runDeckPress(press({ type: 'say', message: 'Hydrate!' }), ok.d as never)).toEqual({
      ok: true,
      message: 'Sent to chat.',
    });
    expect(ok.d.say).toHaveBeenCalledWith(GUILD, 'Hydrate!', 'modpage:mossymod');
    expect(ok.pushed).toEqual([]);

    const blocked = deps({
      say: vi.fn(async () => ({
        ok: false,
        message: 'That message has a blocked term, so the bot won’t say it.',
      })),
    });
    const result = await runDeckPress(press({ type: 'say', message: 'bad' }), blocked.d as never);
    expect(result).toMatchObject({ ok: false, message: expect.stringMatching(/blocked term/) });
    expect(blocked.d.modLog).not.toHaveBeenCalled();
  });

  it('answers a failed send instead of throwing, and a failed log never undoes a press', async () => {
    const down = deps({ push: vi.fn(async () => Promise.reject(new Error('redis down'))) });
    expect(
      await runDeckPress(press({ type: 'scene', scene: 'BRB' }), down.d as never),
    ).toMatchObject({
      ok: false,
      reason: 'error',
    });
    const noLog = deps({ modLog: vi.fn(async () => Promise.reject(new Error('db down'))) });
    expect(
      await runDeckPress(press({ type: 'scene', scene: 'BRB' }), noLog.d as never),
    ).toMatchObject({ ok: true });
  });

  it('names who pressed in the logs', () => {
    expect(deckActor(MOD)).toBe('modpage:mossymod');
    expect(deckActor(DASH)).toBe('dashboard:42');
  });
});
