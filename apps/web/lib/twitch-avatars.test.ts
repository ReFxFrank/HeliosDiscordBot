import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AVATAR_TTL_MS,
  BAD_CREDENTIALS_COOLDOWN_MS,
  FAILURE_COOLDOWN_MS,
  MISSING_TTL_MS,
  getTwitchAvatars,
  resetTwitchAvatarCache,
  twitchAvatarAtSize,
} from './twitch-avatars';

const CDN = (id: string) =>
  `https://static-cdn.jtvnw.net/jtv_user_pictures/${id}-profile_image-300x300.png`;

interface Call {
  url: string;
  init?: RequestInit;
}

/** Fake Twitch: a token endpoint plus Get Users answering from `users`. */
function fakeTwitch(
  users: Record<string, string | undefined>,
  opts: {
    usersStatus?: number[];
    tokenStatus?: number[];
    headers?: Record<string, string>;
    /** Hold every Get Users answer until this promise resolves. */
    gate?: Promise<void>;
  } = {},
) {
  const calls: Call[] = [];
  const statuses = [...(opts.usersStatus ?? [])];
  const tokenStatuses = [...(opts.tokenStatus ?? [])];
  const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    if (url.startsWith('https://id.twitch.tv/oauth2/token')) {
      const status = tokenStatuses.shift() ?? 200;
      if (status !== 200) return new Response('{}', { status });
      return new Response(JSON.stringify({ access_token: 'app-token', expires_in: 3600 }), {
        status: 200,
      });
    }
    if (opts.gate) await opts.gate;
    const status = statuses.shift() ?? 200;
    if (status !== 200) return new Response('{}', { status, headers: opts.headers });
    const ids = new URL(url).searchParams.getAll('id');
    const data = ids
      .filter((id) => id in users)
      .map((id) => ({ id, login: `user${id}`, profile_image_url: users[id] }));
    return new Response(JSON.stringify({ data }), { status: 200 });
  });
  vi.stubGlobal('fetch', fetchMock);
  const helixCalls = () => calls.filter((c) => c.url.startsWith('https://api.twitch.tv/helix'));
  const tokenCalls = () => calls.filter((c) => c.url.startsWith('https://id.twitch.tv'));
  return { calls, helixCalls, tokenCalls };
}

/** Everything a request carries that could leak: URL, headers and body. */
function wire(call: Call): string {
  const headers = new Headers(call.init?.headers);
  return [call.url, ...[...headers.entries()].flat(), String(call.init?.body ?? '')].join('\n');
}

