import { describe, expect, it, vi } from 'vitest';
import { twitchChatConfigSchema } from '@refx/shared';

/**
 * The mods' TTS queue page: who gets in (broadcaster, mod, not a mod, mods
 * can't be checked), what a row says, and how sign-in and the site's gates
 * know about the new page.
 */

vi.mock('@refx/database', () => ({ prisma: {}, TWITCH_BROADCASTER_ID_PREFIX: 'broadcaster:' }));
vi.mock('./twitch-public-channel', () => ({ loadPublicChannel: vi.fn() }));

const {
  TTS_QUEUE_POLL_MS,
  TTS_QUEUE_RECHECK_MS,
  isTtsQueueStaff,
  ttsAccessCheckNote,
  ttsModCheckFor,
  ttsQueueRecheckMs,
  ttsQueueAccess,
  ttsQueueAudioPath,
  ttsQueueExpires,
  ttsQueueItem,
  ttsQueueOpen,
  ttsQueueRechecks,
  ttsQueueSourceLabel,
  ttsReviewMessage,
} = await import('./tts-queue');
const { viewerReturnPage, viewerReturnTarget } = await import('./viewer-oauth');
const { viewerSitePartOpen, viewerSitePath, viewerSiteUrl } = await import('./viewer-site');

const NONE = { broadcaster: false, moderator: false, vip: false };
const NOW = Date.UTC(2026, 11, 16, 20, 0);

describe('ttsModCheckFor', () => {
  it('needs a broadcaster token that may list mods', () => {
    expect(ttsModCheckFor(null)).toBe('missing');
    expect(ttsModCheckFor(['channel:read:vips'])).toBe('reconnect');
    expect(ttsModCheckFor(['moderation:read'])).toBe('ok');
    expect(ttsModCheckFor(['channel:manage:moderators'])).toBe('ok');
  });
});

describe('ttsQueueAccess', () => {
  it('asks a visitor who isn’t signed in to sign in', () => {
    expect(ttsQueueAccess({ signedIn: false, roles: { ...NONE, broadcaster: true }, modCheck: 'ok' })).toEqual({
      kind: 'signin',
    });
  });

  it('lets the broadcaster in, even when mods can’t be checked', () => {
    for (const modCheck of ['ok', 'reconnect', 'missing'] as const) {
      expect(ttsQueueAccess({ signedIn: true, roles: { ...NONE, broadcaster: true }, modCheck })).toEqual({
        kind: 'staff',
        role: 'broadcaster',
      });
    }
  });

  it('lets a current mod in', () => {
    const access = ttsQueueAccess({ signedIn: true, roles: { ...NONE, moderator: true }, modCheck: 'ok' });
    expect(access).toEqual({ kind: 'staff', role: 'moderator' });
    expect(isTtsQueueStaff(access)).toBe(true);
  });

  it('keeps everyone else out, VIPs included', () => {
    for (const roles of [NONE, { ...NONE, vip: true }]) {
      const access = ttsQueueAccess({ signedIn: true, roles, modCheck: 'ok' });
      expect(access).toEqual({ kind: 'denied' });
      expect(isTtsQueueStaff(access)).toBe(false);
    }
  });

  it('says so when mods can’t be checked, and lets only the broadcaster in', () => {
    expect(ttsQueueAccess({ signedIn: true, roles: NONE, modCheck: 'reconnect' })).toEqual({
      kind: 'no-mod-check',
      check: 'reconnect',
    });
    expect(ttsQueueAccess({ signedIn: true, roles: NONE, modCheck: 'missing' })).toEqual({
      kind: 'no-mod-check',
      check: 'missing',
    });
    // A mod answer without the scope can't come from Twitch: never trusted.
    expect(ttsQueueAccess({ signedIn: true, roles: { ...NONE, moderator: true }, modCheck: 'reconnect' }).kind).toBe(
      'no-mod-check',
    );
  });

  it('keeps someone out when Twitch didn’t answer, but says so and keeps checking', () => {
    const access = ttsQueueAccess({ signedIn: true, roles: null, modCheck: 'ok' });
    expect(access).toEqual({ kind: 'unchecked' });
    expect(isTtsQueueStaff(access)).toBe(false);
    expect(ttsQueueRechecks(access)).toBe(true);
    expect(ttsQueueAccess({ signedIn: true, roles: null, modCheck: 'missing' })).toEqual({
      kind: 'no-mod-check',
      check: 'missing',
    });
    // Rechecked: everyone signed in who isn't let in, never a signed-out visitor.
    expect(ttsQueueRechecks({ kind: 'denied' })).toBe(true);
    expect(ttsQueueRechecks({ kind: 'no-mod-check', check: 'reconnect' })).toBe(true);
    expect(ttsQueueRechecks({ kind: 'signin' })).toBe(false);
    expect(ttsQueueRechecks({ kind: 'staff', role: 'moderator' })).toBe(false);
  });

  it('rechecks fast while Twitch isn’t answering, slower otherwise, never for staff or signed out', () => {
    expect(ttsQueueRecheckMs({ kind: 'unchecked' })).toBe(TTS_QUEUE_POLL_MS);
    expect(ttsQueueRecheckMs({ kind: 'denied' })).toBe(TTS_QUEUE_RECHECK_MS);
    expect(ttsQueueRecheckMs({ kind: 'no-mod-check', check: 'missing' })).toBe(TTS_QUEUE_RECHECK_MS);
    expect(ttsQueueRecheckMs({ kind: 'signin' })).toBeNull();
    expect(ttsQueueRecheckMs({ kind: 'staff', role: 'broadcaster' })).toBeNull();
  });

  it('words the Twitch-side notes once, for the queue page and the mods’ hub', () => {
    expect(ttsAccessCheckNote({ kind: 'unchecked' }, 'this page').title).toBe('Checking with Twitch…');
    const reconnect = ttsAccessCheckNote({ kind: 'no-mod-check', check: 'reconnect' }, 'the mod tools');
    expect(reconnect.title).toBe('Mods can’t be checked yet');
    expect(reconnect.body).toContain('reconnect');
    expect(reconnect.body).toContain('only the streamer can use the mod tools.');
    expect(ttsAccessCheckNote({ kind: 'no-mod-check', check: 'missing' }, 'this page').body).toContain(
      'isn’t connected',
    );
  });
});

