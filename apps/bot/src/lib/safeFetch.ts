import { lookup as dnsLookup } from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import type { Readable } from 'node:stream';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';

/**
 * SSRF guard for fetching user-supplied URLs (welcome-card backgrounds, RSS
 * feeds, $(customapi), $(mastodon), !filesay). The bot runs inside the private
 * network, so a naive fetch of an operator- or user-provided URL could reach
 * internal services or cloud metadata. Every fetch here:
 *
 * - only allows http(s);
 * - resolves the host once and refuses if ANY address is private/reserved;
 * - connects to exactly the address it checked (the socket's DNS lookup is
 *   pinned), so a DNS-rebinding host can't answer "public" to our check and
 *   "internal" to the real connection;
 * - keeps one deadline over the whole request, body included, so a server that
 *   trickles a byte every few seconds can't hold a job open forever;
 * - counts body bytes as they stream in (after decompression) and aborts the
 *   moment the cap is passed, so a huge response never sits in memory;
 * - refuses redirects unless the caller allows some, and then re-checks every
 *   hop exactly like the first URL.
 */

// ── Address checks ──────────────────────────────────────────────────────────

function parseIpv4(ip: string): [number, number, number, number] | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  const nums = parts.map((part) => (/^\d{1,3}$/.test(part) ? Number(part) : -1));
  if (nums.some((n) => n < 0 || n > 255)) return null;
  return nums as [number, number, number, number];
}

function isPrivateIpv4(ip: string): boolean {
  const parsed = parseIpv4(ip);
  if (!parsed) return true; // can't read it: treat as unsafe
  const [a, b, c] = parsed;
  return (
    a === 0 || // "this network"
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) || // CGNAT
    (a === 169 && b === 254) || // link-local + cloud metadata (169.254.169.254)
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 0 && (c === 0 || c === 2)) || // IETF protocol + TEST-NET-1
    (a === 192 && b === 88 && c === 99) || // 6to4 relay
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) || // benchmarking
    (a === 198 && b === 51 && c === 100) || // TEST-NET-2
    (a === 203 && b === 0 && c === 113) || // TEST-NET-3
    a >= 224 // multicast, reserved, broadcast
  );
}

/** An IPv6 address as eight 16-bit words, or null if it isn't one. */
function parseIpv6(ip: string): number[] | null {
  let text =
    ip
      .toLowerCase()
      .replace(/^\[|\]$/g, '')
      .split('%')[0] ?? '';
  // A dotted IPv4 tail ("::ffff:10.0.0.1") becomes the last two words.
  const tail: number[] = [];
  const lastColon = text.lastIndexOf(':');
  if (lastColon >= 0 && text.slice(lastColon + 1).includes('.')) {
    const v4 = parseIpv4(text.slice(lastColon + 1));
    if (!v4) return null;
    tail.push((v4[0] << 8) | v4[1], (v4[2] << 8) | v4[3]);
    text = text.slice(0, lastColon + 1);
    if (!text.endsWith('::')) text = text.slice(0, -1);
  }
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const toWords = (part: string | undefined): number[] | null => {
    if (!part) return [];
    const words = part.split(':').map((w) => (/^[0-9a-f]{1,4}$/.test(w) ? parseInt(w, 16) : -1));
    return words.some((w) => w < 0) ? null : words;
  };
  const head = toWords(halves[0]);
  const rest = halves.length === 2 ? toWords(halves[1]) : [];
  if (!head || !rest) return null;
  const known = head.length + rest.length + tail.length;
  if (halves.length === 2) {
    if (known > 7) return null;
    return [...head, ...new Array<number>(8 - known).fill(0), ...rest, ...tail];
  }
  return known === 8 ? [...head, ...tail] : null;
}

