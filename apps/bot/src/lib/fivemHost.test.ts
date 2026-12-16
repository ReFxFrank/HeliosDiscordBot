import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { LookupFunction } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import {
  fetchFivemJson,
  fivemHostProblem,
  guardedLookup,
  isBlockedAddress,
  mappedIPv4,
} from './fivemHost';

describe('fivemHostProblem', () => {
  it.each([
    'play.refx.gg',
    'PLAY.refx.gg',
    ' play.refx.gg ',
    'play.refx.gg.',
    '15.235.113.87',
    '[2606:4700::1]',
  ])('accepts the public address %s', (host) => {
    expect(fivemHostProblem(host)).toBeNull();
  });

  it.each([
    ['', 'empty'],
    ['postgres', 'a Docker service name'],
    ['tts', 'a Docker service name'],
    ['localhost', 'loopback'],
    ['127.0.0.1', 'loopback IP'],
    ['10.0.0.5', 'private IP'],
    ['172.18.0.1', 'Docker bridge IP'],
    ['192.168.1.10', 'LAN IP'],
    ['169.254.169.254', 'cloud metadata'],
    ['[::1]', 'IPv6 loopback'],
    ['::ffff:127.0.0.1', 'IPv4-mapped loopback'],
    ['fd00::1', 'IPv6 unique-local'],
    ['tts:5000/voices#', 'a path and fragment'],
    ['169.254.169.254/latest/x?', 'a path and query'],
    ['user@play.refx.gg', 'userinfo'],
    ['play.refx.gg:30120', 'a port'],
    ['http://play.refx.gg', 'a scheme'],
    ['0x7f.0.0.1', 'a hex IPv4 in disguise'],
    ['127.1', 'a short IPv4 in disguise'],
    ['2130706433', 'a decimal IPv4 in disguise'],
    ['db.internal', 'an internal suffix'],
    ['printer.local', 'an mDNS name'],
    ['foo.localhost', 'a localhost subdomain'],
    ['bad_name.example.com', 'an underscore'],
    ['-x.example.com', 'a leading hyphen'],
  ])('refuses %s (%s)', (host) => {
    expect(fivemHostProblem(host)).toEqual(expect.any(String));
  });
});

describe('isBlockedAddress', () => {
  it('blocks private, loopback, link-local and reserved ranges', () => {
    for (const ip of [
      '0.0.0.0',
      '10.1.2.3',
      '100.64.0.1',
      '127.0.0.1',
      '169.254.169.254',
      '172.16.0.1',
      '172.31.255.255',
      '192.168.0.1',
      '198.18.0.1',
      '224.0.0.1',
      '255.255.255.255',
      '::',
      '::1',
      'fe80::1',
      'fc00::1',
      'ff02::1',
      '::ffff:10.0.0.1',
      'not-an-ip',
    ]) {
      expect(isBlockedAddress(ip), ip).toBe(true);
    }
  });

  it('allows public addresses', () => {
    for (const ip of [
      '15.235.113.87',
      '1.1.1.1',
      '172.32.0.1',
      '2606:4700::1111',
      '2001:4860:4860::8888',
      '2a01:4f8::1',
      '::ffff:8.8.8.8',
      '::ffff:808:808',
    ]) {
      expect(isBlockedAddress(ip), ip).toBe(false);
    }
  });

  it('closes the IPv6 wrappers and reserved gaps', () => {
    for (const ip of [
      '::127.0.0.1', // IPv4-compatible
      '::7f00:1', // IPv4-compatible, hex
      '::a00:1', // IPv4-compatible 10.0.0.1
      '::ffff:7f00:1', // IPv4-mapped, hex
      '0:0:0:0:0:ffff:a9fe:a9fe', // IPv4-mapped metadata IP, long form
      '::ffff:0:7f00:1', // IPv4-translated
      '::ffff:0:8.8.8.8', // IPv4-translated, even a public one
      'fec0::1', // site-local
      'feff::1',
      '64:ff9b::a00:1', // NAT64
      '64:ff9b:1::1', // local-use NAT64
      '2001:0:4136:e378::1', // Teredo
      '2001:db8::1',
      '2002:7f00:1::1', // 6to4 of 127.0.0.1
      '3fff::1',
      '5f00::1',
      '4000::1', // outside global unicast
      'fe80::1%eth0',
      '192.88.99.1',
    ]) {
      expect(isBlockedAddress(ip), ip).toBe(true);
    }
  });

  it('refuses those as host literals too', () => {
    expect(fivemHostProblem('::127.0.0.1')).toEqual(expect.any(String));
    expect(fivemHostProblem('[::ffff:7f00:1]')).toEqual(expect.any(String));
    expect(fivemHostProblem('[fec0::1]')).toEqual(expect.any(String));
  });
});

