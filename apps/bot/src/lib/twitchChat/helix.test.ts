import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// No database: the account is a fixed token, and Twitch is a stubbed fetch.
vi.mock('@refx/database', () => ({
  TWITCH_BOT_ACCOUNT_ID: 'bot',
  freshTwitchAccount: async () => ({ accessToken: 'token', scopes: ['moderation:read'] }),
  refreshTwitchAccount: async () => null,
}));

const { TwitchHelix } = await import('./helix');

const helix = () => new TwitchHelix({} as never, 'broadcaster:b1');
const answer = (status: number, body: unknown) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

beforeEach(() => vi.stubEnv('TWITCH_CLIENT_ID', 'client'));
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('the viewer site’s Twitch checks', () => {
  it('asks AutoMod about one message and reads its answer', async () => {
    const fetch = answer(200, { data: [{ msg_id: 'w1', is_permitted: false }] });
    vi.stubGlobal('fetch', fetch);
    expect(await helix().automodPermitted('b1', 'w1', 'hello pond')).toEqual({ status: 200, permitted: false });
    const [url, init] = fetch.mock.calls[0] as unknown as [URL, RequestInit];
    expect(String(url)).toBe('https://api.twitch.tv/helix/moderation/enforcements/status?broadcaster_id=b1');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toEqual({ data: [{ msg_id: 'w1', msg_text: 'hello pond' }] });

    vi.stubGlobal('fetch', answer(429, { message: 'Too Many Requests' }));
    expect(await helix().automodPermitted('b1', 'w1', 'hi')).toEqual({ status: 429, permitted: null });
    // An answer about another message isn't taken as this one's.
    vi.stubGlobal('fetch', answer(200, { data: [{ msg_id: 'other', is_permitted: true }] }));
    expect((await helix().automodPermitted('b1', 'w1', 'hi')).permitted).toBeNull();
  });

  it('reads the chat modes', async () => {
    vi.stubGlobal(
      'fetch',
      answer(200, {
        data: [{ emote_mode: false, subscriber_mode: true, follower_mode: true, follower_mode_duration: 10 }],
      }),
    );
    expect(await helix().chatModes('b1')).toEqual({
      status: 200,
      settings: { emoteOnly: false, subscribersOnly: true, followersOnly: true, followMinutes: 10 },
    });
    vi.stubGlobal('fetch', answer(200, { data: [] }));
    expect((await helix().chatModes('b1')).settings).toBeNull();
  });

  it('says when a viewer followed, null when they don’t, undefined when Twitch didn’t answer', async () => {
    vi.stubGlobal('fetch', answer(200, { data: [{ user_id: '42', followed_at: '2026-01-02T03:04:05Z' }] }));
    expect(await helix().followState('b1', '42')).toEqual({ status: 200, at: new Date('2026-01-02T03:04:05Z') });
    vi.stubGlobal('fetch', answer(200, { data: [] }));
    expect(await helix().followState('b1', '42')).toEqual({ status: 200, at: null });
    vi.stubGlobal('fetch', answer(503, {}));
    expect(await helix().followState('b1', '42')).toEqual({ status: 503, at: undefined });
  });
});