function isPrivateIpv6(ip: string): boolean {
  const w = parseIpv6(ip);
  if (!w) return true;
  const [w0 = 0, w1 = 0, w2 = 0, w3 = 0, w4 = 0, w5 = 0, w6 = 0, w7 = 0] = w;
  const firstFiveZero = w0 === 0 && w1 === 0 && w2 === 0 && w3 === 0 && w4 === 0;
  // IPv4-mapped (::ffff:a.b.c.d): judge the IPv4 address inside.
  if (firstFiveZero && w5 === 0xffff) {
    return isPrivateIpv4(`${w6 >> 8}.${w6 & 0xff}.${w7 >> 8}.${w7 & 0xff}`);
  }
  // Only global unicast (2000::/3) is reachable on the public internet; that
  // alone rules out ::, ::1, IPv4-compatible ::a.b.c.d, NAT64 64:ff9b::/96,
  // discard 100::/64, ULA fc00::/7, link-local fe80::/10 and multicast ff00::/8.
  if ((w0 & 0xe000) !== 0x2000) return true;
  if (w0 === 0x2001 && w1 < 0x0200) return true; // IETF protocol space incl. Teredo
  if (w0 === 0x2001 && w1 === 0x0db8) return true; // documentation
  if (w0 === 0x2002) return true; // 6to4 can wrap a private IPv4 address
  return false;
}

/** Whether an address is loopback, private, link-local or otherwise not public. */
export function isPrivateAddress(ip: string): boolean {
  const bare = ip.replace(/^\[|\]$/g, '');
  const version = isIP(bare);
  if (version === 4) return isPrivateIpv4(bare);
  if (version === 6) return isPrivateIpv6(bare);
  return true;
}

// ── Fetching ────────────────────────────────────────────────────────────────

export interface SafeFetchOptions {
  /** Body cap in bytes, after decompression. */
  maxBytes?: number;
  /** One deadline for the whole fetch: DNS, connect, headers and body. */
  timeoutMs?: number;
  headers?: Record<string, string>;
  /** How many redirects to follow (each one re-checked). Default 0: refuse. */
  maxRedirects?: number;
}

interface ResolvedAddress {
  address: string;
  family: 4 | 6;
}

/** How addresses are found and judged. Swappable only so tests can use loopback. */
export interface AddressPolicy {
  resolve(host: string): Promise<ResolvedAddress[]>;
  isBlocked(address: string): boolean;
}

const DEFAULT_POLICY: AddressPolicy = {
  async resolve(host) {
    const entries = await dnsLookup(host, { all: true, verbatim: true });
    return entries.map((e) => ({ address: e.address, family: e.family === 6 ? 6 : 4 }));
  },
  isBlocked: isPrivateAddress,
};

function withDeadline<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(new Error('Request timed out'));
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(new Error('Request timed out'));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (err: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(err instanceof Error ? err : new Error(String(err)));
      },
    );
  });
}

function checkUrl(raw: string | URL): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('Invalid URL');
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('Only http(s) URLs are allowed');
  }
  return url;
}

/** Resolve once and require every address to be public; returns the one to dial. */
async function resolvePublic(
  host: string,
  policy: AddressPolicy,
  signal: AbortSignal,
): Promise<ResolvedAddress> {
  const bare = host.replace(/^\[|\]$/g, '');
  const version = isIP(bare);
  const addresses: ResolvedAddress[] = version
    ? [{ address: bare, family: version === 6 ? 6 : 4 }]
    : await withDeadline(policy.resolve(bare), signal);
  const first = addresses[0];
  if (!first) throw new Error('Host did not resolve');
  for (const { address } of addresses) {
    if (policy.isBlocked(address)) throw new Error('Refusing to fetch a private/reserved address');
  }
  return first;
}

/** A socket lookup that can only ever answer with the address we already checked. */
function pinnedLookup(target: ResolvedAddress): LookupFunction {
  return ((
    _hostname: string,
    options: { all?: boolean },
    callback: (...args: unknown[]) => void,
  ) => {
    if (options?.all) callback(null, [{ address: target.address, family: target.family }]);
    else callback(null, target.address, target.family);
  }) as unknown as LookupFunction;
}

type HopResult = { kind: 'body'; body: Buffer } | { kind: 'redirect'; location: string };