describe('mappedIPv4', () => {
  it('unwraps both spellings of an IPv4-mapped address', () => {
    expect(mappedIPv4('::ffff:127.0.0.1')).toBe('127.0.0.1');
    expect(mappedIPv4('::ffff:7f00:1')).toBe('127.0.0.1');
    expect(mappedIPv4('0:0:0:0:0:FFFF:A9FE:A9FE')).toBe('169.254.169.254');
    expect(mappedIPv4('::ffff:0:0')).toBe('0.0.0.0');
    expect(mappedIPv4('2606:4700::1')).toBeNull();
    expect(mappedIPv4('8.8.8.8')).toBeNull();
  });
});

describe('guardedLookup', () => {
  it('refuses a name that resolves to loopback', async () => {
    const err = await new Promise<Error | null>((resolve) =>
      guardedLookup('localhost', { all: true }, (e) => resolve(e)),
    );
    expect(err?.message).toMatch(/private\/reserved/);
  });
});

describe('fetchFivemJson', () => {
  let server: Server | null = null;
  afterEach(async () => {
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
    server = null;
  });

  /** A local stand-in for the game server, reached through a test resolver. */
  async function serve(handler: Parameters<typeof createServer>[1]): Promise<number> {
    server = createServer(handler);
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', () => resolve()));
    return (server.address() as AddressInfo).port;
  }
  const toLoopback: LookupFunction = (_host, options, cb) => {
    const callback = cb as (err: null, address: unknown, family?: number) => void;
    if (options.all) callback(null, [{ address: '127.0.0.1', family: 4 }]);
    else callback(null, '127.0.0.1', 4);
  };
  const opts = { timeoutMs: 2000, maxBytes: 1024, lookup: toLoopback };

  it('reads JSON from the fixed path', async () => {
    let path = '';
    const port = await serve((req, res) => {
      path = req.url ?? '';
      res.end(JSON.stringify({ hostname: 'ReFx' }));
    });
    await expect(fetchFivemJson('play.example.com', port, '/dynamic.json', opts)).resolves.toEqual({
      hostname: 'ReFx',
    });
    expect(path).toBe('/dynamic.json');
  });

  it('never follows a redirect', async () => {
    let hits = 0;
    const port = await serve((_req, res) => {
      hits += 1;
      res.writeHead(302, { Location: 'http://169.254.169.254/latest' });
      res.end();
    });
    await expect(fetchFivemJson('play.example.com', port, '/dynamic.json', opts)).rejects.toThrow(
      /HTTP 302/,
    );
    expect(hits).toBe(1);
  });

  it('aborts a body over the cap, declared or streamed', async () => {
    const port = await serve((req, res) => {
      if (req.url === '/players.json') {
        res.writeHead(200, { 'Content-Length': '5000' });
        res.end('x'.repeat(5000));
        return;
      }
      res.writeHead(200);
      res.write('['.padEnd(800, ' '));
      res.end(' '.repeat(800));
    });
    await expect(fetchFivemJson('play.example.com', port, '/players.json', opts)).rejects.toThrow(
      /size limit/,
    );
    await expect(fetchFivemJson('play.example.com', port, '/dynamic.json', opts)).rejects.toThrow(
      /size limit/,
    );
  });

  it('gives up at the deadline', async () => {
    const port = await serve(() => {
      /* never answers */
    });
    await expect(
      fetchFivemJson('play.example.com', port, '/dynamic.json', { ...opts, timeoutMs: 100 }),
    ).rejects.toThrow(/Timed out/);
  });

  it('refuses an internal host before any request is made', async () => {
    let hits = 0;
    const port = await serve((_req, res) => {
      hits += 1;
      res.end('{}');
    });
    await expect(fetchFivemJson('127.0.0.1', port, '/dynamic.json', opts)).rejects.toThrow(
      /Invalid FiveM host/,
    );
    await expect(fetchFivemJson('tts:5000/voices#', port, '/dynamic.json', opts)).rejects.toThrow(
      /Invalid FiveM host/,
    );
    expect(hits).toBe(0);
  });

  it('refuses a public-looking name that resolves somewhere private', async () => {
    const port = await serve((_req, res) => res.end('{}'));
    const toPrivate: LookupFunction = (_host, options, cb) =>
      guardedLookup('localhost', options, cb);
    await expect(
      fetchFivemJson('play.example.com', port, '/dynamic.json', { ...opts, lookup: toPrivate }),
    ).rejects.toThrow(/private\/reserved/);
  });
});
