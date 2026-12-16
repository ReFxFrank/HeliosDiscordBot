import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  SOCIAL_PLATFORMS,
  blueskyPostUrl,
  blueskyTitle,
  fetchTwitchState,
  isSocialPlatform,
  parseFeed,
} from './social';

describe('bluesky helpers', () => {
  it('builds the web URL from an at-uri and handle', () => {
    expect(blueskyPostUrl('at://did:plc:abc123/app.bsky.feed.post/3k44xyz', 'alice.bsky.social')).toBe(
      'https://bsky.app/profile/alice.bsky.social/post/3k44xyz',
    );
  });

  it('uses the first line of the post text as the title, truncated', () => {
    expect(blueskyTitle('Hello world\nsecond line')).toBe('Hello world');
    expect(blueskyTitle('')).toBe('New post');
    expect(blueskyTitle(undefined)).toBe('New post');
    const long = 'a'.repeat(200);
    const title = blueskyTitle(long);
    expect(title.length).toBeLessThanOrEqual(120);
    expect(title.endsWith('…')).toBe(true);
  });

  it('registers bluesky as a platform', () => {
    expect(SOCIAL_PLATFORMS).toContain('bluesky');
    expect(isSocialPlatform('bluesky')).toBe(true);
    expect(isSocialPlatform('tiktok')).toBe(true);
    expect(isSocialPlatform('myspace')).toBe(false);
  });
});

describe('parseFeed', () => {
  it('reads Atom entries, preferring the alternate link', () => {
    const xml = `<?xml version="1.0"?><feed><entry><id>yt:video:abc</id><yt:videoId>abc</yt:videoId>
      <title>First &amp; best</title><link rel="self" href="https://x.test/self"/>
      <LINK rel="alternate" href="https://x.test/watch?v=abc"/><author><name>Chan</name></author></entry>
      <entry><id>tag:2</id><title><![CDATA[Second <b>post</b>]]></title><link href="https://x.test/2"/></entry></feed>`;
    expect(parseFeed(xml)).toEqual([
      { id: 'abc', title: 'First & best', url: 'https://x.test/watch?v=abc', author: 'Chan' },
      { id: 'tag:2', title: 'Second <b>post</b>', url: 'https://x.test/2', author: undefined },
    ]);
  });

  it('reads RSS items', () => {
    const xml = `<rss><channel><item><title>Hello</title><link>https://x.test/1</link><guid isPermaLink="false">g1</guid></item>
      <item><title></title><link>https://x.test/2</link></item></channel></rss>`;
    expect(parseFeed(xml)).toEqual([
      { id: 'g1', title: 'Hello', url: 'https://x.test/1' },
      { id: 'https://x.test/2', title: 'New post', url: 'https://x.test/2' },
    ]);
  });

  it('stops at 15 items', () => {
    const xml = Array.from({ length: 40 }, (_, n) => `<item><guid>${n}</guid></item>`).join('');
    expect(parseFeed(xml)).toHaveLength(15);
  });

  it('stays linear on a hostile feed full of unclosed tags', () => {
    // These shapes took minutes with the old lazy-regex parser.
    const hostile = [
      '<entry '.repeat(300_000),
      `${'<item '.repeat(150_000)}${'<entry '.repeat(150_000)}`,
      `<entry>${'<title '.repeat(200_000)}</entry>`,
      `<entry>${'<link '.repeat(200_000)}</entry>`,
      `<entry><title>${'<![CDATA['.repeat(150_000)}</title><id>x</id></entry>`,
    ];
    const started = performance.now();
    for (const xml of hostile) parseFeed(xml);
    expect(performance.now() - started).toBeLessThan(1500);
  });
});

describe('twitch app token', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('sends the client secret in the POST body, not the URL', async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string | URL, init?: RequestInit) => {
        calls.push({ url: String(url), init });
        if (String(url).startsWith('https://id.twitch.tv/')) {
          return new Response(JSON.stringify({ access_token: 'tok', expires_in: 3600 }));
        }
        return new Response(JSON.stringify({ data: [] }));
      }),
    );
    const state = await fetchTwitchState('someone', {
      TWITCH_CLIENT_ID: 'cid',
      TWITCH_CLIENT_SECRET: 'super-secret',
    });
    expect(state).toEqual({ status: 'offline' });
    const token = calls.find((call) => call.url.startsWith('https://id.twitch.tv/'));
    expect(token?.url).toBe('https://id.twitch.tv/oauth2/token');
    expect(calls.every((call) => !call.url.includes('super-secret'))).toBe(true);
    expect(token?.init?.method).toBe('POST');
    expect(String(token?.init?.body)).toContain('client_secret=super-secret');
  });
});
