import { describe, expect, it, vi } from 'vitest';
import { twitchChatConfigSchema } from '@refx/shared';

vi.mock('./redis', () => ({ getRedis: () => ({}) }));
// viewer-site's database and channel loads aren't used by the pure helpers below.
vi.mock('@refx/database', () => ({ prisma: {}, twitchChannelOwner: async () => null }));
vi.mock('./twitch-public-channel', () => ({ loadPublicChannel: async () => null }));

const { ttsHistoryStatus, ttsHistoryVoice, ttsSendMessage, ttsSendState, ttsVoiceLabel, ttsVoiceOptions, ttsWebProblem } =
  await import('./viewer-tts');
const { viewerSitePartOpen, viewerSitePath, viewerSiteUrl } = await import('./viewer-site');
const { viewerReturnTarget } = await import('./viewer-oauth');
const { VIEWER_TTS_IP_LIMITS, VIEWER_TTS_LIMITS, viewerTtsAllowed } = await import('./viewer-rate-limit');

/** The viewer site's TTS page: what it offers, says and links to. */

const NOW = Date.UTC(2026, 11, 16, 20, 0);
const base = {
  viewer: { balance: 5000, ignored: false, staff: false },
  price: 2000,
  liveOnly: true,
  live: true,
  usage: { active: 0, mine: 0, lastAt: null as Date | null },
  maxQueue: 20,
  userCooldown: 60,
  now: NOW,
};

describe('ttsVoiceOptions', () => {
  it('lists the main voice first, by its short name', () => {
    const options = ttsVoiceOptions({ voice: 'polly-brian', web: { voices: ['polly-amy'] } });
    expect(options.map((o) => [o.id, o.main])).toEqual([
      ['polly-brian', true],
      ['polly-amy', false],
    ]);
    expect(options[0]?.label).not.toContain('—');
  });

  it('names a voice the same in the picker and the history, by the voice it was really read in', () => {
    const [brian] = ttsVoiceOptions({ voice: 'polly-brian', web: { voices: [] } });
    expect(brian?.label).toBe('Brian (UK, male)');
    expect(ttsHistoryVoice({ voice: 'polly-brian', message: null })).toBe(brian?.label);
    // Picked Brian, read by the built-in voice (Polly was down).
    expect(ttsHistoryVoice({ voice: 'polly-brian', message: { voice: 'en_US-joe-medium' } })).toBe(
      ttsVoiceLabel('en_US-joe-medium'),
    );
    expect(ttsVoiceLabel('nope')).toBe('Voice');
  });
});

describe('ttsSendState (sendWebTts’s order)', () => {
  it('offers Send when every check passes', () => {
    expect(ttsSendState(base)).toEqual({ kind: 'send' });
  });

  it('asks to sign in, then explains the first reason it would be refused', () => {
    expect(ttsSendState({ ...base, viewer: null })).toEqual({ kind: 'signin' });
    expect(ttsSendState({ ...base, viewer: { ...base.viewer, ignored: true } })).toEqual({ kind: 'ignored' });
    expect(ttsSendState({ ...base, live: false })).toEqual({ kind: 'offline' });
    expect(ttsSendState({ ...base, live: false, liveOnly: false })).toEqual({ kind: 'send' });
    expect(ttsSendState({ ...base, usage: { active: 1, mine: 1, lastAt: null } })).toEqual({ kind: 'waiting' });
    expect(ttsSendState({ ...base, usage: { active: 20, mine: 0, lastAt: null } })).toEqual({ kind: 'queue_full' });
    expect(ttsSendState({ ...base, usage: { active: 0, mine: 0, lastAt: new Date(NOW - 20_000) } })).toEqual({
      kind: 'cooldown',
      until: NOW + 40_000,
    });
    expect(ttsSendState({ ...base, viewer: { ...base.viewer, balance: 500 } })).toEqual({ kind: 'short', need: 1500 });
  });

  it('lets mods skip the cooldown', () => {
    const staff = { ...base, viewer: { ...base.viewer, staff: true }, usage: { active: 0, mine: 0, lastAt: new Date(NOW) } };
    expect(ttsSendState(staff)).toEqual({ kind: 'send' });
  });
});

describe('ttsSendMessage', () => {
  it('says what was paid and what is left', () => {
    expect(ttsSendMessage({ ok: true, price: 1600, currency: 'Ribbits', balance: 3400 })).toBe(
      'Sent for 1,600 Ribbits. The bot checks it, then it joins the TTS queue and chat hears about it. You have 3,400 Ribbits left. If it isn’t read, you get your Ribbits back.',
    );
    expect(ttsSendMessage({ ok: true, price: 0, currency: 'Ribbits', balance: null })).toBe(
      'Sent for free. The bot checks it, then it joins the TTS queue and chat hears about it.',
    );
  });

  it('never gives away why a page is closed', () => {
    for (const reason of ['off', 'ignored', 'points_off', 'invalid_key', 'unavailable'] as const) {
      expect(ttsSendMessage({ ok: false, reason, currency: 'Ribbits', maxChars: 100 })).toBe(
        'TTS can’t be sent here right now.',
      );
    }
    expect(ttsSendMessage({ ok: false, reason: 'too_long', currency: 'Ribbits', maxChars: 100 })).toContain('100');
    expect(ttsSendMessage({ ok: false, reason: 'error', currency: 'Ribbits', maxChars: 100 })).toContain(
      'Nothing was charged',
    );
  });
});

