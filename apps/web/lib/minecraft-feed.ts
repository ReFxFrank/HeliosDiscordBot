import { z } from 'zod';
import { normalizeMinecraftUuid } from './minecraft-heads';

// UUID and head-URL helpers live in a zod-free module so the client-side
// head component can use them without pulling this schema into the bundle.
export { minecraftHeadUrl, normalizeMinecraftUuid } from './minecraft-heads';

/**
 * The Ribbit Retreat Minecraft server ("Minecraft Mondays", All the Mods 10):
 * the stats feed's contract (v1), and the plain view the home card and the
 * /minecraft page render.
 *
 * Pure: no network, no Node APIs, no environment. Client components may import
 * types and helpers from here; the loader that fetches the feed (and pings the
 * server) lives in ./minecraft-stats and is server-only.
 *
 * The feed (https://map.thesleepyfroggo.com/ribbit/stats.json) is written by a
 * script on the game server about once a minute. It is the only source of
 * player data: nothing here makes any up.
 */

/** The feed version this code reads. Any other version is treated as no feed. */
export const MINECRAFT_FEED_VERSION = 1;
/** The address players type into Minecraft, when the feed doesn't say one. */
export const MINECRAFT_DEFAULT_ADDRESS = 'play.thesleepyfroggo.com';
/** The live BlueMap web map (also the CSP frame-src for /minecraft). */
export const MINECRAFT_MAP_URL = 'https://map.thesleepyfroggo.com';
/**
 * Where the embedded map opens: over spawn and the market. Without a position
 * BlueMap starts so far out that the explored world is a speck. The hash is
 * map:x:y:z:distance:rotation:angle:tilt:ortho:mode.
 */
export const MINECRAFT_MAP_EMBED_URL = `${MINECRAFT_MAP_URL}/#world:-24:70:-50:190:0:0.85:0:0:perspective`;
/** Where to install the modpack. */
export const MINECRAFT_MODPACK_URL =
  'https://www.curseforge.com/minecraft/modpacks/all-the-mods-10';
/** The full public page. */
export const MINECRAFT_PAGE_PATH = '/minecraft';
/** A feed older than this means the server is offline (or its exporter stopped). */
export const MINECRAFT_STALE_AFTER_MS = 3 * 60_000;
/** A feed dated further ahead than this (clock skew allowance) isn't trusted. */
export const MINECRAFT_FUTURE_SKEW_MS = 2 * 60_000;
/** A finished goal stays on show this long after it finished (as in the contract). */
export const MINECRAFT_GOAL_KEEP_MS = 7 * 24 * 60 * 60_000;
/** The playtime leaderboard's length. */
export const MINECRAFT_LEADERBOARD_SIZE = 10;

/** Shown when the feed is missing or doesn't say. */
export const MINECRAFT_SERVER_FALLBACK = {
  name: 'Ribbit Retreat',
  modpack: 'All the Mods 10',
  modpackVersion: '8.8',
  minecraft: '1.21.1',
} as const;

export interface MinecraftRank {
  /** e.g. "tadpole". */
  id: string;
  /** e.g. "Tadpole". */
  name: string;
  /** Playtime (hours) at which this rank starts. */
  minHours: number;
}

/** The frog ranks by playtime, used when the feed doesn't list its own. */
export const MINECRAFT_DEFAULT_RANKS: readonly MinecraftRank[] = Object.freeze([
  { id: 'tadpole', name: 'Tadpole', minHours: 0 },
  { id: 'froglet', name: 'Froglet', minHours: 3 },
  { id: 'frog', name: 'Frog', minHours: 12 },
  { id: 'bullfrog', name: 'Bullfrog', minHours: 40 },
]);

export interface MinecraftPlayer {
  name: string;
  /** Dashed, lowercase; null when missing or not a real UUID (no head then). */
  uuid: string | null;
  /** Rank id ("froglet"), or null when unknown (e.g. names from a ping). */
  rank: string | null;
  /** Rank name ("Froglet"), or null when unknown. */
  rankName: string | null;
  playtimeHours: number | null;
}

