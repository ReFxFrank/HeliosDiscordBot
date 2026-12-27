import type { Module } from './enums';

/**
 * Redis pub/sub channel contracts (§4.1, §4.3). Defined once here and imported
 * by both the bot and the dashboard so the channel names and payload shapes can
 * never drift between the two processes.
 */
export const REDIS_CHANNELS = {
  /** Dashboard -> bot: a guild's module config changed; invalidate the cache. */
  configUpdate: 'helios:config:update',
  /** Dashboard -> bot: do something live right now (test welcome, resync, ...). */
  command: 'helios:command',
} as const;

export interface ConfigUpdateMessage {
  guildId: string;
  module: Module;
}

export type LiveCommandType =
  | 'TEST_WELCOME'
  | 'DEPLOY_EMBED'
  | 'REFRESH_LEADERBOARD'
  | 'RESYNC_COMMANDS'
  | 'REFRESH_STATS'
  | 'DEPLOY_PANEL'
  | 'DELETE_PANEL'
  | 'END_GIVEAWAY'
  | 'REROLL_GIVEAWAY'
  | 'SCHEDULE_MESSAGE'
  | 'CANCEL_SCHEDULED_MESSAGE'
  | 'DEPLOY_TICKET_PANEL'
  | 'SETUP_TICKETS'
  | 'DEPLOY_VERIFY_PANEL'
  | 'DEPLOY_APPLICATION_PANEL'
  | 'APPLICATION_SIDE_EFFECTS'
  | 'LOCKDOWN_START'
  | 'LOCKDOWN_END'
  | 'SYNC_STAY_VOICE'
  | 'REFRESH_COMMAND_TOGGLES'
  | 'APPLY_SERVER_TEMPLATE'
  | 'FIVEM_REFRESH'
  | 'SOCIAL_SUBSCRIBE'
  | 'SOCIAL_UNSUBSCRIBE'
  | 'JOB_ROLES_RESYNC'
  | 'JOB_ROLES_CHECK';

export interface LiveCommandMessage<TPayload = unknown> {
  type: LiveCommandType;
  guildId: string;
  payload?: TPayload;
}

export interface DeployPanelPayload {
  panelId: string;
  /** When set, the bot reports the outcome under `liveResultKey(requestId)`. */
  requestId?: string;
}

/**
 * Outcome of a live command the dashboard is waiting on. The bot writes it to
 * Redis (short TTL) and the dashboard's server action polls for it, so a failed
 * post can be shown to the admin with its reason instead of failing silently.
 */
export interface LiveCommandResult {
  ok: boolean;
  /** Why it failed, in words an admin can act on. */
  error?: string;
  /** It worked, but something needs attention (e.g. a role the bot can't assign). */
  warnings?: string[];
}

export const liveResultKey = (requestId: string): string => `helios:result:${requestId}`;
/** How long a result stays readable. */
export const LIVE_RESULT_TTL_SECONDS = 60;

export interface DeletePanelPayload {
  channelId: string;
  messageId: string;
}

export interface GiveawayActionPayload {
  giveawayId: string;
}

/** SOCIAL_SUBSCRIBE / SOCIAL_UNSUBSCRIBE: an alert was added or removed on the dashboard. */
export interface SocialSubscriptionPayload {
  subscriptionId: string;
}

export interface ScheduledMessagePayload {
  scheduledMessageId: string;
}

export interface DeployTicketPanelPayload {
  channelId: string;
  /** Set when the dashboard waits for the outcome (see `runLiveCommand`). */
  requestId?: string;
}

export interface DeployVerifyPanelPayload {
  channelId: string;
}

export interface DeployApplicationPanelPayload {
  channelId: string;
}

export interface ApplicationSideEffectsPayload {
  submissionId: string;
}

export interface LockdownStartPayload {
  /** Moderator who triggered it (dashboard user id), for the audit case. */
  moderatorId: string;
  reason?: string;
}

export interface ApplyServerTemplatePayload {
  /** ServerTemplate.id to apply. */
  templateId: string;
  /** Dashboard user who triggered it (for the audit trail + summary). */
  actorId: string;
}

export interface DeployEmbedPayload {
  /** SavedEmbed.id to post (or edit in place when already posted). */
  embedId: string;
}

/** Cache key used by the bot's config cache (§4.2). */
export function configCacheKey(guildId: string, module: Module): string {
  return `${guildId}:${module}`;
}

/**
 * Dashboard cache of a guild's role/channel picker options (fetched from the
 * Discord REST API by the web app). The bot DELs the matching key on gateway
 * role/channel events, so a role created in Discord appears in dropdowns on
 * the next page load instead of after a TTL. The TTL is only the fallback for
 * missed events (e.g. bot briefly down).
 */
export type GuildEntityKind = 'roles' | 'channels';