describe('a queue row', () => {
  const row = {
    id: '0f6b2a8e-5d7c-4b1e-9a3f-2c8d1e6b7a90',
    status: 'pending',
    source: 'web',
    userName: 'FrogFan',
    userLogin: 'frogfan',
    text: '<b>hi</b>  there',
    voice: 'polly-brian',
    durationMs: 4200,
    createdAt: new Date(NOW - 150_000),
  };

  it('shows the text as is, where it came from, the voice, its age and when it expires', () => {
    const item = ttsQueueItem(row, 10, NOW);
    expect(item).toMatchObject({
      text: '<b>hi</b>  there',
      sourceLabel: 'Website',
      userName: 'FrogFan',
      ago: '2m 30s ago',
      expires: 'expires in 7m 30s',
    });
    expect(item.voiceLabel).toMatch(/^Brian/);
  });

  it('keeps counting down once approved (the bot still expires it), not once playing', () => {
    expect(ttsQueueItem({ ...row, status: 'queued' }, 10, NOW).expires).toBe('expires in 7m 30s');
    expect(ttsQueueItem({ ...row, status: 'playing' }, 10, NOW).expires).toBeNull();
    expect(ttsQueueItem(row, 10, NOW).expiresSoon).toBe(false);
    expect(ttsQueueItem(row, 3, NOW).expiresSoon).toBe(true);
    expect(ttsQueueItem({ ...row, status: 'playing' }, 3, NOW).expiresSoon).toBe(false);
  });

  it('knows what a reject hands back, by how it was paid', () => {
    expect(ttsQueueItem({ ...row, cost: 2000 }, 10, NOW).refund).toBe('points');
    expect(ttsQueueItem({ ...row, source: 'reward', redemptionId: 'r1', rewardId: 'w1' }, 10, NOW).refund).toBe(
      'channel-points',
    );
    expect(ttsQueueItem({ ...row, source: 'bits' }, 10, NOW).refund).toBe('bits');
    expect(ttsQueueItem({ ...row, source: 'resub' }, 10, NOW).refund).toBe('none');
    expect(ttsQueueItem({ ...row, source: 'command', cost: 0 }, 10, NOW).refund).toBe('none');
  });

  it('names every source', () => {
    expect(ttsQueueSourceLabel('command')).toBe('Chat !tts');
    expect(ttsQueueSourceLabel('reward')).toBe('Channel points');
    expect(ttsQueueSourceLabel('bits')).toBe('Bits');
    expect(ttsQueueSourceLabel('resub')).toBe('Resub message');
    expect(ttsQueueSourceLabel('something')).toBe('Other');
  });

  it('counts down to the bot’s expiry', () => {
    expect(ttsQueueExpires(NOW - 30_000, 1, NOW)).toBe('expires in 30s');
    expect(ttsQueueExpires(NOW - 600_000, 10, NOW)).toBe('expiring now');
    expect(ttsQueueExpires(NOW, 60, NOW)).toBe('expires in 60m');
  });

  it('plays from the mods-only audio route', () => {
    expect(ttsQueueAudioPath('1569957462147080303', 'abc')).toBe('/api/viewer/tts-queue/1569957462147080303/audio/abc');
  });

  it('answers a click in plain words', () => {
    expect(ttsReviewMessage({ ok: true, decision: 'approve' })).toBe('Approved. It plays in order.');
    expect(ttsReviewMessage({ ok: true, decision: 'approve', expiresSoon: true })).toMatch(/^Approved, but it expires/);
    // Never promises a refund that doesn't happen.
    expect(ttsReviewMessage({ ok: true, decision: 'reject' })).toBe('Rejected. Anything paid with points is refunded.');
    expect(ttsReviewMessage({ ok: true, decision: 'reject', refund: 'points' })).toBe(
      'Rejected. The viewer gets their points back.',
    );
    expect(ttsReviewMessage({ ok: true, decision: 'reject', refund: 'bits' })).toBe('Rejected. Bits can’t be refunded.');
    expect(ttsReviewMessage({ ok: true, decision: 'reject', refund: 'none' })).toMatch(/nothing to refund/);
    expect(ttsReviewMessage({ ok: false, reason: 'unchecked' })).toMatch(/^Twitch didn’t answer/);
    expect(ttsReviewMessage({ ok: false, reason: 'handled' })).toBe('Already handled (another mod, or it expired).');
    expect(ttsReviewMessage({ ok: false, reason: 'forbidden' })).toBe('Only the channel’s mods can do that.');
  });
});

