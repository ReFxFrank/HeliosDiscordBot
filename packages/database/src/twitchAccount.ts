import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';

/**
 * Twitch accounts this instance acts as (the chat bot's account), shared by
 * the dashboard (which connects them through OAuth) and the bot (which uses
 * and refreshes them). Tokens are stored AES-256-GCM encrypted with a key
 * derived from TWITCH_CLIENT_SECRET, so a database dump alone can't use them.
 */

export const TWITCH_BOT_ACCOUNT_ID = 'bot';

export interface TwitchAccountTokens {
  id: string;
  twitchUserId: string;
  login: string;
  displayName: string;
  accessToken: string;
  refreshToken: string;
  scopes: string[];
  expiresAt: Date;
  connectedBy: string;
  /** The server that connected a broadcaster account (null: from before this was recorded). */
  guildId: string | null;
  updatedAt: Date;
}

function key(): Buffer {
  const secret = process.env.TWITCH_CLIENT_SECRET;
  if (!secret) throw new Error('TWITCH_CLIENT_SECRET is not set');
  return createHash('sha256').update(`twitch-account-tokens:${secret}`).digest();
}

export function encryptTwitchToken(plain: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return [
    'v1',
    iv.toString('base64'),
    cipher.getAuthTag().toString('base64'),
    data.toString('base64'),
  ].join(':');
}

export function decryptTwitchToken(stored: string): string | null {
  const [version, iv, tag, data] = stored.split(':');
  if (version !== 'v1' || !iv || !tag || !data) return null;
  try {
    const decipher = createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64'));
    decipher.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString(
      'utf8',
    );
  } catch {
    // Wrong key (the client secret changed) or tampered: treat as disconnected.
    return null;
  }
}

export async function getTwitchAccount(
  db: PrismaClient,
  id: string,
): Promise<TwitchAccountTokens | null> {
  const row = await db.twitchAccount.findUnique({ where: { id } });
  if (!row) return null;
  const accessToken = decryptTwitchToken(row.accessToken);
  const refreshToken = decryptTwitchToken(row.refreshToken);
  if (!accessToken || !refreshToken) return null;
  return { ...row, accessToken, refreshToken };
}

export async function saveTwitchAccount(
  db: PrismaClient,
  account: Omit<TwitchAccountTokens, 'updatedAt' | 'guildId'> & { guildId?: string | null },
): Promise<void> {
  const data = {
    twitchUserId: account.twitchUserId,
    login: account.login,
    displayName: account.displayName,
    accessToken: encryptTwitchToken(account.accessToken),
    refreshToken: encryptTwitchToken(account.refreshToken),
    scopes: account.scopes,
    expiresAt: account.expiresAt,
    connectedBy: account.connectedBy,
    // Left out, a reconnect keeps the server the account is already bound to.
    ...(account.guildId !== undefined ? { guildId: account.guildId } : {}),
  };
  await db.twitchAccount.upsert({
    where: { id: account.id },
    create: { id: account.id, ...data },
    update: data,
  });
}

interface TokenResponse {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  scope?: string[];
}

/** Exchange or refresh at Twitch's token endpoint. */
export async function twitchTokenRequest(
  params: Record<string, string>,
): Promise<TokenResponse | { error: string }> {
  const clientId = process.env.TWITCH_CLIENT_ID;
  const clientSecret = process.env.TWITCH_CLIENT_SECRET;
  if (!clientId || !clientSecret) return { error: 'Twitch app credentials are not set' };
  try {
    const res = await fetch('https://id.twitch.tv/oauth2/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, ...params }),
      signal: AbortSignal.timeout(15_000),
    });
    const json = (await res.json().catch(() => ({}))) as Partial<TokenResponse> & {
      message?: string;
    };
    if (!res.ok || !json.access_token || !json.refresh_token) {
      return { error: json.message ?? `Twitch answered ${res.status}` };
    }
    return json as TokenResponse;
  } catch (err) {
    return { error: err instanceof Error ? err.message : 'Twitch could not be reached' };
  }
}

const refreshing = new Map<string, Promise<TwitchAccountTokens | null>>();

/**
 * Refresh an account's tokens and store them. Returns null when Twitch refuses
 * (the account revoked access, or the password changed): it must be
 * reconnected on the dashboard. Concurrent callers share one refresh.
 *
 * The token request takes a moment, and the row can change meanwhile: a
 * disconnect deletes it, a reconnect stores a new grant, the bot binds it to
 * its server. So only the token fields are written, and only onto the very
 * grant that was refreshed (matched by its stored refresh token): a deleted
 * row stays deleted, and a newer grant or binding is never overwritten with
 * values read before the request. The account is read back afterwards, so
 * callers always get what is stored now.
 */
