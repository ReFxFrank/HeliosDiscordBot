import { describe, expect, it, vi } from 'vitest';
import { twitchChatConfigSchema } from '@refx/shared';

/**
 * The mods' hub (/mods, /c/<channel>/mods) and the top bar's Mods button:
 * when they open, which tools a mod gets, what each kind of visitor sees,
 * and that a sign-in comes back to the hub.
 */

vi.mock('@refx/database', () => ({ prisma: {}, TWITCH_BROADCASTER_ID_PREFIX: 'broadcaster:' }));
vi.mock('./twitch-public-channel', () => ({ loadPublicChannel: vi.fn() }));

const {
  MOD_TOOL_TEXT,
  modsHubDashboardHref,
  modsHubOpen,
  modsHubTools,
  modsHubView,
  ttsWaitingLabel,
} = await import('./mods-hub');
const { TTS_QUEUE_POLL_MS, TTS_QUEUE_RECHECK_MS } = await import('./tts-queue');
const { viewerReturnPage, viewerReturnTarget } = await import('./viewer-oauth');
const { viewerLoginHref } = await import('./viewer-rewards');
const { viewerSitePartOpen, viewerSitePath } = await import('./viewer-site');
const { pondModsHref } = await import('../components/twitch/channel-tabs');

const config = (extra: Record<string, unknown> = {}) =>
  twitchChatConfigSchema.parse({ channel: 'thesleepyfroggo', rewards: { viewerSite: true }, ...extra });

describe('modsHubOpen', () => {
  it('opens with a channel and the viewer site switched on, mod tools or not', () => {
    expect(modsHubOpen(config())).toBe(true);
    expect(viewerSitePartOpen(config(), 'mods')).toBe(true);
    expect(modsHubOpen(config({ rewards: { viewerSite: false } }))).toBe(false);
    expect(viewerSitePartOpen(config({ rewards: { viewerSite: false } }), 'mods')).toBe(false);
    expect(modsHubOpen(twitchChatConfigSchema.parse({ rewards: { viewerSite: true } }))).toBe(false);
  });

  it('lets mods sign in for it even before any reward, TTS or mod tool is on', () => {
    expect(viewerSitePartOpen(config(), 'rewards')).toBe(false);
    expect(viewerSitePartOpen(config(), 'any')).toBe(true);
    expect(viewerSitePartOpen(config({ rewards: { viewerSite: false } }), 'any')).toBe(false);
  });
});

describe('modsHubTools', () => {
  it('lists the tools switched on for mods, the deck first', () => {
    const both = config({ tts: { enabled: true, command: { cost: 0 } }, deck: { modsEnabled: true } });
    expect(modsHubTools(both)).toEqual(['deck', 'ttsqueue']);
    expect(modsHubTools(config({ tts: { enabled: true, command: { cost: 0 } } }))).toEqual(['ttsqueue']);
    expect(modsHubTools(config({ deck: { modsEnabled: true } }))).toEqual(['deck']);
    expect(modsHubTools(config())).toEqual([]);
  });

  it('never lists a tool whose own page would 404 (the site switched off)', () => {
    const off = config({ rewards: { viewerSite: false }, tts: { enabled: true, command: { cost: 0 } }, deck: { modsEnabled: true } });
    expect(modsHubTools(off)).toEqual([]);
  });

  it('names each tool plainly', () => {
    expect(MOD_TOOL_TEXT.deck.title).toBe('Frog Deck');
    expect(MOD_TOOL_TEXT.ttsqueue.title).toBe('TTS approval');
    expect(ttsWaitingLabel(0)).toBe('Nothing waiting');
    expect(ttsWaitingLabel(1)).toBe('1 waiting');
    expect(ttsWaitingLabel(12)).toBe('12 waiting');
  });
});

