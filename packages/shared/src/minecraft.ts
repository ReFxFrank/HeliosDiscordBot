import { z } from 'zod';

/**
 * The community's Minecraft server: what the website (/minecraft, the control
 * page) and the bot (!minecraft in Twitch chat) both need to agree on. Pure,
 * so client components can import it too.
 */

/** The address players type into Minecraft, when the feed doesn't say one. */
export const MINECRAFT_DEFAULT_ADDRESS = 'play.thesleepyfroggo.com';
/** The full public page. */
export const MINECRAFT_PAGE_PATH = '/minecraft';
/** A feed older than this means the server is offline (or its exporter stopped). */
export const MINECRAFT_STALE_AFTER_MS = 3 * 60_000;
/** A feed dated further ahead than this (clock skew allowance) isn't trusted. */
export const MINECRAFT_FUTURE_SKEW_MS = 2 * 60_000;

/** Shown when the feed is missing or doesn't say. */
export const MINECRAFT_SERVER_FALLBACK = {
  name: 'Ribbit Retreat',
  modpack: 'All the Mods 10',
  modpackVersion: '8.8',
  minecraft: '1.21.1',
} as const;

export const MINECRAFT_STATS_URL_DEFAULT = 'https://map.thesleepyfroggo.com/ribbit/stats.json';

/** The feed URL, or null when the feature is switched off (MINECRAFT_STATS_URL=off). */
export function minecraftStatsUrl(env: Record<string, string | undefined>): string | null {
  const raw = env.MINECRAFT_STATS_URL?.trim();
  if (!raw) return MINECRAFT_STATS_URL_DEFAULT;
  if (raw.toLowerCase() === 'off') return null;
  try {
    const url = new URL(raw);
    if (url.protocol === 'https:' || url.protocol === 'http:') return url.href;
  } catch {
    // fall through to the default
  }
  return MINECRAFT_STATS_URL_DEFAULT;
}

/** Where the website keeps the game server agent's last good report (Redis, JSON). */
export const MC_SNAPSHOT_KEY = 'mc:snapshot';
/** A report older than this says nothing about now. */
export const MC_FRESH_MS = 30_000;

// ── !minecraft ──────────────────────────────────────────────────────────────

export interface MinecraftChatFacts {
  name: string;
  modpack: string;
  modpackVersion: string;
  /** Minecraft version, e.g. "1.21.1". */
  minecraft: string;
  address: string;
}

/** How the server is doing, or null when nobody knows (then chat isn't told anything). */
export type MinecraftChatStatus =
  | { state: 'online'; players: number; maxPlayers: number | null }
  | { state: 'starting' }
  | { state: 'offline' };

function statusText(status: MinecraftChatStatus): string {
  if (status.state === 'starting') return 'Starting up right now';
  if (status.state === 'offline') return 'Offline right now';
  if (status.players <= 0) return 'Online now, nobody’s on yet';
  const of = status.maxPlayers && status.maxPlayers > 0 ? ` of ${status.maxPlayers}` : '';
  return `Online now, ${status.players}${of} playing`;
}

/** Control characters, bidi overrides and Minecraft's § codes don't belong in chat. */
// eslint-disable-next-line no-control-regex
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u00a7\u2028-\u202e\u2066-\u2069]/;
const ADDRESS = /^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?(?::\d{1,5})?$/i;

const text = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((value) => !UNSAFE.test(value))
    .nullable()
    .catch(null);
const count = z.number().int().min(0).max(1_000_000);

const feedSchema = z.object({
  version: z.literal(1),
  generatedAt: z.string().max(64),
  server: z.object({
    name: text(64),
    modpack: text(64),
    modpackVersion: text(32),
    minecraft: text(32),
    address: z.string().trim().regex(ADDRESS).nullable().catch(null),
    maxPlayers: count.nullable().catch(null),
  }),
  online: z.array(z.unknown()).max(10_000),
});
export type MinecraftChatFeed = z.output<typeof feedSchema>;

/** Only the parts used here; the website checked the rest before storing it. */
const snapshotSchema = z.object({
  at: z.number(),
  server: z.object({
    state: z.string(),
    maxPlayers: count,
    players: z.array(z.unknown()),
  }),
});

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/** The stats feed's text, checked, or null when it isn't one. */
export function parseMinecraftChatFeed(raw: string): MinecraftChatFeed | null {
  const parsed = feedSchema.safeParse(parseJson(raw));
  return parsed.success ? parsed.data : null;
}

/** The status in the agent's report, or null when it's missing, old or doesn't say. */
export function minecraftStatusFromSnapshot(
  raw: string | null,
  now: number,
): MinecraftChatStatus | null {
  const parsed = snapshotSchema.safeParse(raw === null ? null : parseJson(raw));
  if (!parsed.success || Math.abs(now - parsed.data.at) > MC_FRESH_MS) return null;
  const { state, players, maxPlayers } = parsed.data.server;
  if (state === 'running') return { state: 'online', players: players.length, maxPlayers };
  if (state === 'starting') return { state: 'starting' };
  if (state === 'stopping' || state === 'stopped') return { state: 'offline' };
  return null;
}

/**
 * The status in the feed, or null when the feed is old. Old isn't "offline":
 * the feed's exporter can stop on its own.
 */
export function minecraftStatusFromFeed(
  feed: MinecraftChatFeed | null,
  now: number,
): MinecraftChatStatus | null {
  const at = feed ? Date.parse(feed.generatedAt) : Number.NaN;
  if (!feed || !Number.isFinite(at)) return null;
  if (now - at > MINECRAFT_STALE_AFTER_MS || at - now > MINECRAFT_FUTURE_SKEW_MS) return null;
  return { state: 'online', players: feed.online.length, maxPlayers: feed.server.maxPlayers };
}

/** The pack, versions and address, with the known ones for whatever the feed leaves out. */
export function minecraftChatFacts(feed: MinecraftChatFeed | null): MinecraftChatFacts {
  const server = feed?.server;
  return {
    name: server?.name ?? MINECRAFT_SERVER_FALLBACK.name,
    modpack: server?.modpack ?? MINECRAFT_SERVER_FALLBACK.modpack,
    modpackVersion: server?.modpackVersion ?? MINECRAFT_SERVER_FALLBACK.modpackVersion,
    minecraft: server?.minecraft ?? MINECRAFT_SERVER_FALLBACK.minecraft,
    address: server?.address ?? MINECRAFT_DEFAULT_ADDRESS,
  };
}

/** What !minecraft says: the pack, the address, whether it's up, and how to join. */
export function minecraftChatReply(
  facts: MinecraftChatFacts,
  status: MinecraftChatStatus | null,
  pageUrl: string | null,
): string {
  return [
    `🐸 ${facts.name} Minecraft: ${facts.modpack} ${facts.modpackVersion} (Minecraft ${facts.minecraft})`,
    // Between separators, so a full stop never ends up in a copied address.
    `Address: ${facts.address}`,
    status && statusText(status),
    pageUrl
      ? `You need the modpack and our Discord to join, here’s how: ${pageUrl}`
      : 'You need the modpack and our Discord to join',
  ]
    .filter(Boolean)
    .join(' · ');
}
