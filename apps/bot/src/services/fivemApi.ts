import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';
import { isIP } from 'node:net';
import type { Guild, GuildMember } from 'discord.js';
import { env } from '../env';
import { jobCatalogSchema, jobSyncBodySchema } from '@refx/shared';
import { readSnapshot } from '../modules/fivem';
import { storeJobCatalog, storeJobSync, syncUsersEverywhere } from '../modules/jobRoles';
import type { BotContext } from '../framework/context';

/**
 * Whitelist API for the `refx_whitelist` FiveM resource. During
 * `playerConnecting` the resource asks
 *
 *   GET /whitelist/<discordUserId>      Authorization: Bearer <FIVEM_API_KEY>
 *
 * and gets `{ allowed, reason, message?, name? }`. The answer comes from the
 * member cache (falling back to one REST fetch), so the bot token never sits on
 * the game server and checks are near-instant. `GET /status` returns the last
 * poll snapshot and `GET /health` is unauthenticated for uptime checks.
 *
 * The guild whose roles gate the city is pinned by REFX_GUILD_ID. Anything
 * that isn't a clear per-player answer (guild not set or not reachable,
 * Discord having a bad moment) is a 503, which the resource treats as "bot
 * unreachable": new joins follow its fail-open/closed setting and nobody
 * already in the city is dropped.
 *
 * The API is reachable from the internet through the tunnel, so the request
 * handler never throws: the path is parsed by hand, every request runs inside
 * try/catch, failed keys are throttled per client IP and bodies are capped.
 *
 * Only shard 0 listens (a single-community bot runs one shard), and only when
 * FIVEM_API_KEY is set.
 */

type WhitelistReason =
  'whitelist_disabled' | 'allowed' | 'not_member' | 'missing_role' | 'not_configured';

interface WhitelistResult {
  allowed: boolean;
  reason: WhitelistReason;
  message?: string;
  name?: string;
}

type ApiContext = Omit<BotContext, 'fivem'>;

function sha256(value: string): Buffer {
  return createHash('sha256').update(value).digest();
}

/** The Bearer token a request presents ('' for none). */
function bearerToken(req: Pick<IncomingMessage, 'headers'>): string {
  const header = req.headers.authorization ?? '';
  return header.startsWith('Bearer ') ? header.slice('Bearer '.length).trim() : '';
}

/** Constant-time check of a token against the key's hash (hashing first equalises the lengths). */
function tokenMatches(token: string, keyHash: Buffer): boolean {
  return token.length > 0 && timingSafeEqual(sha256(token), keyHash);
}

/** Constant-time bearer check. */
export function authorized(req: Pick<IncomingMessage, 'headers'>, key: string): boolean {
  return tokenMatches(bearerToken(req), sha256(key));
}

/** Write a JSON answer, quietly doing nothing when one has already gone out. */
function send(res: ServerResponse, status: number, body: unknown): void {
  if (res.headersSent || res.writableEnded) return;
  try {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(body));
  } catch {
    res.destroy();
  }
}

/**
 * The path part of a raw request-target, or null when it isn't a plain
 * origin-form path. Deliberately not `new URL()`: a target like `//x:99999/`
 * makes the URL parser throw, and anything starting `//` would be read as a
 * host.
 */