export function refreshTwitchAccount(
  db: PrismaClient,
  id: string,
): Promise<TwitchAccountTokens | null> {
  const pending = refreshing.get(id);
  if (pending) return pending;
  const run = (async () => {
    const row = await db.twitchAccount.findUnique({
      where: { id },
      select: { refreshToken: true, scopes: true },
    });
    const refreshToken = row ? decryptTwitchToken(row.refreshToken) : null;
    if (!row || !refreshToken) return null;
    const result = await twitchTokenRequest({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    });
    if ('error' in result) return null;
    await db.twitchAccount.updateMany({
      // Ciphertext is stable once stored, so this matches only the grant read above.
      where: { id, refreshToken: row.refreshToken },
      data: {
        accessToken: encryptTwitchToken(result.access_token),
        refreshToken: encryptTwitchToken(result.refresh_token),
        scopes: result.scope ?? row.scopes,
        expiresAt: new Date(Date.now() + result.expires_in * 1000),
      },
    });
    // Updated, deleted (null) or replaced by a newer grant: whatever is stored now.
    return getTwitchAccount(db, id);
  })().finally(() => refreshing.delete(id));
  refreshing.set(id, run);
  return run;
}

/** The account with an access token good for at least five more minutes. */
export async function freshTwitchAccount(
  db: PrismaClient,
  id: string,
): Promise<TwitchAccountTokens | null> {
  const account = await getTwitchAccount(db, id);
  if (!account) return null;
  if (account.expiresAt.getTime() - Date.now() > 5 * 60_000) return account;
  return refreshTwitchAccount(db, id);
}

// ── Channel claims ──────────────────────────────────────────────────────────
//
// Each Twitch channel belongs to one server. A server claims it by naming it
// in its Twitch settings (refused while another server has it) and proves it
// by connecting the broadcaster's own account from its dashboard, which binds
// that account to the server. Broadcaster tokens are only ever used or
// disconnected for the server they belong to, never for whoever types the
// same channel name.
//
// Who owns a channel, in order:
//  1. The server the broadcaster's account is bound to, while that binding
//     holds (the bot is still in that server and its Twitch settings are on,
//     or were changed in the last 30 days).
//  2. Otherwise the server that named it first, among servers whose claim
//     holds (same rule). "First" is when the server's current run of saves
//     naming the channel began, from the dashboard audit log; settings saved
//     before that log existed count from when they were created.
// A server the bot has left, or whose Twitch settings have sat switched off
// for 30 days, stops holding its channel, so it can never block a channel
// forever. A binding never moves on its own: only the broadcaster connecting
// again from another server moves their token there.

export const TWITCH_BROADCASTER_ID_PREFIX = 'broadcaster:';

/** Twitch settings left switched off (and untouched) this long stop holding their channel. */
export const TWITCH_CLAIM_IDLE_MS = 30 * 24 * 3_600_000;