describe('the queue page’s gate, links and sign-in', () => {
  const config = (extra: Record<string, unknown>) =>
    twitchChatConfigSchema.parse({ channel: 'thesleepyfroggo', ...extra });

  it('is open with TTS on, a channel and the viewer site switched on, website TTS or not', () => {
    const site = { viewerSite: true };
    expect(viewerSitePartOpen(config({ rewards: site, tts: { enabled: true, command: { cost: 0 } } }), 'ttsqueue')).toBe(true);
    expect(viewerSitePartOpen(config({ rewards: site, tts: { enabled: false, command: { cost: 0 } } }), 'ttsqueue')).toBe(false);
    expect(viewerSitePartOpen(config({ rewards: { viewerSite: false }, tts: { enabled: true, command: { cost: 0 } } }), 'ttsqueue')).toBe(
      false,
    );
    expect(
      viewerSitePartOpen(twitchChatConfigSchema.parse({ rewards: site, tts: { enabled: true, command: { cost: 0 } } }), 'ttsqueue'),
    ).toBe(false);
    // Mods can sign in for it with no web reward and no website TTS (Points off too).
    expect(viewerSitePartOpen(config({ rewards: site, tts: { enabled: true, command: { cost: 0 } } }), 'any')).toBe(true);
    expect(viewerSitePartOpen(config({ rewards: site, tts: { enabled: true, command: { cost: 0 } } }), 'tts')).toBe(false);
  });

  it('gives the dashboard the same gate, so it only hands out a link that opens', () => {
    const open = { channel: 'thesleepyfroggo', rewards: { viewerSite: true }, tts: { enabled: true } };
    expect(ttsQueueOpen(open)).toBe(true);
    expect(ttsQueueOpen({ ...open, rewards: { viewerSite: false } })).toBe(false);
    expect(ttsQueueOpen({ ...open, tts: { enabled: false } })).toBe(false);
    expect(ttsQueueOpen({ ...open, channel: null })).toBe(false);
  });

  it('brings a mod back to the queue after signing in', () => {
    expect(viewerReturnPage('ttsqueue')).toBe('ttsqueue');
    expect(viewerReturnTarget('ttsqueue', { rewards: true, tts: true, ttsqueue: true })).toBe('ttsqueue');
    expect(viewerReturnTarget('ttsqueue', { rewards: true, tts: true, ttsqueue: false })).toBe('tts');
    expect(viewerReturnTarget('rewards', { rewards: false, tts: false, ttsqueue: true })).toBe('ttsqueue');
    // Unchanged for the other pages.
    expect(viewerReturnTarget('rewards', { rewards: true, tts: true, ttsqueue: true })).toBe('rewards');
    expect(viewerReturnTarget('tts', { rewards: true, tts: false })).toBe('rewards');
  });

  it('opens the mods’ Frog Deck with a channel, the viewer site and mods allowed on the deck', () => {
    const site = { viewerSite: true };
    expect(viewerSitePartOpen(config({ rewards: site, deck: { modsEnabled: true } }), 'deck')).toBe(true);
    expect(viewerSitePartOpen(config({ rewards: site, deck: { modsEnabled: false } }), 'deck')).toBe(false);
    expect(viewerSitePartOpen(config({ rewards: { viewerSite: false }, deck: { modsEnabled: true } }), 'deck')).toBe(false);
    expect(
      viewerSitePartOpen(twitchChatConfigSchema.parse({ rewards: site, deck: { modsEnabled: true } }), 'deck'),
    ).toBe(false);
    expect(viewerSitePartOpen(config({ rewards: site, deck: { modsEnabled: true } }), 'any')).toBe(true);
  });

  it('brings a mod back to the Frog Deck after signing in, when it is open', () => {
    expect(viewerReturnPage('deck')).toBe('deck');
    expect(viewerReturnTarget('deck', { rewards: true, tts: true, deck: true })).toBe('deck');
    expect(viewerReturnTarget('deck', { rewards: true, tts: true, deck: false })).toBe('rewards');
    expect(viewerReturnTarget('deck', { rewards: false, tts: true })).toBe('tts');
    expect(viewerReturnTarget('rewards', { rewards: false, tts: false, deck: true })).toBe('deck');
    expect(viewerReturnTarget('rewards', { rewards: true, tts: true, deck: true })).toBe('rewards');
  });

  it('links to /c/<channel>/deck, or /deck for the homepage channel', () => {
    expect(viewerSitePath('frog_1', 'deck', 'thesleepyfroggo')).toBe('/c/frog_1/deck');
    expect(viewerSitePath('thesleepyfroggo', 'deck', 'thesleepyfroggo')).toBe('/deck');
    expect(viewerSiteUrl('frog_1', null, { DASHBOARD_URL: 'https://thesleepyfroggo.com' }, 'deck')).toBe(
      'https://thesleepyfroggo.com/c/frog_1/deck',
    );
  });

  it('links to /c/<channel>/tts/queue, or /tts/queue for the homepage channel', () => {
    expect(viewerSitePath('frog_1', 'ttsqueue', 'thesleepyfroggo')).toBe('/c/frog_1/tts/queue');
    expect(viewerSitePath('thesleepyfroggo', 'ttsqueue', 'thesleepyfroggo')).toBe('/tts/queue');
    expect(
      viewerSiteUrl('frog_1', null, { DASHBOARD_URL: 'https://thesleepyfroggo.com' }, 'ttsqueue'),
    ).toBe('https://thesleepyfroggo.com/c/frog_1/tts/queue');
  });
});