export function requestPath(raw: string | undefined): string | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 2048) return null;
  const path = raw.split(/[?#]/, 1)[0] ?? '';
  return path.startsWith('/') ? path : null;
}

export type GuildLookup =
  | { kind: 'ok'; guild: Guild }
  /** REFX_GUILD_ID isn't set: there's no city guild to check against. */
  | { kind: 'not_configured' }
  /** The configured guild isn't in the bot's cache (bot removed, or not ready). */
  | { kind: 'unavailable' };

/**
 * The guild whose roles gate the city: exactly REFX_GUILD_ID. There's no
 * "first guild with the whitelist on" fallback any more, since that let any
 * server the bot sits in decide who gets into the city.
 */
export function resolveGuild(
  ctx: Pick<ApiContext, 'client'>,
  guildId: string | undefined,
): GuildLookup {
  const id = guildId?.trim();
  if (!id) return { kind: 'not_configured' };
  const guild = ctx.client.guilds.cache.get(id);
  return guild ? { kind: 'ok', guild } : { kind: 'unavailable' };
}

/** Discord's "this person isn't here" codes: Unknown Member, Unknown User. */
const NOT_A_MEMBER_CODES = new Set([10007, 10013]);

/** True only for Discord's definitive "not a member" answers. */
export function isUnknownMemberError(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code;
  return typeof code === 'number' && NOT_A_MEMBER_CODES.has(code);
}

/** Discord couldn't give a clear answer (5xx, network, timeout). Not the player's fault. */
export class WhitelistLookupError extends Error {
  constructor(cause: unknown) {
    super('Discord member lookup failed', { cause });
    this.name = 'WhitelistLookupError';
  }
}

export async function checkWhitelist(
  ctx: Pick<ApiContext, 'config'>,
  guild: Guild,
  userId: string,
): Promise<WhitelistResult> {
  const enabled = await ctx.config.isEnabled(guild.id, 'FIVEM');
  const config = await ctx.config.getConfig(guild.id, 'FIVEM');
  if (!enabled || !config.whitelistEnabled) return { allowed: true, reason: 'whitelist_disabled' };
  if (config.whitelistRoleIds.length === 0) {
    // Fail closed: an enabled whitelist with no roles would otherwise admit everyone.
    return { allowed: false, reason: 'not_configured', message: config.whitelistDeniedMessage };
  }

  let member: GuildMember | null = guild.members.cache.get(userId) ?? null;
  if (!member) {
    try {
      member = await guild.members.fetch(userId);
    } catch (err) {
      // Only Discord saying "no such member" means not_member. Anything else
      // (an outage, a timeout) must not read as "not whitelisted", or the
      // resource's recheck would kick people who are still members.
      if (!isUnknownMemberError(err)) throw new WhitelistLookupError(err);
      member = null;
    }
  }
  if (!member)
    return { allowed: false, reason: 'not_member', message: config.whitelistDeniedMessage };

  const allowed = config.whitelistRoleIds.some((roleId) => member.roles.cache.has(roleId));
  return allowed
    ? { allowed: true, reason: 'allowed', name: member.displayName }
    : {
        allowed: false,
        reason: 'missing_role',
        message: config.whitelistDeniedMessage,
        name: member.displayName,
      };
}

const BODY_MAX_BYTES = 1024 * 1024;

function readBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > BODY_MAX_BYTES) {
        reject(new Error('too_large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new Error('bad_json'));
      }
    });
    req.on('error', reject);
  });
}

/** Simple global limit for the job sync routes (the game is the only caller). */
const syncWindow: number[] = [];
function syncRateLimited(): boolean {
  const now = Date.now();
  while (syncWindow.length > 0 && now - (syncWindow[0] ?? 0) > 60_000) syncWindow.shift();
  if (syncWindow.length >= 600) return true;
  syncWindow.push(now);
  return false;
}

export interface AuthThrottleOptions {
  /** Wrong keys inside the sliding window before a client (or one of its keys) is blocked. */
  limit?: number;
  /** Sliding window the failures are counted over. */
  windowMs?: number;
  /** How long a block lasts. Each further wrong key after it renews the block. */
  blockMs?: number;
  /** A client whose key was right this recently is "known good"... */
  trustMs?: number;
  /** ...and is only blocked after this many different wrong keys in the window. */
  trustedLimit?: number;
  /** Bound on the number of clients tracked (each map). */
  maxTracked?: number;
  now?: () => number;
}

interface KeyFailures {
  /** Times of this key's recent failures, oldest first, at most `limit`. */
  times: number[];
  /** This key is answered 429 without being checked until then. */
  blockedUntil: number;
}

interface ClientFailures {
  /** Wrong keys this client sent recently, by fingerprint (oldest first). */
  keys: Map<string, KeyFailures>;
  /** Every key from this client is answered 429 until then (it's guessing). */
  blockedUntil: number;
}

/**
 * A short, non-reversible tag for a presented key, so failures can be told
 * apart per key without keeping the key. Only ever held in memory.
 */
export function keyFingerprint(token: string): string {
  return sha256(token).toString('hex').slice(0, 16);
}

