import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../auth-guards', () => ({}));
vi.mock('../../bot-presence', () => ({}));
vi.mock('../../editor-access', () => ({}));

import { bestOf, listOf, openVod, piecesFor, piecesOf, videoUrl } from './playback';

const AT = 'https://d2x.cloudfront.net/abc/chunked/index-dvr.m3u8';
const stream = (what: string, url: string) => `#EXT-X-STREAM-INF:${what}\n${url}`;
const LIST = [
  '#EXTM3U',
  '#EXT-X-MEDIA-SEQUENCE:0',
  '#EXT-X-DISCONTINUITY-SEQUENCE:0',
  '#EXTINF:10.000,',
  '0.ts',
  '#EXTINF:10.500,',
  '1-unmuted.ts',
  '#EXT-X-DISCONTINUITY',
  '#EXTINF:10.000,',
  '2.ts',
  '#EXTINF:4.250,',
  '3.ts',
  '#EXT-X-ENDLIST',
].join('\r\n');

afterEach(() => vi.unstubAllGlobals());

describe('addresses', () => {
  it('are only followed to where Twitch keeps videos', () => {
    expect(videoUrl('5.ts', AT)).toBe('https://d2x.cloudfront.net/abc/chunked/5.ts');
    for (const bad of [
      'http://d2x.cloudfront.net/5.ts',
      'https://d2x.cloudfront.net:8443/5.ts',
      'https://me@d2x.cloudfront.net/5.ts',
      'https://cloudfront.net.evil.example/5.ts',
      'https://127.0.0.1/5.ts',
      'file:///etc/passwd',
      '//localhost/5.ts',
      '',
    ]) {
      expect(videoUrl(bad, bad ? AT : undefined), bad).toBeNull();
    }
  });
});

describe('the lists', () => {
  it('gives the best picture the editor can work with', () => {
    const list = [
      stream('BANDWIDTH=9000000,RESOLUTION=2560x1440,CODECS="hvc1.1",FRAME-RATE=60', AT),
      stream('BANDWIDTH=3000000,RESOLUTION=1920x1080,CODECS="avc1.64,mp4a",FRAME-RATE=30', AT),
      stream(
        'AVERAGE-BANDWIDTH=1,BANDWIDTH=8000000,RESOLUTION=1920x1080,CODECS="avc1.64",FRAME-RATE=60',
        `${AT}?best`,
      ),
      stream('BANDWIDTH=160000,CODECS="mp4a.40.2"', AT),
    ].join('\n');
    expect(bestOf(list)).toMatchObject({ url: `${AT}?best`, rate: 1_000_000 });
    expect(bestOf('hello')).toBeNull();
  });

  it('knows when each piece begins, and takes the muted ones by their other name', () => {
    const pieces = piecesOf(LIST, AT);
    expect(pieces.map(({ from, length, muted }) => [from, length, muted])).toEqual([
      [0, 10, false],
      [10, 10.5, true],
      [20.5, 10, false],
      [30.5, 4.25, false],
    ]);
    expect(pieces[1]!.url).toMatch(/\/1-muted\.ts$/);
    expect(pieces[2]!.tags).toEqual(['#EXT-X-DISCONTINUITY']);
    // One that can't be right spoils the lot: a hole would move everything after it.
    expect(piecesOf(LIST.replace('2.ts', 'http://127.0.0.1/2.ts'), AT)).toEqual([]);
  });

  it('takes only what a part needs', () => {
    const pieces = piecesOf(LIST, AT);
    const from = (a: number, b: number) => piecesFor(pieces, a, b).map((piece) => piece.from);
    expect(from(0, 5)).toEqual([0]);
    expect(from(0, 9)).toEqual([0, 10]);
    expect(from(13, 15)).toEqual([10]);
    expect(from(11, 15)).toEqual([0, 10]);
    expect(from(30, 34)).toEqual([20.5, 30.5]);
    expect(from(100, 110)).toEqual([]);
  });

  it('keeps what a later piece needs from the start of its list', () => {
    const pieces = piecesOf(`#EXT-X-MAP:URI="init.mp4"\n${LIST}`, AT);
    expect(piecesFor(pieces, 32, 34)[0]!.tags).toEqual([
      '#EXT-X-MAP:URI="https://d2x.cloudfront.net/abc/chunked/init.mp4"',
    ]);
    const list = listOf(piecesFor(piecesOf(LIST, AT), 13, 25));
    expect(list.match(/#EXTINF/g)).toHaveLength(2);
    expect(list).toContain('#EXTINF:10.500,\nhttps://d2x.cloudfront.net/abc/chunked/1-muted.ts');
    expect(list).toMatch(/TARGETDURATION:11\n[^]*#EXT-X-ENDLIST/);
  });
});

describe('asking Twitch', () => {
  it('goes as anybody watching, and gives the pieces', async () => {
    const asked: [string, RequestInit][] = [];
    vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
      asked.push([url, init]);
      const token = { data: { videoPlaybackAccessToken: { value: '{}', signature: 's' } } };
      const best = stream('BANDWIDTH=8000000,RESOLUTION=1920x1080,CODECS="avc1.64"', AT);
      const text = url.includes('gql.') ? JSON.stringify(token) : url === AT ? LIST : best;
      return Promise.resolve(new Response(text));
    });
    const { pieces } = await openVod('123');
    expect(pieces).toHaveLength(4);
    expect(asked.map(([url]) => new URL(url).hostname)).toEqual([
      'gql.twitch.tv',
      'usher.ttvnw.net',
      'd2x.cloudfront.net',
    ]);
    for (const [, init] of asked)
      expect(new Headers(init.headers).has('authorization')).toBe(false);
  });
});