describe('ttsHistoryStatus', () => {
  const row = (extra: Partial<Parameters<typeof ttsHistoryStatus>[0]>) => ({
    status: 'QUEUED' as const,
    cost: 2000,
    refundReason: null,
    refundDetail: null,
    message: null,
    ...extra,
  });

  it('follows the message through the queue', () => {
    expect(ttsHistoryStatus(row({ status: 'CHECKING' }))).toMatchObject({ label: 'Being checked', final: false });
    expect(ttsHistoryStatus(row({ message: { status: 'pending' } })).label).toBe('Waiting for a mod');
    expect(ttsHistoryStatus(row({ message: { status: 'queued' } })).label).toBe('In the queue');
    expect(ttsHistoryStatus(row({ message: { status: 'playing' } })).label).toBe('Playing now');
    expect(ttsHistoryStatus(row({ message: { status: 'played' } }))).toMatchObject({ label: 'Played', final: true });
    expect(ttsHistoryStatus(row({}))).toMatchObject({ label: 'Sent', final: true });
  });

  it('shows refunds with their reason, and “Not read” when it was free', () => {
    expect(ttsHistoryStatus(row({ status: 'REFUNDED', refundReason: 'banned' }))).toMatchObject({
      label: 'Refunded',
      note: 'can’t send TTS right now',
      final: true,
    });
    expect(ttsHistoryStatus(row({ message: { status: 'skipped' } }))).toMatchObject({
      label: 'Refunded',
      note: 'skipped by a mod',
    });
    expect(ttsHistoryStatus(row({ cost: 0, message: { status: 'expired' } })).label).toBe('Not read');
  });
});

describe('the TTS page’s gates and links', () => {
  const config = (extra: Record<string, unknown>) =>
    twitchChatConfigSchema.parse({ channel: 'thesleepyfroggo', points: { enabled: true }, ...extra });
  const rewardsOnly = config({ rewards: { viewerSite: true, rewards: [{ id: 'hug', title: 'Hug', command: 'hug', cost: 250, allowWeb: true }] } });
  const ttsOnly = config({ rewards: { viewerSite: true }, tts: { enabled: true, web: { enabled: true } } });

  it('opens each part on its own', () => {
    expect(viewerSitePartOpen(ttsOnly, 'tts')).toBe(true);
    expect(viewerSitePartOpen(rewardsOnly, 'tts')).toBe(false);
    expect(viewerSitePartOpen(ttsOnly, 'any')).toBe(true);
    expect(viewerSitePartOpen(rewardsOnly, 'any')).toBe(true);
    expect(viewerSitePartOpen(config({}), 'any')).toBe(false);
  });

  it('returns a viewer to the page they came from when it’s open, else the open one', () => {
    expect(viewerReturnTarget('tts', { rewards: true, tts: true })).toBe('tts');
    expect(viewerReturnTarget('tts', { rewards: true, tts: false })).toBe('rewards');
    expect(viewerReturnTarget('rewards', { rewards: false, tts: true })).toBe('tts');
    expect(viewerReturnTarget('me', { rewards: true, tts: true })).toBe('me');
  });

  it('links to /c/<channel>/tts, or /tts for the homepage channel', () => {
    expect(viewerSitePath('thesleepyfroggo', 'tts', null)).toBe('/c/thesleepyfroggo/tts');
    expect(viewerSitePath('thesleepyfroggo', 'tts', 'thesleepyfroggo')).toBe('/tts');
    expect(viewerSitePath('thesleepyfroggo', 'me', 'thesleepyfroggo')).toBe('/rewards/me');
    expect(viewerSitePath('thesleepyfroggo', 'rewards', 'someoneelse')).toBe('/c/thesleepyfroggo');
    expect(viewerSiteUrl('thesleepyfroggo', null, { DASHBOARD_URL: 'https://thesleepyfroggo.com/x' }, 'tts')).toBe(
      'https://thesleepyfroggo.com/c/thesleepyfroggo/tts',
    );
  });

  it('tells the dashboard what keeps the page closed', () => {
    expect(ttsWebProblem(ttsOnly, { enabled: true })).toBeNull();
    expect(ttsWebProblem(config({ channel: null }), { enabled: true })).toContain('channel');
    expect(ttsWebProblem(config({ rewards: { viewerSite: false } }), { enabled: true })).toContain('viewer site');
    expect(ttsWebProblem(ttsOnly, { enabled: false })).toContain('Text to speech is off');
  });
});

describe('viewerTtsAllowed', () => {
  const counterStore = () => {
    const counts = new Map<string, number>();
    return {
      incr: vi.fn(async (key: string) => {
        counts.set(key, (counts.get(key) ?? 0) + 1);
        return counts.get(key) as number;
      }),
      expire: vi.fn(async () => 1),
    };
  };

  it('allows a few a minute per viewer and per IP, and refuses when Redis is down', async () => {
    expect(VIEWER_TTS_LIMITS[0]).toEqual({ limit: 4, seconds: 60 });
    const store = counterStore();
    const viewer: boolean[] = [];
    for (let i = 0; i < 5; i++) viewer.push(await viewerTtsAllowed('g1', '42', '1.2.3.4', store));
    expect(viewer).toEqual([true, true, true, true, false]);

    const ip = counterStore();
    const many: boolean[] = [];
    for (let i = 0; i <= VIEWER_TTS_IP_LIMITS[0]!.limit; i++) many.push(await viewerTtsAllowed('g1', `v${i}`, '9.9.9.9', ip));
    expect(many.at(-1)).toBe(false);
    expect(many.slice(0, -1).every(Boolean)).toBe(true);

    const broken = { incr: async () => Promise.reject(new Error('down')), expire: async () => 1 };
    expect(await viewerTtsAllowed('g1', '42', '1.2.3.4', broken)).toBe(false);
  });
});