/**
 * Per-client throttle on wrong keys, so the key can't be guessed through the
 * tunnel, without a stale key locking the game server out of the whitelist.
 *
 * Failures are tracked per client (IP) AND per presented key (a hash
 * fingerprint of it), over a sliding window:
 *
 *   - Guessing means many DIFFERENT wrong keys. When a client sends `limit`
 *     different wrong keys inside the window, every key from it gets 429 (its
 *     key isn't even checked) for a short block, and each further new wrong
 *     key after the block renews it.
 *   - One wrong key sent over and over (a resource whose server.cfg convar
 *     still has the old FIVEM_API_KEY) can't guess anything. After `limit`
 *     failures that key alone is answered 429, so it's still throttled, but
 *     the same server's other resources, using the right key, carry on.
 *
 * A right key clears that key's record and marks the client known good for a
 * while, which raises its different-keys limit; it never wipes the record of
 * another key, so an old-key resource next to a working one stays throttled.
 * Both maps are bounded.
 */
export class AuthThrottle {
  private readonly failures = new Map<string, ClientFailures>();
  /** Last successful auth per client, in insertion (≈ recency) order. */
  private readonly trusted = new Map<string, number>();
  private readonly limit: number;
  private readonly windowMs: number;
  private readonly blockMs: number;
  private readonly trustMs: number;
  private readonly trustedLimit: number;
  private readonly maxTracked: number;
  private readonly now: () => number;

  constructor(opts: AuthThrottleOptions = {}) {
    this.limit = Math.max(1, opts.limit ?? 20);
    this.windowMs = opts.windowMs ?? 10 * 60_000;
    this.blockMs = opts.blockMs ?? 60_000;
    this.trustMs = opts.trustMs ?? 15 * 60_000;
    this.trustedLimit = Math.max(this.limit, opts.trustedLimit ?? this.limit * 5);
    this.maxTracked = Math.max(1, opts.maxTracked ?? 10_000);
    this.now = opts.now ?? Date.now;
  }

  /** Should this request be refused before its key is checked? */
  blocked(client: string, fingerprint = ''): boolean {
    const entry = this.failures.get(client);
    if (!entry) return false;
    const now = this.now();
    if (entry.blockedUntil > now) return true;
    const key = entry.keys.get(fingerprint);
    return key !== undefined && key.blockedUntil > now;
  }

  /** A wrong key (identified by its fingerprint) from this client. */
  fail(client: string, fingerprint = ''): void {
    const now = this.now();
    let entry = this.failures.get(client);
    if (!entry) {
      if (this.failures.size >= this.maxTracked) this.evictFailures(now);
      entry = { keys: new Map(), blockedUntil: 0 };
      this.failures.set(client, entry);
    }

    // This key: blocked after `limit` failures in the window.
    let key = entry.keys.get(fingerprint);
    if (!key) {
      // A client that sent this many different keys is blocked anyway.
      if (entry.keys.size >= this.trustedLimit) {
        const oldest = entry.keys.keys().next().value;
        if (oldest !== undefined) entry.keys.delete(oldest);
      }
      key = { times: [], blockedUntil: 0 };
      entry.keys.set(fingerprint, key);
    }
    key.times = key.times.filter((at) => now - at <= this.windowMs);
    key.times.push(now);
    if (key.times.length > this.limit) key.times.splice(0, key.times.length - this.limit);
    if (key.times.length >= this.limit) key.blockedUntil = now + this.blockMs;

    // The client: blocked after too many different wrong keys in the window.
    for (const [fp, other] of entry.keys) {
      const last = other.times[other.times.length - 1] ?? 0;
      if (other.blockedUntil <= now && now - last > this.windowMs) entry.keys.delete(fp);
    }
    const threshold = this.isTrusted(client, now) ? this.trustedLimit : this.limit;
    if (entry.keys.size >= threshold) entry.blockedUntil = now + this.blockMs;
  }