export interface MinecraftServerInfo {
  name: string;
  modpack: string;
  modpackVersion: string;
  /** Minecraft version, e.g. "1.21.1". */
  minecraft: string;
  /** Null unless the feed is fresh. */
  uptimeSeconds: number | null;
  /** Null unless the feed is fresh (and the server reported it). */
  tps: number | null;
  /** Null unless the feed is fresh (and the server reported it). */
  mspt: number | null;
  worldDay: number | null;
}

export interface MinecraftGoalReward {
  /** Item id or tag, e.g. "minecraft:diamond"; null if the feed gave only a name. */
  item: string | null;
  itemName: string;
  count: number;
}

export interface MinecraftGoalDonor {
  name: string;
  uuid: string | null;
  amount: number;
}

export interface MinecraftGoal {
  name: string;
  item: string | null;
  /** Readable item name ("Iron Ingot"); worked out from the id when the feed has none. */
  itemName: string;
  target: number;
  progress: number;
  /** 0–100, one decimal, from progress/target (100 once complete). */
  percent: number;
  complete: boolean;
  startedAt: string | null;
  finishedAt: string | null;
  rewards: MinecraftGoalReward[];
  topDonors: MinecraftGoalDonor[];
}

export type MinecraftStatus = 'online' | 'offline';
/**
 * Where the view's status came from: the stats feed (fresh, or stale and so
 * offline), a Server List Ping (feed missing or stale, server answered), or
 * nothing at all.
 */
export type MinecraftSource = 'feed' | 'ping' | 'none';

/** Everything the /minecraft page renders. Plain data, safe to pass to client components. */
export interface MinecraftView {
  status: MinecraftStatus;
  source: MinecraftSource;
  /** What players type into Minecraft (the feed's, else play.thesleepyfroggo.com). */
  address: string;
  server: MinecraftServerInfo;
  /** Who's on now ([] when offline). From a ping, names only (and heads if a valid uuid came). */
  online: MinecraftPlayer[];
  /** Players on now; can exceed online.length after a ping (servers list only a sample). */
  onlineCount: number;
  maxPlayers: number | null;
  /** Top 10 by playtime. Kept from the last feed while the server is offline. */
  leaderboard: MinecraftPlayer[];
  uniquePlayers: number | null;
  /** Rank ladder, lowest first (the feed's, else MINECRAFT_DEFAULT_RANKS). */
  ranks: MinecraftRank[];
  /** The community goal, or null (hide the block). */
  goal: MinecraftGoal | null;
  /** When the feed was written (ISO), or null when there's no usable feed time. */
  generatedAt: string | null;
  /** Seconds since generatedAt (never negative), or null. */
  updatedAgoSeconds: number | null;
  /**
   * True when the leaderboard/goal/unique players come from a feed (fresh or
   * the last one seen). False after a ping-only answer or with no data: show
   * "details unavailable" instead of an empty leaderboard.
   */
  detailsAvailable: boolean;
}

/** What a Server List Ping told us (see ./minecraft-ping). */
export interface MinecraftPingStatus {
  onlineCount: number;
  maxPlayers: number | null;
  /** The server's player sample (often capped at 12, or hidden). */
  sample: { name: string; uuid: string | null }[];
  /** The server's version label, e.g. "1.21.1" (not shown as the modpack). */
  version: string | null;
}

/** The home page card's slice of the view. */
export interface MinecraftCardView {
  /** 'unknown' when the server couldn't be checked in time for this page. */
  status: MinecraftStatus | 'unknown';
  source: MinecraftSource;
  address: string;
  onlineCount: number;
  maxPlayers: number | null;
  /** First few players online, for heads. */
  players: MinecraftPlayer[];
  /** Players online beyond `players` ("+3"). */
  morePlayers: number;
  updatedAgoSeconds: number | null;
}

// ---------------------------------------------------------------------------
// Small validators