/** A channel the way the Twitch settings store it ("twitch.tv/Name" → "name"); null when blank. */
export function twitchChannelLogin(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const login = value
    .trim()
    .toLowerCase()
    .replace(/^(https?:\/\/)?(www\.)?twitch\.tv\//, '')
    .replace(/^@/, '')
    .replace(/[/?#].*$/, '');
  return /^[a-z0-9_]{3,25}$/.test(login) ? login : null;
}

function configChannel(config: unknown): string | null {
  if (!config || typeof config !== 'object' || Array.isArray(config)) return null;
  return twitchChannelLogin((config as Record<string, unknown>).channel);
}

interface TwitchSettingsRow {
  guildId: string;
  channel: string | null;
  enabled: boolean;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Twitch settings of every server the bot is in (rows the bot mirrored and
 * hasn't left). Anyone can save settings for a server of their own without
 * inviting the bot, and that mustn't let them reserve someone else's channel.
 */
async function twitchSettingsRows(db: PrismaClient): Promise<TwitchSettingsRow[]> {
  const rows = await db.guildModuleConfig.findMany({
    where: { module: 'TWITCH_CHAT', guild: { leftAt: null, name: { not: null } } },
    select: { guildId: true, config: true, enabled: true, createdAt: true, updatedAt: true },
  });
  return rows.map((row) => ({
    guildId: row.guildId,
    channel: configChannel(row.config),
    enabled: row.enabled,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }));
}

/**
 * Whether a server's Twitch settings still hold their channel: Twitch is on,
 * or was switched off less than TWITCH_CLAIM_IDLE_MS ago. (The bot also has
 * to be in the server; twitchSettingsRows only returns those.)
 */
export function twitchSettingsHoldClaim(
  row: { enabled: boolean; updatedAt: Date },
  now = Date.now(),
): boolean {
  return row.enabled || now - row.updatedAt.getTime() < TWITCH_CLAIM_IDLE_MS;
}

function holdsClaim(row: TwitchSettingsRow, now: number): boolean {
  return twitchSettingsHoldClaim(row, now);
}

/**
 * Other servers holding a claim on `login`: the bot is in them, their Twitch
 * settings name it, and Twitch is on there (or was switched off recently).
 */
export async function twitchChannelClaimants(
  db: PrismaClient,
  login: string,
  exceptGuildId?: string,
  now = Date.now(),
): Promise<string[]> {
  return (await twitchSettingsRows(db))
    .filter((row) => row.guildId !== exceptGuildId)
    .filter((row) => row.channel === login && holdsClaim(row, now))
    .map((row) => row.guildId);
}

/**
 * When a server's current run of saves naming `login` began, from the
 * dashboard audit log (every settings save records the whole config). Falls
 * back to when its Twitch settings were created, for settings saved before
 * the log or outside the dashboard.
 */
async function namedSince(
  db: PrismaClient,
  guildId: string,
  login: string,
  fallback: Date,
): Promise<number> {
  try {
    const rows = await db.$queryRaw<{ since: Date | null }[]>`
      SELECT min(log."createdAt") AS since
      FROM "DashboardAuditLog" AS log
      WHERE log."guildId" = ${guildId}
        AND log."action" = 'TWITCH_CHAT_CONFIG_UPDATED'
        AND log."after"->>'channel' = ${login}
        AND log."createdAt" > coalesce((
          SELECT max(other."createdAt")
          FROM "DashboardAuditLog" AS other
          WHERE other."guildId" = ${guildId}
            AND other."action" = 'TWITCH_CHAT_CONFIG_UPDATED'
            AND coalesce(other."after"->>'channel', '') <> ${login}
        ), '-infinity'::timestamp)`;
    const since = rows[0]?.since;
    return since ? new Date(since).getTime() : fallback.getTime();
  } catch {
    return fallback.getTime();
  }
}

interface ClaimCandidate {
  guildId: string;
  /** Its settings, when they name the channel and hold the claim. */
  naming: TwitchSettingsRow | null;
}

/** The candidate that named the channel first (servers not naming it yet go last). */
async function firstNamed(
  db: PrismaClient,
  login: string,
  candidates: ClaimCandidate[],
): Promise<ClaimCandidate> {
  if (candidates.length === 1) return candidates[0] as ClaimCandidate;
  const since = new Map<string, number>();
  for (const candidate of candidates) {
    since.set(
      candidate.guildId,
      candidate.naming
        ? await namedSince(db, candidate.guildId, login, candidate.naming.createdAt)
        : Number.POSITIVE_INFINITY,
    );
  }
  const at = (c: ClaimCandidate) => since.get(c.guildId) ?? Number.POSITIVE_INFINITY;
  const sorted = [...candidates].sort(
    (a, b) => at(a) - at(b) || a.guildId.localeCompare(b.guildId),
  );
  return sorted[0] as ClaimCandidate;
}

export interface TwitchChannelOwner {
  guildId: string;
  /** 'binding': the broadcaster connected from it; 'first': it named the channel first. */
  via: 'binding' | 'first';
}

/**
 * The server a channel belongs to (see the rules above), or null when no
 * server holds it. `asking` is a server about to name the channel, enable
 * Twitch with it, or connect its broadcaster: it counts as holding its claim,
 * from now on unless its settings already name the channel.
 */
export async function twitchChannelOwner(
  db: PrismaClient,
  login: string,
  options: { asking?: string; now?: number } = {},
): Promise<TwitchChannelOwner | null> {
  const now = options.now ?? Date.now();
  const { asking } = options;
  const [settings, accounts] = await Promise.all([
    twitchSettingsRows(db),
    db.twitchAccount.findMany({
      where: {
        id: { startsWith: TWITCH_BROADCASTER_ID_PREFIX },
        login: { equals: login, mode: 'insensitive' },
      },
      select: { guildId: true },
    }),
  ]);
  const holding = new Map(
    settings.filter((row) => holdsClaim(row, now)).map((row) => [row.guildId, row]),
  );
  const candidate = (guildId: string): ClaimCandidate => {
    const row = holding.get(guildId);
    return { guildId, naming: row && row.channel === login ? row : null };
  };

  const bound = [
    ...new Set(
      accounts
        .map((account) => account.guildId)
        .filter((id): id is string => id !== null && (id === asking || holding.has(id))),
    ),
  ];
  if (bound.length > 0) {
    // A bound server holds the channel even while it names another one, so a
    // streamer's own connection outranks anyone typing their name. It lets go
    // by disconnecting the broadcaster, or when its claim lapses.
    const owner = await firstNamed(db, login, bound.map(candidate));
    return { guildId: owner.guildId, via: 'binding' };
  }

  const candidates = [...holding.values()]
    .filter((row) => row.channel === login)
    .map((row) => candidate(row.guildId));
  if (asking && !candidates.some((c) => c.guildId === asking)) candidates.push(candidate(asking));
  if (candidates.length === 0) return null;
  return { guildId: (await firstNamed(db, login, candidates)).guildId, via: 'first' };
}

/**
 * Why a server can't name `login` as its channel (or enable Twitch with it, or
 * connect its broadcaster): null when it can. 'bound-elsewhere' when the
 * broadcaster connected from another server, 'claimed' when another server
 * named it first.
 */
export async function twitchChannelTaken(
  db: PrismaClient,
  guildId: string,
  login: string,
): Promise<'bound-elsewhere' | 'claimed' | null> {
  const owner = await twitchChannelOwner(db, login, { asking: guildId });
  if (!owner || owner.guildId === guildId) return null;
  return owner.via === 'binding' ? 'bound-elsewhere' : 'claimed';
}

/**
 * Run `fn` while holding this channel's claim lock, so two servers claiming
 * the same channel at the same moment can't both pass the check: the second
 * waits for the first's write and then sees it. A Postgres transaction-scoped
 * advisory lock, released when `fn` finishes (nothing else is locked; `fn`
 * may write through the ordinary client, and those writes are committed
 * before the lock is let go).
 */
export async function withTwitchChannelLock<T>(
  db: PrismaClient,
  login: string,
  fn: () => Promise<T>,
): Promise<T> {
  const key = `twitch-channel:${login.toLowerCase()}`;
  return db.$transaction(
    async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
      return fn();
    },
    { maxWait: 10_000, timeout: 30_000 },
  );
}

/**
 * Whether a server may use or disconnect a broadcaster account: one bound to
 * it, or (connected before accounts were bound) the one for the channel it
 * names while no other server holds a claim on that channel.
 */
export async function twitchBroadcasterBelongsTo(
  db: PrismaClient,
  account: { guildId: string | null; login: string },
  guildId: string,
  channel: string | null,
): Promise<boolean> {
  if (account.guildId !== null) return account.guildId === guildId;
  if (!channel || account.login.toLowerCase() !== channel) return false;
  return (await twitchChannelClaimants(db, channel, guildId)).length === 0;
}

/**
 * Bind a broadcaster account connected before accounts were bound to the one
 * server that uses it: only while that server is the only one holding a claim
 * on the channel (checked under the channel lock). The bot calls this the
 * first time it uses such an account, so the live connection ends up bound
 * without anyone reconnecting. True when it was bound.
 */
export async function bindUnboundTwitchBroadcaster(
  db: PrismaClient,
  account: { id: string; login: string },
  guildId: string,
): Promise<boolean> {
  const login = account.login.toLowerCase();
  if (!account.id.startsWith(TWITCH_BROADCASTER_ID_PREFIX)) return false;
  return withTwitchChannelLock(db, login, async () => {
    const claimants = await twitchChannelClaimants(db, login);
    if (claimants.length !== 1 || claimants[0] !== guildId) return false;
    const { count } = await db.twitchAccount.updateMany({
      where: {
        id: account.id,
        guildId: null,
        login: { equals: login, mode: 'insensitive' },
      },
      data: { guildId },
    });
    return count > 0;
  });
}

export interface GuildBroadcasterAccount {
  id: string;
  twitchUserId: string;
  login: string;
  displayName: string;
  scopes: string[];
  expiresAt: Date;
  connectedBy: string;
  guildId: string | null;
  updatedAt: Date;
}

/**
 * The broadcaster account connected for a server's channel, if that server may
 * use it (no tokens: for showing and disconnecting it).
 */
export async function guildBroadcasterAccount(
  db: PrismaClient,
  guildId: string,
  channel: string | null,
): Promise<GuildBroadcasterAccount | null> {
  if (!channel) return null;
  const rows = await db.twitchAccount.findMany({
    where: {
      id: { startsWith: TWITCH_BROADCASTER_ID_PREFIX },
      login: { equals: channel, mode: 'insensitive' },
    },
    select: {
      id: true,
      twitchUserId: true,
      login: true,
      displayName: true,
      scopes: true,
      expiresAt: true,
      connectedBy: true,
      guildId: true,
      updatedAt: true,
    },
  });
  for (const row of rows) {
    if (await twitchBroadcasterBelongsTo(db, row, guildId, channel)) return row;
  }
  return null;
}