  /**
   * A right key: forget that key's failures and remember the client as known
   * good. Other keys' failures from the same client are kept.
   */
  succeed(client: string, fingerprint = ''): void {
    const entry = this.failures.get(client);
    if (entry) {
      entry.keys.delete(fingerprint);
      if (entry.keys.size === 0 && entry.blockedUntil <= this.now()) this.failures.delete(client);
    }
    this.trusted.delete(client);
    if (this.trusted.size >= this.maxTracked) {
      const oldest = this.trusted.keys().next().value;
      if (oldest !== undefined) this.trusted.delete(oldest);
    }
    this.trusted.set(client, this.now());
  }

  private isTrusted(client: string, now: number): boolean {
    const at = this.trusted.get(client);
    if (at === undefined) return false;
    if (now - at <= this.trustMs) return true;
    this.trusted.delete(client);
    return false;
  }

  private evictFailures(now: number): void {
    for (const [client, entry] of this.failures) {
      if (entry.blockedUntil > now) continue;
      const active = [...entry.keys.values()].some(
        (key) =>
          key.blockedUntil > now || now - (key.times[key.times.length - 1] ?? 0) <= this.windowMs,
      );
      if (!active) this.failures.delete(client);
    }
    // Still full: forget the oldest (Maps iterate in insertion order).
    if (this.failures.size >= this.maxTracked) {
      const oldest = this.failures.keys().next().value;
      if (oldest !== undefined) this.failures.delete(oldest);
    }
  }
}

/**
 * Who is calling. Behind the Cloudflare Tunnel every socket comes from
 * cloudflared, so CF-Connecting-IP (set by Cloudflare, which overwrites any
 * client copy) is the real client. The port is only bound to 127.0.0.1, so
 * only something already on the box could forge it.
 */
export function clientKey(req: Pick<IncomingMessage, 'headers' | 'socket'>): string {
  const header = req.headers['cf-connecting-ip'];
  const value = (Array.isArray(header) ? header[0] : header)?.trim() ?? '';
  if (value && isIP(value) !== 0) return value;
  return req.socket.remoteAddress ?? 'unknown';
}

/**
 * Game Job Roles routes (same Bearer key):
 *   POST /v1/jobs/sync     { discordId, linked, jobs, at } or { users: [...] }
 *   POST /v1/jobs/catalog  { departments: [...] }
 */
async function handleJobRoutes(
  ctx: ApiContext,
  req: IncomingMessage,
  res: ServerResponse,
  path: string,
): Promise<void> {
  if (syncRateLimited()) return send(res, 429, { error: 'rate_limited' });
  const declared = Number(req.headers['content-length'] ?? 0);
  if (Number.isFinite(declared) && declared > BODY_MAX_BYTES) {
    // Answer first, then drop the connection without reading the body.
    res.once('finish', () => req.destroy());
    send(res, 413, { error: 'too_large' });
    return;
  }
  let body: unknown;
  try {
    body = await readBody(req);
  } catch (err) {
    const tooLarge = err instanceof Error && err.message === 'too_large';
    return send(res, tooLarge ? 413 : 400, { error: tooLarge ? 'too_large' : 'bad_json' });
  }
  if (path === '/v1/jobs/catalog') {
    const parsed = jobCatalogSchema.safeParse(body);
    if (!parsed.success)
      return send(res, 400, { error: 'invalid', issues: parsed.error.issues.slice(0, 5) });
    await storeJobCatalog(parsed.data);
    return send(res, 200, { ok: true, departments: parsed.data.departments.length });
  }
  const parsed = jobSyncBodySchema.safeParse(body);
  if (!parsed.success)
    return send(res, 400, { error: 'invalid', issues: parsed.error.issues.slice(0, 5) });
  const changed = await storeJobSync(parsed.data);
  // Answer now; roles are updated in the background.
  send(res, 202, { ok: true, received: parsed.data.length, changed: changed.length });
  if (changed.length > 0) {
    void syncUsersEverywhere(ctx.client, ctx, changed).catch((err: unknown) =>
      ctx.logger.warn({ err }, 'Job role sync failed'),
    );
  }
}