beforeEach(() => {
  resetTwitchAvatarCache();
  vi.stubEnv('TWITCH_CLIENT_ID', 'client-id');
  vi.stubEnv('TWITCH_CLIENT_SECRET', 'client-secret');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('getTwitchAvatars', () => {
  it('returns avatars and sends the secret only in the token POST body', async () => {
    const { calls, tokenCalls } = fakeTwitch({ '1': CDN('a'), '2': CDN('b') });
    const map = await getTwitchAvatars(['1', '2']);
    expect(map.get('1')).toBe(CDN('a'));
    expect(map.get('2')).toBe(CDN('b'));

    const [token] = tokenCalls();
    expect(token?.init?.method).toBe('POST');
    expect(token?.url).not.toContain('client-secret');
    const body = new URLSearchParams(String(token?.init?.body));
    expect(body.get('client_secret')).toBe('client-secret');
    expect(body.get('grant_type')).toBe('client_credentials');
    for (const call of calls.filter((c) => c !== token)) {
      expect(wire(call)).not.toContain('client-secret');
    }
  });

  it('reuses the app token until a minute before it expires', async () => {
    const { tokenCalls } = fakeTwitch({ '1': CDN('a'), '2': CDN('b'), '3': CDN('c') });
    const t0 = 1_000_000;
    await getTwitchAvatars(['1'], t0);
    await getTwitchAvatars(['2'], t0 + 3600_000 - 61_000);
    expect(tokenCalls()).toHaveLength(1);
    await getTwitchAvatars(['3'], t0 + 3600_000 - 59_000);
    expect(tokenCalls()).toHaveLength(2);
  });

  it('shares one token request between concurrent first lookups', async () => {
    const { tokenCalls, helixCalls } = fakeTwitch({ '1': CDN('a'), '2': CDN('b') });
    await Promise.all([getTwitchAvatars(['1']), getTwitchAvatars(['2'])]);
    expect(tokenCalls()).toHaveLength(1);
    expect(helixCalls()).toHaveLength(2);
  });

  it('serves repeat lookups from cache until the TTL passes', async () => {
    const { helixCalls } = fakeTwitch({ '1': CDN('a') });
    const t0 = 1_000_000;
    await getTwitchAvatars(['1'], t0);
    await getTwitchAvatars(['1'], t0 + AVATAR_TTL_MS - 1);
    expect(helixCalls()).toHaveLength(1);
    await getTwitchAvatars(['1'], t0 + AVATAR_TTL_MS + 1);
    expect(helixCalls()).toHaveLength(2);
  });

  it('batches more than 100 ids into requests of at most 100', async () => {
    const users = Object.fromEntries(
      Array.from({ length: 250 }, (_, i) => [String(i + 1), CDN(`u${i}`)]),
    );
    const { helixCalls } = fakeTwitch(users);
    const map = await getTwitchAvatars(Object.keys(users));
    expect(map.size).toBe(250);
    const sizes = helixCalls().map((c) => new URL(c.url).searchParams.getAll('id').length);
    expect(sizes.sort((a, b) => b - a)).toEqual([100, 100, 50]);
  });

  it('remembers users Twitch did not return for the shorter TTL', async () => {
    const { helixCalls } = fakeTwitch({ '1': CDN('a') });
    const t0 = 1_000_000;
    const map = await getTwitchAvatars(['1', '999'], t0);
    expect(map.has('999')).toBe(false);
    await getTwitchAvatars(['999'], t0 + MISSING_TTL_MS - 1);
    expect(helixCalls()).toHaveLength(1);
    await getTwitchAvatars(['999'], t0 + MISSING_TTL_MS + 1);
    expect(helixCalls()).toHaveLength(2);
  });

  it('drops avatar URLs that are not on the Twitch CDN', async () => {
    fakeTwitch({ '1': 'javascript:alert(1)', '2': 'https://evil.example/x.png' });
    const map = await getTwitchAvatars(['1', '2']);
    expect(map.size).toBe(0);
  });

  it('ignores ids that are not numeric Twitch ids', async () => {
    const { helixCalls } = fakeTwitch({});
    await getTwitchAvatars(['abc', '1&login=x', '']);
    expect(helixCalls()).toHaveLength(0);
  });

  it('returns nothing and makes no request without app credentials', async () => {
    vi.stubEnv('TWITCH_CLIENT_SECRET', '');
    const { calls } = fakeTwitch({ '1': CDN('a') });
    expect((await getTwitchAvatars(['1'])).size).toBe(0);
    expect(calls).toHaveLength(0);
  });

  it('refreshes the token once on 401', async () => {
    const { calls } = fakeTwitch({ '1': CDN('a') }, { usersStatus: [401, 200] });
    const map = await getTwitchAvatars(['1']);
    expect(map.get('1')).toBe(CDN('a'));
    expect(calls.filter((c) => c.url.startsWith('https://id.twitch.tv'))).toHaveLength(2);
  });

  it('pauses lookups after a 429 until Ratelimit-Reset', async () => {
    const t0 = 1_000_000;
    const resetSec = Math.floor((t0 + 30_000) / 1000);
    const { helixCalls } = fakeTwitch(
      { '1': CDN('a') },
      { usersStatus: [429], headers: { 'Ratelimit-Reset': String(resetSec) } },
    );
    expect((await getTwitchAvatars(['1'], t0)).size).toBe(0);
    await getTwitchAvatars(['1'], t0 + 1_000);
    expect(helixCalls()).toHaveLength(1);
    expect((await getTwitchAvatars(['1'], resetSec * 1000 + 1)).get('1')).toBe(CDN('a'));
  });

  it('keeps serving a stale avatar when Twitch fails', async () => {
    const t0 = 1_000_000;
    fakeTwitch({ '1': CDN('a') }, { usersStatus: [200, 500] });
    await getTwitchAvatars(['1'], t0);
    const map = await getTwitchAvatars(['1'], t0 + AVATAR_TTL_MS + 1);
    expect(map.get('1')).toBe(CDN('a'));
  });

  it('shares one request between concurrent lookups of the same ids', async () => {
    const { helixCalls } = fakeTwitch({ '1': CDN('a') });
    const [a, b] = await Promise.all([getTwitchAvatars(['1']), getTwitchAvatars(['1'])]);
    expect(a.get('1')).toBe(CDN('a'));
    expect(b.get('1')).toBe(CDN('a'));
    expect(helixCalls()).toHaveLength(1);
  });

  it('backs off after a 5xx instead of retrying on every page view', async () => {
    const t0 = 1_000_000;
    const { helixCalls } = fakeTwitch({ '1': CDN('a') }, { usersStatus: [503] });
    await getTwitchAvatars(['1'], t0);
    await getTwitchAvatars(['1'], t0 + FAILURE_COOLDOWN_MS - 1);
    expect(helixCalls()).toHaveLength(1);
    const map = await getTwitchAvatars(['1'], t0 + FAILURE_COOLDOWN_MS + 1);
    expect(helixCalls()).toHaveLength(2);
    expect(map.get('1')).toBe(CDN('a'));
  });

  it('backs off for longer when the token endpoint refuses the credentials', async () => {
    const t0 = 1_000_000;
    const { tokenCalls } = fakeTwitch({ '1': CDN('a') }, { tokenStatus: [403] });
    expect((await getTwitchAvatars(['1'], t0)).size).toBe(0);
    await getTwitchAvatars(['1'], t0 + BAD_CREDENTIALS_COOLDOWN_MS - 1);
    expect(tokenCalls()).toHaveLength(1);
    await getTwitchAvatars(['1'], t0 + BAD_CREDENTIALS_COOLDOWN_MS + 1);
    expect(tokenCalls()).toHaveLength(2);
  });

  it('answers from the cache once the budget runs out, then fills it in the background', async () => {
    let open!: () => void;
    const gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const { helixCalls } = fakeTwitch({ '1': CDN('a') }, { gate });
    const first = await getTwitchAvatars(['1'], Date.now(), 20);
    expect(first.size).toBe(0);
    open();
    await vi.waitFor(() => expect(helixCalls()).toHaveLength(1));
    await vi.waitFor(async () => expect((await getTwitchAvatars(['1'])).get('1')).toBe(CDN('a')));
    expect(helixCalls()).toHaveLength(1);
  });

  it('never throws when the network fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('fetch failed');
      }),
    );
    await expect(getTwitchAvatars(['1'])).resolves.toEqual(new Map());
  });
});

describe('twitchAvatarAtSize', () => {
  it('swaps the size suffix Twitch serves', () => {
    expect(twitchAvatarAtSize(CDN('a'), 70)).toBe(
      'https://static-cdn.jtvnw.net/jtv_user_pictures/a-profile_image-70x70.png',
    );
  });

  it('leaves URLs without a size suffix alone', () => {
    const url = 'https://static-cdn.jtvnw.net/jtv_user_pictures/plain.png';
    expect(twitchAvatarAtSize(url, 150)).toBe(url);
  });
});