/** Minecraft names: Java's [A-Za-z0-9_], plus the "." / "*" some proxies prefix. */
const PLAYER_NAME_RE = /^[A-Za-z0-9_.*]{1,32}$/;
const HOST_LABEL = '[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?';
const ADDRESS_RE = new RegExp(
  `^(?=[^:]{1,253}(?::|$))${HOST_LABEL}(?:\\.${HOST_LABEL})*(?::(\\d{1,5}))?$`,
);
const RANK_ID_RE = /^[A-Za-z0-9_-]{1,32}$/;
/**
 * True when text holds control characters, bidi overrides or Minecraft's §
 * formatting codes, none of which belong in display text.
 */
export function hasUnsafeText(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (
      c < 0x20 ||
      (c >= 0x7f && c <= 0x9f) ||
      c === 0xa7 ||
      (c >= 0x202a && c <= 0x202e) ||
      (c >= 0x2066 && c <= 0x2069)
    ) {
      return true;
    }
  }
  return false;
}
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

/** True for a Minecraft player name as the feed and pings carry them. */
export function isMinecraftName(value: unknown): value is string {
  return typeof value === 'string' && PLAYER_NAME_RE.test(value);
}

/**
 * "host" or "host:port" (a DNS name or IPv4 address, port 1–65535) split
 * into its parts, or null when it isn't one. `port` is null when not given.
 */
export function parseMinecraftAddress(
  value: unknown,
): { host: string; port: number | null } | null {
  if (typeof value !== 'string') return null;
  const match = ADDRESS_RE.exec(value.trim());
  if (!match) return null;
  const host = value.trim().split(':')[0] as string;
  if (match[1] === undefined) return { host, port: null };
  const port = Number(match[1]);
  return port >= 1 && port <= 65_535 ? { host, port } : null;
}