async function handleReadRoutes(
  ctx: ApiContext,
  res: ServerResponse,
  path: string,
  guildId: string | undefined,
): Promise<void> {
  const whitelist = path.match(/^\/whitelist\/(\d{17,20})$/);
  if (whitelist?.[1]) {
    const lookup = resolveGuild(ctx, guildId);
    if (lookup.kind !== 'ok') {
      // Never "allowed": with no city guild there's nothing to check against.
      return send(res, 503, {
        error: lookup.kind === 'not_configured' ? 'guild_not_configured' : 'guild_unavailable',
      });
    }
    try {
      return send(res, 200, await checkWhitelist(ctx, lookup.guild, whitelist[1]));
    } catch (err) {
      if (!(err instanceof WhitelistLookupError)) throw err;
      ctx.logger.warn({ err: err.cause, userId: whitelist[1] }, 'Whitelist member lookup failed');
      return send(res, 503, { error: 'discord_unavailable' });
    }
  }
  if (path === '/status') {
    const lookup = resolveGuild(ctx, guildId);
    if (lookup.kind !== 'ok') return send(res, 404, { error: 'no_guild' });
    return send(res, 200, (await readSnapshot(ctx, lookup.guild.id)) ?? { online: false });
  }
  return send(res, 404, { error: 'not_found' });
}

export interface FivemApiOptions {
  /** The city guild (REFX_GUILD_ID). */
  guildId: string | undefined;
  throttle?: AuthThrottle;
}

/** The request listener, split out so tests can drive it on a throwaway port. */
export function createFivemApiListener(
  ctx: ApiContext,
  key: string,
  opts: FivemApiOptions,
): (req: IncomingMessage, res: ServerResponse) => void {
  const throttle = opts.throttle ?? new AuthThrottle();
  const keyHash = sha256(key);
  const fail = (err: unknown, path: string | null, res: ServerResponse) => {
    ctx.logger.error({ err, path }, 'FiveM API request failed');
    send(res, 500, { error: 'internal' });
  };

  return (req, res) => {
    let path: string | null = null;
    try {
      path = requestPath(req.url);
      if (!path) return send(res, 400, { error: 'bad_request' });
      const jobRoute = path === '/v1/jobs/sync' || path === '/v1/jobs/catalog';
      if (req.method !== (jobRoute ? 'POST' : 'GET')) {
        return send(res, 405, { error: 'method_not_allowed' });
      }
      if (path === '/health') return send(res, 200, { ok: true });

      // Throttled per client and per presented key (AuthThrottle): a resource
      // still sending an old key is held back without blocking the right one.
      const client = clientKey(req);
      const token = bearerToken(req);
      const fingerprint = keyFingerprint(token);
      if (throttle.blocked(client, fingerprint)) {
        return send(res, 429, { error: 'too_many_failures' });
      }
      if (!tokenMatches(token, keyHash)) {
        throttle.fail(client, fingerprint);
        return send(res, 401, { error: 'unauthorized' });
      }
      throttle.succeed(client, fingerprint);

      const route = path;
      const work = jobRoute
        ? handleJobRoutes(ctx, req, res, route)
        : handleReadRoutes(ctx, res, route, opts.guildId);
      void work.catch((err: unknown) => fail(err, route, res));
    } catch (err) {
      fail(err, path, res);
    }
  };
}

/** Start the API. Returns a stopper, or null when disabled. */
export function startFivemApi(ctx: ApiContext, shardId: number): (() => Promise<void>) | null {
  const key = env.FIVEM_API_KEY;
  if (!key || shardId !== 0) return null;

  if (!env.REFX_GUILD_ID?.trim()) {
    ctx.logger.error(
      'REFX_GUILD_ID is not set: the FiveM whitelist refuses new joins until it is (job sync still works).',
    );
  }

  const server = createServer(createFivemApiListener(ctx, key, { guildId: env.REFX_GUILD_ID }));
  // Slow-drip clients shouldn't hold sockets open for Node's 5-minute default.
  server.headersTimeout = 15_000;
  server.requestTimeout = 30_000;

  server.on('error', (err) =>
    ctx.logger.error({ err, port: env.FIVEM_API_PORT }, 'FiveM API server error'),
  );
  server.listen(env.FIVEM_API_PORT, env.FIVEM_API_HOST, () =>
    ctx.logger.info(
      { host: env.FIVEM_API_HOST, port: env.FIVEM_API_PORT },
      'FiveM whitelist API listening',
    ),
  );

  return () =>
    new Promise<void>((resolve) => {
      server.close(() => resolve());
    });
}
