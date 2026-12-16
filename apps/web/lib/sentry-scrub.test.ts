import { describe, expect, it } from 'vitest';
import { scrubBreadcrumb, scrubSentryEvent, scrubText, scrubUrl } from './sentry-scrub';

const KEY = '123456789012345678-abcdefghijklmnopqrstuvwxyz012345';

describe('scrubUrl', () => {
  it('hides overlay keys and drops the query string', () => {
    expect(scrubUrl(`https://bot.example/overlay/tts/${KEY}?size=32`)).toBe(
      'https://bot.example/overlay/tts/[key]',
    );
    expect(scrubUrl(`/api/tts/${KEY}/audio/abc`)).toBe('/api/tts/[key]/audio/abc');
    expect(scrubUrl('/api/auth/callback/discord?code=secret&state=x')).toBe(
      '/api/auth/callback/discord',
    );
  });
  it('leaves ordinary paths alone', () => {
    expect(scrubUrl('/servers/123456789012345678/twitch')).toBe(
      '/servers/123456789012345678/twitch',
    );
  });
});

describe('scrubText', () => {
  it('hides keys and query values inside messages', () => {
    expect(scrubText(`fetch failed for /api/bonk/${KEY}?token=abc&x=1`)).toBe(
      'fetch failed for /api/bonk/[key]?token=[filtered]&x=[filtered]',
    );
  });
});

describe('scrubSentryEvent', () => {
  it('removes cookies, auth headers, bodies and query strings', () => {
    const event = scrubSentryEvent({
      message: `boom at /overlay/songs/${KEY}`,
      transaction: `GET /api/songs/${KEY}`,
      request: {
        url: `https://bot.example/api/tts/${KEY}?a=b`,
        query_string: 'a=b',
        cookies: { 'authjs.session-token': 'secret' },
        data: '{"x":1}',
        headers: {
          cookie: 'authjs.session-token=secret',
          Authorization: 'Bearer secret',
          'x-api-key': 'k',
          referer: `https://bot.example/overlay/tts/${KEY}?size=3`,
          'user-agent': 'OBS',
        },
      },
      contexts: { nextjs: { request_path: `/api/tts/${KEY}` } },
      exception: { values: [{ value: `bad key ${KEY}` }] },
      breadcrumbs: [{ data: { url: 'https://api.twitch.tv/helix/users?login=me' } }],
    });
    expect(event.request).toEqual({
      url: 'https://bot.example/api/tts/[key]',
      headers: {
        cookie: '[filtered]',
        Authorization: '[filtered]',
        'x-api-key': '[filtered]',
        referer: 'https://bot.example/overlay/tts/[key]',
        'user-agent': 'OBS',
      },
    });
    expect(event.message).toBe('boom at /overlay/songs/[key]');
    expect(event.transaction).toBe('GET /api/songs/[key]');
    expect(event.contexts.nextjs.request_path).toBe('/api/tts/[key]');
    expect(event.exception.values[0]?.value).toBe('bad key [key]');
    expect(event.breadcrumbs[0]?.data.url).toBe('https://api.twitch.tv/helix/users');
  });
  it('scrubs every header value, not just the referer', () => {
    const event = scrubSentryEvent({
      request: {
        headers: {
          'x-pathname': `/api/tts/${KEY}`,
          'next-url': `/overlay/tts/${KEY}?size=3`,
          'x-invoke-path': `/api/bonk/${KEY}`,
          'x-forwarded-uri': `/api/songs/${KEY}?token=abc`,
          'x-custom': `went to /api/counters/${KEY}?name=deaths`,
          'x-list': [`/api/tts/${KEY}`, 'plain'],
          accept: 'text/html,application/xhtml+xml;q=0.9',
          'user-agent': 'OBS',
        },
      },
    });
    expect(event.request.headers).toEqual({
      'x-pathname': '/api/tts/[key]',
      'next-url': '/overlay/tts/[key]',
      'x-invoke-path': '/api/bonk/[key]',
      'x-forwarded-uri': '/api/songs/[key]',
      'x-custom': 'went to /api/counters/[key]?name=[filtered]',
      'x-list': ['/api/tts/[key]', 'plain'],
      accept: 'text/html,application/xhtml+xml;q=0.9',
      'user-agent': 'OBS',
    });
  });
  it('copes with events that have none of it', () => {
    expect(scrubSentryEvent({})).toEqual({});
    expect(scrubSentryEvent(null)).toBeNull();
  });
});

describe('scrubBreadcrumb', () => {
  it('scrubs fetch breadcrumbs', () => {
    expect(
      scrubBreadcrumb({ category: 'fetch', data: { url: `/api/counters/${KEY}?name=deaths` } }),
    ).toEqual({ category: 'fetch', data: { url: '/api/counters/[key]' } });
  });
});
