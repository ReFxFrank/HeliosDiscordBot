import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';

/**
 * Dashboard-side check of the FiveM City host before it's saved or a panel
 * refresh is queued. The bot polls that host from inside the Docker network,
 * so it must be a public address and nothing else (no path, query, port or
 * internal service name). The bot re-checks at fetch time with a pinned DNS
 * lookup (apps/bot/src/lib/fivemHost.ts); keep the syntax and IP rules of the
 * two files in step.
 */

const BLOCKED_V4 = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 3],
] as const) {
  BLOCKED_V4.addSubnet(net, prefix, 'ipv4');
}

/**
 * IPv6 is allowlisted: only global unicast (2000::/3) can be a public server,
 * which refuses ::/96 (IPv4-compatible), ::ffff:0:0:0/96 (IPv4-translated),
 * NAT64, fc00::/7, fe80::/10, fec0::/10, multicast and anything unallocated.
 * IPv4-mapped (::ffff:0:0/96) is unwrapped and checked as IPv4.
 */
const GLOBAL_V6 = new BlockList();
GLOBAL_V6.addSubnet('2000::', 3, 'ipv6');

const BLOCKED_V6 = new BlockList();
for (const [net, prefix] of [
  ['2001::', 23], // Teredo, ORCHID, benchmarking
  ['2001:db8::', 32],
  ['2002::', 16], // 6to4
  ['3fff::', 20],
  ['5f00::', 16],
  // Outside 2000::/3 (refused already); listed so the intent is explicit.
  ['::', 96],
  ['::ffff:0:0:0', 96],
  ['64:ff9b::', 96],
  ['64:ff9b:1::', 48],
  ['100::', 64],
  ['fc00::', 7],
  ['fe80::', 10],
  ['fec0::', 10],
  ['ff00::', 8],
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
  const groups = ip.split(':');
  const hi = parseInt(groups[groups.length - 2] || '0', 16);
  const lo = parseInt(groups[groups.length - 1] || '0', 16);
  if (!Number.isInteger(hi) || !Number.isInteger(lo)) return null;
  return [hi >> 8, hi & 0xff, lo >> 8, lo & 0xff].join('.');
}

/** True for private, loopback, link-local and reserved addresses. Unparseable counts as blocked. */
export function isBlockedAddress(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) return BLOCKED_V4.check(ip, 'ipv4');
  if (family === 6) {
    if (ip.includes('%')) return true;
    if (MAPPED_V6.check(ip, 'ipv6')) {
      const v4 = mappedIPv4(ip);
      return v4 === null || BLOCKED_V4.check(v4, 'ipv4');
    }
    return !GLOBAL_V6.check(ip, 'ipv6') || BLOCKED_V6.check(ip, 'ipv6');
  }
  return true;
}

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

function normalise(host: string): string {
  let value = host.trim().toLowerCase();
  if (value.startsWith('[') && value.endsWith(']')) value = value.slice(1, -1);
  if (value.endsWith('.') && !value.endsWith('..')) value = value.slice(0, -1);
  return value;
}

/**
 * Why this host can't be used, in plain words, or null when the syntax is
 * fine. An empty host is fine here (it turns polling off).
 */
export function fivemHostSyntaxProblem(raw: string): string | null {
  const host = normalise(raw);
  if (!host) return null;
  if (host.length > 253) return 'That server address is too long.';
  if (/[\s/?#@\\]/.test(host) || host.includes('://')) {
    return 'Enter just the server address, like play.example.com, with no http://, slashes or extra bits.';
  }
  if (isIP(host) !== 0) {
    return isBlockedAddress(host)
      ? 'That’s a private or reserved IP address. Use the city’s public address.'
      : null;
  }
  if (host.includes(':')) return 'Put the port in the Port box, not after the server address.';
  const labels = host.split('.');
  if (labels.length < 2) return 'Use the city’s full public address, like play.example.com.';
  if (!labels.every((label) => LABEL.test(label))) {
    return 'That server address has characters a server name can’t have.';
  }
  if (/^[0-9]+$/.test(labels[labels.length - 1] ?? '')) {
    return 'That doesn’t look like a valid server address.';
  }
  if (PRIVATE_SUFFIXES.some((suffix) => host === suffix || host.endsWith(`.${suffix}`))) {
    return 'That’s a private network name. Use the city’s public address.';
  }
  return null;
}

type Resolver = (host: string) => Promise<string[]>;

const defaultResolver: Resolver = async (host) =>
  (await lookup(host, { all: true })).map((entry) => entry.address);

/** How long the save/refresh action waits on DNS before giving up on the check. */
const DNS_TIMEOUT_MS = 3_000;

/** Resolve, but give up after `ms` (the lookup itself can't be cancelled; we just stop waiting). */
function resolveWithin(resolve: Resolver, host: string, ms: number): Promise<string[]> {
  return new Promise<string[]>((done, fail) => {
    const timer = setTimeout(() => fail(new Error('DNS lookup timed out')), ms);
    timer.unref?.();
    resolve(host).then(
      (addresses) => {
        clearTimeout(timer);
        done(addresses);
      },
      (err: unknown) => {
        clearTimeout(timer);
        fail(err);
      },
    );
  });
}

/**
 * Full check for a save: syntax, then (for names) that every address it
 * resolves to is public. A name that doesn't resolve right now (or whose DNS
 * is too slow to answer within DNS_TIMEOUT_MS) is allowed, so a DNS hiccup or
 * a record that's still propagating never blocks or stalls a save; the bot
 * refuses it at poll time if it points somewhere private.
 */
export async function fivemHostProblem(
  raw: string,
  resolve: Resolver = defaultResolver,
  timeoutMs: number = DNS_TIMEOUT_MS,
): Promise<string | null> {
  const syntax = fivemHostSyntaxProblem(raw);
  if (syntax) return syntax;
  const host = normalise(raw);
  if (!host || isIP(host) !== 0) return null;
  let addresses: string[];
  try {
    addresses = await resolveWithin(resolve, host, timeoutMs);
  } catch {
    return null;
  }
  return addresses.some(isBlockedAddress)
    ? 'That address points at a private network. Use the city’s public address.'
    : null;
}