describe('modsHubView', () => {
  const tools = ['deck', 'ttsqueue'] as const;

  it('asks a visitor who isn’t signed in to sign in with Twitch', () => {
    expect(modsHubView({ kind: 'signin' }, tools, 'thesleepyfroggo')).toEqual({ kind: 'signin' });
  });

  it('gives the broadcaster and mods the tools that are on', () => {
    expect(modsHubView({ kind: 'staff', role: 'moderator' }, tools, 'thesleepyfroggo')).toEqual({
      kind: 'tools',
      role: 'moderator',
      tools,
    });
    expect(modsHubView({ kind: 'staff', role: 'broadcaster' }, ['ttsqueue'], 'thesleepyfroggo')).toEqual({
      kind: 'tools',
      role: 'broadcaster',
      tools: ['ttsqueue'],
    });
  });

  it('says so when the streamer hasn’t switched any mod tool on', () => {
    expect(modsHubView({ kind: 'staff', role: 'moderator' }, [], 'thesleepyfroggo')).toEqual({
      kind: 'no-tools',
      role: 'moderator',
    });
  });

  it('tells anyone else why, with no tool links, and keeps checking like the TTS queue', () => {
    const denied = modsHubView({ kind: 'denied' }, tools, 'thesleepyfroggo');
    expect(denied).toMatchObject({ kind: 'not-in', title: 'This area is for the channel’s mods' });
    expect(denied).not.toHaveProperty('tools');
    expect(denied).toMatchObject({ recheckMs: TTS_QUEUE_RECHECK_MS });
    // Twitch not answering is retried quickly; it's never called "not a mod".
    const unchecked = modsHubView({ kind: 'unchecked' }, tools, 'thesleepyfroggo');
    expect(unchecked).toMatchObject({ kind: 'not-in', title: 'Checking with Twitch…', recheckMs: TTS_QUEUE_POLL_MS });
    const reconnect = modsHubView({ kind: 'no-mod-check', check: 'reconnect' }, tools, 'thesleepyfroggo');
    expect(reconnect).toMatchObject({ kind: 'not-in', title: 'Mods can’t be checked yet', recheckMs: TTS_QUEUE_RECHECK_MS });
    expect(reconnect.kind === 'not-in' && reconnect.body).toContain('reconnect');
    const missing = modsHubView({ kind: 'no-mod-check', check: 'missing' }, tools, 'thesleepyfroggo');
    expect(missing.kind === 'not-in' && missing.body).toContain('isn’t connected');
  });
});

describe('the hub’s links', () => {
  it('lives at /c/<channel>/mods, or /mods for the homepage channel', () => {
    expect(viewerSitePath('frog_1', 'mods', 'thesleepyfroggo')).toBe('/c/frog_1/mods');
    expect(viewerSitePath('thesleepyfroggo', 'mods', 'thesleepyfroggo')).toBe('/mods');
  });

  it('sends the streamer to the dashboard’s Twitch page for the server', () => {
    expect(modsHubDashboardHref('1569957462147080303')).toBe('/servers/1569957462147080303/twitch');
  });

  it('brings a sign-in back to the hub', () => {
    expect(viewerLoginHref('1569957462147080303', 'mods')).toBe(
      '/api/viewer/login?guild=1569957462147080303&to=mods',
    );
    expect(viewerReturnPage('mods')).toBe('mods');
    expect(viewerReturnTarget('mods', { rewards: true, tts: true, ttsqueue: true, deck: true, mods: true })).toBe(
      'mods',
    );
    // Hub closed meanwhile: wherever the site is open, as for any other page.
    expect(viewerReturnTarget('mods', { rewards: true, tts: false, mods: false })).toBe('rewards');
    // Only the hub open (no reward, TTS or tool yet): back to the hub, not a 404.
    expect(viewerReturnTarget('rewards', { rewards: false, tts: false, mods: true })).toBe('mods');
    // Unchanged for the other pages.
    expect(viewerReturnTarget('rewards', { rewards: true, tts: true, mods: true })).toBe('rewards');
    expect(viewerReturnTarget('deck', { rewards: true, tts: true, deck: true, mods: true })).toBe('deck');
    expect(viewerReturnTarget('rewards', { rewards: false, tts: false, deck: true, mods: true })).toBe('deck');
  });
});

describe('pondModsHref', () => {
  const home = { HOMEPAGE_CHANNEL: 'thesleepyfroggo' };

  it('shows the top bar’s Mods button on the homepage channel’s pages while the hub opens', () => {
    expect(pondModsHref('thesleepyfroggo', config(), home)).toBe('/mods');
    expect(pondModsHref('TheSleepyFroggo', config(), home)).toBe('/mods');
  });

  it('hides it on other channels, without a homepage, or with the viewer site off', () => {
    expect(pondModsHref('frog_1', config({ channel: 'frog_1' }), home)).toBeNull();
    expect(pondModsHref('thesleepyfroggo', config(), {})).toBeNull();
    expect(pondModsHref('thesleepyfroggo', config({ rewards: { viewerSite: false } }), home)).toBeNull();
  });
});