/** Epoch ms for an ISO-8601 timestamp, or null when it isn't one. */
export function parseMinecraftTimestamp(value: unknown): number | null {
  if (typeof value !== 'string' || value.length > 64 || !ISO_RE.test(value)) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

/** "minecraft:iron_ingot" → "Iron Ingot"; "#c:ingots/iron" → "Iron Ingots". */
export function readableItemName(item: string | null | undefined): string | null {
  if (!item) return null;
  const isTag = item.startsWith('#');
  const path = item.replace(/^#/, '').split(':').pop() ?? '';
  const parts = path.split('/').filter(Boolean);
  const words = (isTag ? parts.reverse() : parts.slice(-1)).join(' ').replace(/[_-]+/g, ' ').trim();
  if (!words || hasUnsafeText(words)) return null;
  return words.replace(/\b[a-z]/g, (c) => c.toUpperCase()).slice(0, 80);
}

function titleCase(id: string): string {
  return id.replace(/[_-]+/g, ' ').replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

/** Playtime for display: "45 min", "5.2 h", "128 h". */
export function formatPlaytime(hours: number | null | undefined): string {
  if (hours === null || hours === undefined || !Number.isFinite(hours) || hours < 0) return '–';
  if (hours < 1) return `${Math.round(hours * 60)} min`;
  if (hours < 100) return `${Math.round(hours * 10) / 10} h`;
  return `${Math.round(hours).toLocaleString('en-US')} h`;
}

// ---------------------------------------------------------------------------
// Ranks

function sortedRanks(ranks: readonly MinecraftRank[]): MinecraftRank[] {
  const list = ranks.length ? ranks : MINECRAFT_DEFAULT_RANKS;
  return [...list].sort((a, b) => a.minHours - b.minHours);
}

/**
 * The frog rank for a playtime: the highest rank whose minHours it reaches
 * (Tadpole < 3 h, Froglet 3 h, Frog 12 h, Bullfrog 40 h by default). Missing,
 * negative or non-finite hours count as 0.
 */
export function rankForHours(
  hours: number | null | undefined,
  ranks: readonly MinecraftRank[] = MINECRAFT_DEFAULT_RANKS,
): MinecraftRank {
  const h = typeof hours === 'number' && Number.isFinite(hours) && hours > 0 ? hours : 0;
  const ladder = sortedRanks(ranks);
  let rank = ladder[0] as MinecraftRank;
  for (const r of ladder) if (r.minHours <= h) rank = r;
  return rank;
}

// ---------------------------------------------------------------------------
// The contract (v1), read leniently: a bad field becomes null, a bad list
// entry is dropped, and only a feed that isn't v1 at all is refused.

function orNull<T extends z.ZodTypeAny>(schema: T) {
  return schema
    .nullish()
    .catch(null)
    .transform((v): z.output<T> | null => v ?? null);
}

/** A list where bad entries are dropped (and a missing/garbage list is []). */
function lenientList<T extends z.ZodTypeAny>(item: T, max: number) {
  return z.unknown().transform((value): z.output<T>[] => {
    if (!Array.isArray(value)) return [];
    const out: z.output<T>[] = [];
    for (const entry of value.slice(0, max * 4)) {
      const parsed = item.safeParse(entry);
      if (parsed.success) out.push(parsed.data);
      if (out.length >= max) break;
    }
    return out;
  });
}

const displayText = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((s) => !hasUnsafeText(s));

const count = z.number().int().nonnegative().max(1_000_000_000);
const nonNegative = z.number().finite().nonnegative();
const playerName = z
  .string()
  .trim()
  .refine((s) => PLAYER_NAME_RE.test(s));
const uuidField = z.unknown().transform((v) => normalizeMinecraftUuid(v));
const timestamp = z.string().refine((s) => parseMinecraftTimestamp(s) !== null);

const serverSchema = z.object({
  name: orNull(displayText(64)),
  address: orNull(
    z
      .string()
      .trim()
      .max(260)
      .refine((s) => parseMinecraftAddress(s) !== null),
  ),
  modpack: orNull(displayText(64)),
  modpackVersion: orNull(displayText(32)),
  minecraft: orNull(displayText(32)),
  maxPlayers: orNull(count),
  uptimeSeconds: orNull(nonNegative),
  tps: orNull(nonNegative.max(1000)),
  mspt: orNull(nonNegative),
  worldDay: orNull(count),
});

const EMPTY_SERVER: z.output<typeof serverSchema> = {
  name: null,
  address: null,
  modpack: null,
  modpackVersion: null,
  minecraft: null,
  maxPlayers: null,
  uptimeSeconds: null,
  tps: null,
  mspt: null,
  worldDay: null,
};

const playerSchema = z.object({
  name: playerName,
  uuid: uuidField,
  rank: orNull(
    z
      .string()
      .regex(RANK_ID_RE)
      .transform((s) => s.toLowerCase()),
  ),
  rankName: orNull(displayText(32)),
  playtimeHours: orNull(nonNegative),
});

const rankSchema = z.object({
  id: z
    .string()
    .regex(RANK_ID_RE)
    .transform((s) => s.toLowerCase()),
  name: displayText(32),
  minHours: nonNegative,
});

const rewardSchema = z
  .object({
    item: orNull(z.string().trim().min(1).max(128)),
    itemName: orNull(displayText(80)),
    count: z.number().int().positive().max(1_000_000_000),
  })
  .refine((r) => r.itemName !== null || readableItemName(r.item) !== null);

const donorSchema = z.object({
  name: playerName,
  uuid: uuidField,
  amount: nonNegative,
});

const goalSchema = z.object({
  name: displayText(80),
  item: orNull(z.string().trim().min(1).max(128)),
  itemName: orNull(displayText(80)),
  target: z.number().finite().positive(),
  progress: nonNegative.catch(0),
  percent: orNull(z.number().finite()),
  complete: z.boolean().catch(false),
  startedAt: orNull(timestamp),
  finishedAt: orNull(timestamp),
  rewards: lenientList(rewardSchema, 20),
  topDonors: lenientList(donorSchema, 10),
});

/** Contract v1, leniently. */
export const minecraftFeedSchema = z.object({
  version: z.literal(MINECRAFT_FEED_VERSION),
  /** Null when missing or unparsable (the server then counts as offline). */
  generatedAt: orNull(timestamp),
  server: serverSchema.catch(EMPTY_SERVER),
  online: lenientList(playerSchema, 200),
  uniquePlayers: orNull(count),
  leaderboard: lenientList(playerSchema, 50),
  ranks: lenientList(rankSchema, 20),
  goal: goalSchema.nullable().catch(null),
});

export type MinecraftFeed = z.output<typeof minecraftFeedSchema>;

/** The feed, validated, or null when it isn't a v1 feed object. */
export function parseMinecraftFeed(json: unknown): MinecraftFeed | null {
  const parsed = minecraftFeedSchema.safeParse(json);
  return parsed.success ? parsed.data : null;
}

// ---------------------------------------------------------------------------
// Feed → view

function feedRanks(ranks: MinecraftFeed['ranks']): MinecraftRank[] {
  const seen = new Set<string>();
  const unique = ranks.filter((r) => !seen.has(r.id) && seen.add(r.id));
  return sortedRanks(unique.length ? unique : MINECRAFT_DEFAULT_RANKS).map((r) => ({ ...r }));
}

function toPlayer(p: MinecraftFeed['online'][number], ranks: MinecraftRank[]): MinecraftPlayer {
  let rank: string | null = p.rank;
  let rankName: string | null = p.rankName;
  if (rank) {
    rankName ??= ranks.find((r) => r.id === rank)?.name ?? titleCase(rank);
  } else if (p.playtimeHours !== null) {
    const computed = rankForHours(p.playtimeHours, ranks);
    rank = computed.id;
    rankName ??= computed.name;
  }
  return { name: p.name, uuid: p.uuid, rank, rankName, playtimeHours: p.playtimeHours };
}

function uniqueByName<T extends { name: string }>(list: T[]): T[] {
  const seen = new Set<string>();
  return list.filter((p) => {
    const key = p.name.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function toGoal(goal: MinecraftFeed['goal'], now: number): MinecraftGoal | null {
  if (!goal) return null;
  const complete = goal.complete || goal.progress >= goal.target;
  const finished = parseMinecraftTimestamp(goal.finishedAt);
  if (complete && finished !== null && now - finished > MINECRAFT_GOAL_KEEP_MS) return null;
  const percent = complete
    ? 100
    : Math.min(100, Math.max(0, Math.round((goal.progress / goal.target) * 1000) / 10));
  return {
    name: goal.name,
    item: goal.item,
    itemName: goal.itemName ?? readableItemName(goal.item) ?? 'items',
    target: goal.target,
    progress: goal.progress,
    percent,
    complete,
    startedAt: goal.startedAt,
    finishedAt: goal.finishedAt,
    rewards: goal.rewards.map((r) => ({
      item: r.item,
      itemName: r.itemName ?? readableItemName(r.item) ?? 'items',
      count: r.count,
    })),
    topDonors: uniqueByName(goal.topDonors)
      .sort((a, b) => b.amount - a.amount)
      .map((d) => ({ name: d.name, uuid: d.uuid, amount: d.amount })),
  };
}

/**
 * The view for a validated feed at `now`. Fresh (generatedAt within 3
 * minutes, and not dated ahead by more than the skew allowance) → online.
 * Otherwise offline: nobody is listed as on, but the last leaderboard, goal
 * and unique player count stay (playtime only changes while the server runs).
 */
export function viewFromFeed(feed: MinecraftFeed, now: number): MinecraftView {
  const ranks = feedRanks(feed.ranks);
  const generated = parseMinecraftTimestamp(feed.generatedAt);
  const trusted = generated !== null && generated - now <= MINECRAFT_FUTURE_SKEW_MS;
  const fresh = trusted && now - (generated as number) <= MINECRAFT_STALE_AFTER_MS;
  const online = fresh ? uniqueByName(feed.online.map((p) => toPlayer(p, ranks))) : [];
  const leaderboard = uniqueByName(feed.leaderboard.map((p) => toPlayer(p, ranks)))
    .sort((a, b) => (b.playtimeHours ?? -1) - (a.playtimeHours ?? -1))
    .slice(0, MINECRAFT_LEADERBOARD_SIZE);
  const s = feed.server;
  return {
    status: fresh ? 'online' : 'offline',
    source: 'feed',
    address: s.address ?? MINECRAFT_DEFAULT_ADDRESS,
    server: {
      name: s.name ?? MINECRAFT_SERVER_FALLBACK.name,
      modpack: s.modpack ?? MINECRAFT_SERVER_FALLBACK.modpack,
      modpackVersion: s.modpackVersion ?? MINECRAFT_SERVER_FALLBACK.modpackVersion,
      minecraft: s.minecraft ?? MINECRAFT_SERVER_FALLBACK.minecraft,
      uptimeSeconds: fresh ? s.uptimeSeconds : null,
      tps: fresh ? s.tps : null,
      mspt: fresh ? s.mspt : null,
      worldDay: s.worldDay,
    },
    online,
    onlineCount: online.length,
    maxPlayers: s.maxPlayers,
    leaderboard,
    uniquePlayers: feed.uniquePlayers,
    ranks,
    goal: toGoal(feed.goal, now),
    generatedAt: trusted ? new Date(generated as number).toISOString() : null,
    updatedAgoSeconds: trusted
      ? Math.max(0, Math.floor((now - (generated as number)) / 1000))
      : null,
    detailsAvailable: true,
  };
}

/** The feed JSON → view at `now`, or null when it isn't a v1 feed. */
export function normalizeMinecraftFeed(json: unknown, now: number): MinecraftView | null {
  const feed = parseMinecraftFeed(json);
  return feed ? viewFromFeed(feed, now) : null;
}

/** Nothing known: offline, no details, fallbacks for the server info. */
export function emptyMinecraftView(): MinecraftView {
  return {
    status: 'offline',
    source: 'none',
    address: MINECRAFT_DEFAULT_ADDRESS,
    server: {
      ...MINECRAFT_SERVER_FALLBACK,
      uptimeSeconds: null,
      tps: null,
      mspt: null,
      worldDay: null,
    },
    online: [],
    onlineCount: 0,
    maxPlayers: null,
    leaderboard: [],
    uniquePlayers: null,
    ranks: MINECRAFT_DEFAULT_RANKS.map((r) => ({ ...r })),
    goal: null,
    generatedAt: null,
    updatedAgoSeconds: null,
    detailsAvailable: false,
  };
}

/**
 * Combine the feed's view (null when there's no usable feed) with a ping
 * (null when not tried or no answer). A fresh feed wins outright. Otherwise a
 * ping answer makes the server online with the ping's count and sample (names
 * matched to the last leaderboard for their rank); without one it's offline.
 */
export function composeMinecraftView(
  feedView: MinecraftView | null,
  ping: MinecraftPingStatus | null,
): MinecraftView {
  if (feedView?.status === 'online') return feedView;
  const base = feedView ?? emptyMinecraftView();
  if (!ping) return base;
  const known = new Map(base.leaderboard.map((p) => [p.name.toLowerCase(), p]));
  const online = uniqueByName(
    ping.sample.map((s): MinecraftPlayer => {
      const k = known.get(s.name.toLowerCase());
      return {
        name: s.name,
        uuid: s.uuid ?? k?.uuid ?? null,
        rank: k?.rank ?? null,
        rankName: k?.rankName ?? null,
        playtimeHours: k?.playtimeHours ?? null,
      };
    }),
  );
  return {
    ...base,
    status: 'online',
    source: 'ping',
    online,
    onlineCount: Math.max(ping.onlineCount, online.length),
    maxPlayers: ping.maxPlayers ?? base.maxPlayers,
    detailsAvailable: feedView !== null,
  };
}

/** The home card when the server couldn't be checked in time: neither online nor offline. */
export function unknownMinecraftCard(): MinecraftCardView {
  return { ...toMinecraftCard(emptyMinecraftView()), status: 'unknown' };
}

/** The home card's slice of a view. */
export function toMinecraftCard(view: MinecraftView, maxPlayers: number = 5): MinecraftCardView {
  const players = view.online.slice(0, Math.max(0, maxPlayers));
  return {
    status: view.status,
    source: view.source,
    address: view.address,
    onlineCount: view.onlineCount,
    maxPlayers: view.maxPlayers,
    players,
    morePlayers: Math.max(0, view.onlineCount - players.length),
    updatedAgoSeconds: view.updatedAgoSeconds,
  };
}
