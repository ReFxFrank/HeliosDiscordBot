import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type AddressPolicy, fetchBody, isPrivateAddress, safeFetchText } from './safeFetch';

describe('isPrivateAddress', () => {
  it.each([
    '127.0.0.1',
    '10.1.2.3',
    '172.18.0.5',
    '192.168.1.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '198.18.0.1',
    '224.0.0.1',
    '255.255.255.255',
    '::1',
    '::',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
    '::127.0.0.1',
    '64:ff9b::a00:1',
    'fc00::1',
    'fd12:3456::1',
    'fe80::1',
    'fe80::1%eth0',
    'ff02::1',
    '2001:db8::1',
    '2002:a00:1::1',
    'not an ip',
    '1.2.3',
  ])('blocks %s', (ip) => {
    expect(isPrivateAddress(ip)).toBe(true);
  });

  it.each([
    '8.8.8.8',
    '1.1.1.1',
    '172.32.0.1',
    '::ffff:8.8.8.8',
    '2606:4700:4700::1111',
    '[2a00:1450::1]',
  ])('allows %s', (ip) => {
    expect(isPrivateAddress(ip)).toBe(false);
  });
});

describe('fetchBody', () => {
  let server: Server;
  let port = 0;
  const lastHost: string[] = [];

  /** Treats loopback as public so the guard can be exercised against a local server. */
  const loopbackPolicy = (resolved: Record<string, string>): AddressPolicy => ({
    async resolve(host) {
      const address = resolved[host];
      if (!address) throw new Error(`no such host ${host}`);
      return [{ address, family: 4 }];
    },
    isBlocked: (address) => address !== '127.0.0.1',
  });

  beforeAll(async () => {
    server = createServer((req, res: ServerResponse) => {
      lastHost.push(req.headers.host ?? '');
      switch (req.url) {
        case '/hello':
          res.end('hello');
          break;
        case '/endless': {
          // Streams forever without a Content-Length.
          const chunk = Buffer.alloc(64 * 1024, 97);
          const pump = () => {
            while (res.write(chunk)) {
              /* keep going until the socket pushes back */
            }
          };
          res.on('drain', pump);
          res.on('close', () => res.off('drain', pump));
          pump();
          break;
        }
        case '/declared-big':
          res.writeHead(200, { 'Content-Length': String(10 * 1024 * 1024) });
          res.write('x');
          break;
        case '/trickle': {
          res.writeHead(200);
          const timer = setInterval(() => res.write('.'), 20);
          res.on('close', () => clearInterval(timer));
          break;
        }
        case '/gzip-bomb':
          res.writeHead(200, { 'Content-Encoding': 'gzip' });
          res.end(gzipSync(Buffer.alloc(5 * 1024 * 1024, 0)));
          break;
        case '/gzip-small':
          res.writeHead(200, { 'Content-Encoding': 'gzip' });
          res.end(gzipSync(Buffer.from('compressed hello')));
          break;
        case '/redirect-internal':
          res.writeHead(302, { Location: 'http://internal.test:1/' });
          res.end();
          break;
        case '/redirect-ok':
          res.writeHead(302, { Location: '/hello' });
          res.end();
          break;
        case '/missing':
          res.writeHead(404);
          res.end('nope');
          break;
        default:
          res.end('?');
      }
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as AddressInfo).port;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  const opts = { maxBytes: 1024 * 1024, timeoutMs: 2000 };

  it('connects to the address it checked, keeping the original Host', async () => {
    // "pinned.test" only exists in the policy: the socket must use the checked
    // address rather than look the name up again (which would fail here).
    const policy = loopbackPolicy({ 'pinned.test': '127.0.0.1' });
    const body = await fetchBody(`http://pinned.test:${port}/hello`, opts, policy);
    expect(body.toString()).toBe('hello');
    expect(lastHost.at(-1)).toBe(`pinned.test:${port}`);
  });

  it('refuses a host that resolves to a blocked address', async () => {
    const policy: AddressPolicy = {
      resolve: async () => [
        { address: '127.0.0.1', family: 4 },
        { address: '10.0.0.5', family: 4 },
      ],
      isBlocked: (address) => address !== '127.0.0.1',
    };
    await expect(fetchBody(`http://mixed.test:${port}/hello`, opts, policy)).rejects.toThrow(
      /private/,
    );
  });

  it('refuses loopback with the real policy', async () => {
    await expect(safeFetchText(`http://127.0.0.1:${port}/hello`)).rejects.toThrow(/private/);
    await expect(safeFetchText(`http://localhost:${port}/hello`)).rejects.toThrow(/private/);
    await expect(safeFetchText('file:///etc/passwd')).rejects.toThrow(/http/);
  });

  it('aborts an endless body as soon as it passes the cap', async () => {
    const policy = loopbackPolicy({ 'big.test': '127.0.0.1' });
    const started = Date.now();
    await expect(
      fetchBody(
        `http://big.test:${port}/endless`,
        { maxBytes: 256 * 1024, timeoutMs: 5000 },
        policy,
      ),
    ).rejects.toThrow(/size limit/);
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('refuses a declared Content-Length over the cap up front', async () => {
    const policy = loopbackPolicy({ 'big.test': '127.0.0.1' });
    await expect(
      fetchBody(
        `http://big.test:${port}/declared-big`,
        { maxBytes: 1024, timeoutMs: 2000 },
        policy,
      ),
    ).rejects.toThrow(/size limit/);
  });

  it('keeps the deadline running while the body trickles in', async () => {
    const policy = loopbackPolicy({ 'slow.test': '127.0.0.1' });
    const started = Date.now();
    await expect(
      fetchBody(
        `http://slow.test:${port}/trickle`,
        { maxBytes: 1024 * 1024, timeoutMs: 300 },
        policy,
      ),
    ).rejects.toThrow(/timed out/);
    expect(Date.now() - started).toBeLessThan(1500);
  });

  it('caps the decompressed size of a gzip body', async () => {
    const policy = loopbackPolicy({ 'zip.test': '127.0.0.1' });
    await expect(
      fetchBody(
        `http://zip.test:${port}/gzip-bomb`,
        { maxBytes: 64 * 1024, timeoutMs: 2000 },
        policy,
      ),
    ).rejects.toThrow(/size limit/);
    const small = await fetchBody(`http://zip.test:${port}/gzip-small`, opts, policy);
    expect(small.toString()).toBe('compressed hello');
  });

  it('refuses redirects unless allowed, and re-checks every hop', async () => {
    const policy = loopbackPolicy({ 'hop.test': '127.0.0.1', 'internal.test': '10.0.0.9' });
    await expect(fetchBody(`http://hop.test:${port}/redirect-ok`, opts, policy)).rejects.toThrow(
      /redirect/i,
    );
    const followed = await fetchBody(
      `http://hop.test:${port}/redirect-ok`,
      { ...opts, maxRedirects: 2 },
      policy,
    );
    expect(followed.toString()).toBe('hello');
    await expect(
      fetchBody(`http://hop.test:${port}/redirect-internal`, { ...opts, maxRedirects: 2 }, policy),
    ).rejects.toThrow(/private/);
  });

  it('rejects error statuses', async () => {
    const policy = loopbackPolicy({ 'err.test': '127.0.0.1' });
    await expect(fetchBody(`http://err.test:${port}/missing`, opts, policy)).rejects.toThrow(/404/);
  });
});
