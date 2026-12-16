import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { request, type IncomingMessage } from 'node:http';
import { BlockList, isIP, type LookupFunction } from 'node:net';

/**
 * SSRF guard for the FiveM status poller. The FiveM host is free text from
 * the dashboard and the bot fetches it from inside the Docker network, so a
 * careless (or hostile) value could point the poller at postgres, the TTS
 * server, the dashboard or the cloud metadata IP. We only ever fetch
 * `http://<public host>:<port>/<fixed path>`:
 *
 *   - the host must be a public DNS name (at least one dot, no single-label
 *     Docker service names, no .local/.internal style names) or a public IP,
 *     with nothing else in it: no path, query, fragment, userinfo or port;
 *   - every address the name resolves to must be public, and the socket
 *     connects to the address we checked (the lookup is pinned, so DNS
 *     rebinding between check and connect can't slip through);
 *   - redirects are never followed (node:http doesn't follow them), the whole
 *     request has a hard deadline, and the body is capped while it streams.
 *
 * apps/web/lib/fivem-host.ts holds the same syntax and IP rules for the
 * dashboard's save check; keep the two in step.
 */

/** IPv4 ranges the poller must never reach (IANA special-purpose, non-global). */
const BLOCKED_V4 = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8], // "this network"
  ['10.0.0.0', 8],
  ['100.64.0.0', 10], // CGNAT
  ['127.0.0.0', 8],
  ['169.254.0.0', 16], // link-local + cloud metadata (169.254.169.254)
  ['172.16.0.0', 12], // includes Docker's default bridge networks
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24], // deprecated 6to4 relay anycast
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 3], // multicast + reserved + broadcast
] as const) {
  BLOCKED_V4.addSubnet(net, prefix, 'ipv4');
}

/**
 * IPv6 is allowlisted rather than blocklisted: only global unicast
 * (2000::/3) can be a public server. That alone refuses ::/96 (IPv4-
 * compatible), ::ffff:0:0:0/96 (IPv4-translated), 64:ff9b::/96 and
 * 64:ff9b:1::/48 (NAT64), 100::/64, fc00::/7, fe80::/10, fec0::/10
 * (site-local), ff00::/8 and anything not yet allocated. IPv4-mapped
 * (::ffff:0:0/96) is the one exception: it's unwrapped and checked as IPv4.
 */
const GLOBAL_V6 = new BlockList();
GLOBAL_V6.addSubnet('2000::', 3, 'ipv6');

/** Reserved ranges inside 2000::/3. */
const BLOCKED_V6 = new BlockList();
for (const [net, prefix] of [
  ['2001::', 23], // IETF protocol assignments: Teredo (wraps any IPv4), ORCHID, benchmarking
  ['2001:db8::', 32], // documentation
  ['2002::', 16], // 6to4 can wrap a private IPv4
  ['3fff::', 20], // documentation
  ['5f00::', 16], // SRv6 SIDs
  // Outside 2000::/3 (refused already); listed so the intent is explicit.
  ['::', 96], // unspecified, loopback, IPv4-compatible
  ['::ffff:0:0:0', 96], // IPv4-translated
  ['64:ff9b::', 96], // NAT64 can wrap a private IPv4
  ['64:ff9b:1::', 48], // local-use NAT64
  ['100::', 64], // discard
  ['fc00::', 7], // unique-local
  ['fe80::', 10], // link-local
  ['fec0::', 10], // deprecated site-local
  ['ff00::', 8], // multicast
] as const) {
  BLOCKED_V6.addSubnet(net, prefix, 'ipv6');
}

const MAPPED_V6 = new BlockList();
MAPPED_V6.addSubnet('::ffff:0:0', 96, 'ipv6');

/** The IPv4 inside an IPv4-mapped address (::ffff:a.b.c.d or ::ffff:7f00:1), or null. */
export function mappedIPv4(ip: string): string | null {
  if (isIP(ip) !== 6 || !MAPPED_V6.check(ip, 'ipv6')) return null;
  const dotted = ip.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted?.[1]) return isIP(dotted[1]) === 4 ? dotted[1] : null;
  // The last 32 bits are the last two groups; an empty group is part of a "::" run of zeros.
  const groups = ip.split(':');
  const hi = parseInt(groups[groups.length - 2] || '0', 16);
  const lo = parseInt(groups[groups.length - 1] || '0', 16);
  if (!Number.isInteger(hi) || !Number.isInteger(lo)) return null;
  return [hi >> 8, hi & 0xff, lo >> 8, lo & 0xff].join('.');
}

/** True for any address the poller must not reach. Unparseable counts as blocked. */
export function isBlockedAddress(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) return BLOCKED_V4.check(ip, 'ipv4');
  if (family === 6) {
    // A zone id (fe80::1%eth0) only means anything on a local link.
    if (ip.includes('%')) return true;
    if (MAPPED_V6.check(ip, 'ipv6')) {
      const v4 = mappedIPv4(ip);
      return v4 === null || BLOCKED_V4.check(v4, 'ipv4');
    }
    return !GLOBAL_V6.check(ip, 'ipv6') || BLOCKED_V6.check(ip, 'ipv6');
  }
  return true;
}

/** Name suffixes that only make sense on a private network. */
const PRIVATE_SUFFIXES = [
  'localhost',
  'local',
  'internal',
  'intranet',
  'lan',
  'home',
  'corp',
  'private',
  'home.arpa',
  'in-addr.arpa',
  'ip6.arpa',
];

const LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** The host as it will be fetched (trimmed, lowercased, IPv6 brackets and one trailing dot removed). */
export function normaliseFivemHost(host: string): string {
  let value = host.trim().toLowerCase();
  if (value.startsWith('[') && value.endsWith(']')) value = value.slice(1, -1);
  if (value.endsWith('.') && !value.endsWith('..')) value = value.slice(0, -1);
  return value;
}

/**
 * Why a FiveM host can't be polled, in plain words for the dashboard, or null
 * when it looks fine. Syntax and IP-literal checks only; DNS is checked at
 * fetch time.
 */
export function fivemHostProblem(raw: string): string | null {
  const host = normaliseFivemHost(raw);
  if (!host) return 'Enter the city’s address.';
  if (host.length > 253) return 'That address is too long.';
  if (/[\s/?#@\\]/.test(host) || host.includes('://')) {
    return 'Enter just the address, like play.example.com, with no http://, slashes or extra bits.';
  }
  const family = isIP(host);
  if (family !== 0) {
    return isBlockedAddress(host)
      ? 'That’s a private or reserved IP address. Use the city’s public address.'
      : null;
  }
  if (host.includes(':')) return 'Put the port in the Port box, not after the address.';
  const labels = host.split('.');
  if (labels.length < 2) {
    return 'Use the city’s full public address, like play.example.com.';
  }
  if (!labels.every((label) => LABEL.test(label))) {
    return 'That address has characters a server name can’t have.';
  }
  // An all-numeric last label is an IP in disguise (e.g. 0x7f.0.0.1 or 127.1).
  if (/^[0-9]+$/.test(labels[labels.length - 1] ?? '')) {
    return 'That doesn’t look like a valid address.';
  }
  if (PRIVATE_SUFFIXES.some((suffix) => host === suffix || host.endsWith(`.${suffix}`))) {
    return 'That’s a private network name. Use the city’s public address.';
  }
  return null;
}

/**
 * A dns.lookup that refuses names resolving to any blocked address. Passing it
 * to http.request makes the socket connect to exactly the addresses checked.
 */
export const guardedLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { all: true, family: options.family ?? 0 }, (err, addresses) => {
    const cb = callback as (
      err: NodeJS.ErrnoException | null,
      address: string | LookupAddress[],
      family?: number,
    ) => void;
    if (err) return cb(err, '', 0);
    const list = addresses as LookupAddress[];
    if (list.length === 0) return cb(new Error('Host did not resolve'), '', 0);
    if (list.some((entry) => isBlockedAddress(entry.address))) {
      return cb(new Error('Refusing to fetch a private/reserved address'), '', 0);
    }
    if (options.all) return cb(null, list);
    const first = list[0]!;
    return cb(null, first.address, first.family);
  });
};

export interface FivemFetchOptions {
  /** Whole-request deadline, body included. */
  timeoutMs: number;
  /** Body cap; the request is aborted as soon as more arrives. */
  maxBytes: number;
  /** Test hook: swap the resolver (defaults to the guarded one). */
  lookup?: LookupFunction;
}

/**
 * GET `http://<host>:<port><path>` and parse it as JSON, under the guards
 * above. Throws on a bad host, a blocked address, a non-2xx answer, a
 * redirect, a timeout, an oversized body or invalid JSON.
 */
export function fetchFivemJson(
  rawHost: string,
  port: number,
  path: '/dynamic.json' | '/players.json',
  opts: FivemFetchOptions,
): Promise<unknown> {
  const problem = fivemHostProblem(rawHost);
  if (problem) return Promise.reject(new Error(`Invalid FiveM host: ${problem}`));
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    return Promise.reject(new Error('Invalid FiveM port'));
  }
  const host = normaliseFivemHost(rawHost);

  return new Promise<unknown>((resolve, reject) => {
    let settled = false;
    const finish = (err: Error | null, value?: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) {
        req.destroy();
        reject(err);
      } else {
        resolve(value);
      }
    };
    const req = request(
      {
        host,
        port,
        path,
        method: 'GET',
        // No Accept-Encoding, so a server can't send a small gzip bomb.
        headers: { 'User-Agent': 'ReFx-Assistant', Accept: 'application/json' },
        lookup: opts.lookup ?? guardedLookup,
        agent: false,
      },
      (res: IncomingMessage) => {
        const status = res.statusCode ?? 0;
        if (status < 200 || status >= 300) {
          res.resume();
          return finish(new Error(`HTTP ${status} from ${path}`));
        }
        const declared = Number(res.headers['content-length'] ?? 0);
        if (declared > opts.maxBytes) {
          res.resume();
          return finish(new Error('Response exceeds size limit'));
        }
        let size = 0;
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > opts.maxBytes) return finish(new Error('Response exceeds size limit'));
          chunks.push(chunk);
        });
        res.on('end', () => {
          try {
            finish(null, JSON.parse(Buffer.concat(chunks).toString('utf8')));
          } catch {
            finish(new Error('Invalid JSON'));
          }
        });
        res.on('error', (err) => finish(err));
      },
    );
    const timer = setTimeout(() => finish(new Error('Timed out')), opts.timeoutMs);
    req.on('error', (err) => finish(err));
    req.end();
  });
}