function requestOnce(
  url: URL,
  target: ResolvedAddress,
  headers: Record<string, string>,
  maxBytes: number,
  signal: AbortSignal,
): Promise<HopResult> {
  return new Promise<HopResult>((resolve, reject) => {
    let settled = false;
    let response: http.IncomingMessage | null = null;
    let decoder: Readable | null = null;
    const finish = (err: Error | null, result?: HopResult) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', onAbort);
      if (err) {
        decoder?.destroy();
        response?.destroy();
        req.destroy();
        reject(err);
      } else if (result) {
        resolve(result);
      }
    };
    const onAbort = () => finish(new Error('Request timed out'));

    const client = url.protocol === 'https:' ? https : http;
    const req = client.request(
      {
        protocol: url.protocol,
        // The original name, so the Host header, TLS SNI and certificate check
        // all use it; only the socket's address lookup is pinned.
        hostname: url.hostname.replace(/^\[|\]$/g, ''),
        port: url.port || undefined,
        path: `${url.pathname}${url.search}`,
        method: 'GET',
        headers: { 'Accept-Encoding': 'gzip, deflate, br', ...headers },
        lookup: pinnedLookup(target),
        agent: false,
      },
      (res) => {
        response = res;
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400 && res.headers.location) {
          res.resume();
          finish(null, { kind: 'redirect', location: res.headers.location });
          req.destroy();
          return;
        }
        if (status < 200 || status >= 300) {
          finish(new Error(`Fetch failed (${status})`));
          return;
        }
        const declared = Number(res.headers['content-length']);
        if (Number.isFinite(declared) && declared > maxBytes) {
          finish(new Error('Response exceeds size limit'));
          return;
        }
        const encoding = String(res.headers['content-encoding'] ?? 'identity')
          .trim()
          .toLowerCase();
        let stream: Readable = res;
        if (encoding === 'gzip' || encoding === 'x-gzip') stream = res.pipe(createGunzip());
        else if (encoding === 'deflate') stream = res.pipe(createInflate());
        else if (encoding === 'br') stream = res.pipe(createBrotliDecompress());
        else if (encoding !== 'identity' && encoding !== '') {
          finish(new Error('Unsupported response encoding'));
          return;
        }
        if (stream !== res) {
          decoder = stream;
          res.on('error', (err) => finish(err));
        }
        // Count decompressed bytes so a small gzip bomb can't inflate past the cap.
        const chunks: Buffer[] = [];
        let total = 0;
        stream.on('data', (chunk: Buffer) => {
          total += chunk.byteLength;
          if (total > maxBytes) finish(new Error('Response exceeds size limit'));
          else chunks.push(chunk);
        });
        stream.on('end', () => finish(null, { kind: 'body', body: Buffer.concat(chunks, total) }));
        stream.on('error', (err) => finish(err));
        res.on('aborted', () => finish(new Error('Response was cut off')));
      },
    );
    req.on('error', (err) => finish(err));
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
    req.end();
  });
}

/**
 * The guarded fetch behind every helper here. Exported with its policy only
 * so tests can point it at a local server; callers use the helpers below.
 */
export async function fetchBody(
  rawUrl: string,
  opts: SafeFetchOptions & { maxBytes: number; timeoutMs: number },
  policy: AddressPolicy = DEFAULT_POLICY,
): Promise<Buffer> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs);
  try {
    let url = checkUrl(rawUrl);
    for (let hop = 0; ; hop++) {
      const target = await resolvePublic(url.hostname, policy, controller.signal);
      const result = await requestOnce(
        url,
        target,
        opts.headers ?? {},
        opts.maxBytes,
        controller.signal,
      );
      if (result.kind === 'body') return result.body;
      if (hop >= (opts.maxRedirects ?? 0)) throw new Error('Too many redirects');
      // Each hop goes through the same scheme and address checks as the first.
      url = checkUrl(new URL(result.location, url));
    }
  } finally {
    clearTimeout(timer);
  }
}

/** Fetch a user-supplied URL into a Buffer with SSRF protection. Throws on any violation. */
export async function safeFetchBuffer(
  rawUrl: string,
  opts: SafeFetchOptions = {},
): Promise<Buffer> {
  const { maxBytes = 8 * 1024 * 1024, timeoutMs = 5000 } = opts;
  return fetchBody(rawUrl, { ...opts, maxBytes, timeoutMs });
}

/**
 * Fetch a user-supplied URL as text with the same SSRF protection. Used for
 * RSS feeds, $(customapi) and !filesay. Caps the body size while it streams.
 */
export async function safeFetchText(rawUrl: string, opts: SafeFetchOptions = {}): Promise<string> {
  const { maxBytes = 4 * 1024 * 1024, timeoutMs = 8000 } = opts;
  const body = await fetchBody(rawUrl, { ...opts, maxBytes, timeoutMs });
  return body.toString('utf8');
}