export function guildEntitiesKey(kind: GuildEntityKind, guildId: string): string {
  return `web:entities:${kind}:${guildId}`;
}

export const GUILD_ENTITIES_TTL_SECONDS = 300;

/**
 * Bot -> dashboard: each shard refreshes a TTL'd status key every ~30s (bot
 * heartbeat service); /status reads them all. A missing/expired key means the
 * shard is down or can't reach Redis.
 */
export const SHARD_STATUS_PREFIX = 'helios:status:shard:';

export function shardStatusKey(shardId: number): string {
  return `${SHARD_STATUS_PREFIX}${shardId}`;
}

/**
 * Bot uptime ledger: one bitmap per UTC day, one bit per minute (1440). Every
 * shard heartbeat sets the current minute's bit, so BITCOUNT/1440 is that day's
 * uptime fraction — shard-count independent, ~180 bytes/day. /status renders
 * the trailing 90 days from these.
 */
export const STATUS_MINUTES_PREFIX = 'helios:status:minutes:';

/** Key for a UTC calendar day, e.g. statusMinutesKey(new Date()) → …:2026-07-02 */
export function statusMinutesKey(date: Date): string {
  return `${STATUS_MINUTES_PREFIX}${date.toISOString().slice(0, 10)}`;
}

/** Days the per-day uptime bitmaps are retained (90 shown + slack). */
export const STATUS_MINUTES_TTL_DAYS = 95;

export interface ShardStatus {
  shardId: number;
  /** Gateway websocket ping in ms (-1 until the first heartbeat ack). */
  ping: number;
  guilds: number;
  uptimeMs: number;
  updatedAt: string;
}

/**
 * Bot -> dashboard: which guilds the bot is in. Each shard keeps one Redis SET
 * of its guild ids (rewritten whole on ready, guildCreate, guildDelete and
 * every few minutes), and the shard count under its own key, so the dashboard
 * can answer "is the bot in this server?" with SISMEMBER instead of asking
 * Discord (asking Discord about a server the bot isn't in is a 403, and enough
 * of those get the server's IP banned by Discord's edge).
 *
 * Both keys expire if the bot stops refreshing them; a missing key means "the
 * bot hasn't said", never "the bot is in no servers". Every set also holds
 * BOT_GUILDS_SENTINEL, so a shard in no guilds still has a key.
 */
export const BOT_GUILDS_PREFIX = 'helios:bot:guilds:';

export function botGuildsKey(shardId: number): string {
  return `${BOT_GUILDS_PREFIX}${shardId}`;
}

/** The shard count the bot's guild sets were written with. */
export const BOT_SHARD_COUNT_KEY = 'helios:bot:shards';

/** Never a guild id, so it can't make the dashboard think the bot is somewhere. */
export const BOT_GUILDS_SENTINEL = '-';

/** How often each shard rewrites its set, and how long a set lives without a rewrite. */
export const BOT_GUILDS_REFRESH_MS = 5 * 60_000;
export const BOT_GUILDS_TTL_SECONDS = 15 * 60;

/**
 * Compute the shard that owns a guild, per Discord's sharding formula. The bot
 * defaults to broadcast-and-filter for live commands, but this is available for
 * targeted routing once the live shard count is known.
 */
export function shardIdForGuild(guildId: string, shardCount: number): number {
  return Number((BigInt(guildId) >> 22n) % BigInt(shardCount));
}

/** FIVEM_REFRESH: re-render the status panel now; `repost` posts a fresh message. */
export interface FivemRefreshPayload {
  repost?: boolean;
}

/**
 * Web -> bot: a viewer redeemed a reward on the viewer site. Only a nudge so
 * the bot checks and announces it straight away: the redemption row (an
 * unscreened WEB row) is the source of truth, and the bot's outbox tick finds
 * it anyway if this message is lost or the bot is down.
 */
export const TWITCH_REWARD_NUDGE_CHANNEL = 'twitchchat:reward';

export interface TwitchRewardNudge {
  guildId: string;
  redemptionId: string;
}

/**
 * Web -> bot: a viewer sent a TTS message on the viewer site. Only a nudge,
 * like TWITCH_REWARD_NUDGE_CHANNEL: the TwitchTtsWebRequest row is the source
 * of truth, and the bot's outbox tick finds it anyway.
 */
export const TWITCH_TTS_NUDGE_CHANNEL = 'twitchchat:tts';

export interface TwitchTtsNudge {
  guildId: string;
  requestId: string;
}

/**
 * Web -> bot: the overlay's sound for a TTS message has just started (sent
 * only while the stream pet is on). The bot looks the message up itself and
 * tells chat once, so a repeat does nothing; a lost one only costs the pet
 * its bubble.
 */
export const TWITCH_TTS_STARTED_CHANNEL = 'twitchchat:tts-started';

export interface TwitchTtsStarted {
  guildId: string;
  /** TwitchTtsMessage id. */
  id: string;
}
