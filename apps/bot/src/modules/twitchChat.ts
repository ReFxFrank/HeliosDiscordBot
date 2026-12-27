import {
  REWARD_REDEMPTION_KEEP_DAYS,
  TWITCH_BOT_ACCOUNT_ID,
  bindUnboundTwitchBroadcaster,
  prisma,
  pruneRewardRedemptions,
  twitchChannelOwner,
} from '@refx/database';
import {
  TWITCH_BOT_SCOPES,
  TWITCH_BROADCASTER_SCOPES,
  TWITCH_REWARD_NUDGE_CHANNEL,
  TWITCH_TTS_NUDGE_CHANNEL,
  TWITCH_TTS_STARTED_CHANNEL,
  homepageChannelLogin,
  type TwitchChatConfig,
  type TwitchResponseType,
} from '@refx/shared';
import type { BotContext } from '../framework/context';
import { EventSubSocket } from '../lib/twitchChat/eventsub';
import {
  bttvEmotes,
  dadJoke,
  customApi,
  ffzEmotes,
  latestMastodon,
  latestTikTok,
  latestYouTube,
  lastFm,
  leagueRank,
  randomFact,
  sevenTvEmotes,
  tftRank,
  valorantRank,
  weather,
} from '../lib/twitchChat/external';
import { compileBlockedTerms, findBlockedTerm } from '../lib/twitchChat/filters';
import {
  TwitchHelix,
  broadcasterAccountId,
  type HelixChannel,
  type HelixStream,
} from '../lib/twitchChat/helix';
import { compileKeywords } from '../lib/twitchChat/keywords';
import { ChatHistory, parseNuke } from '../lib/twitchChat/nuke';
import { markTimerSent, pickDueTimer, type TimerSchedule } from '../lib/twitchChat/timers';
import {
  formatDate,
  formatFollowAge,
  formatSpan,
  formatUptime,
  renderTwitchTemplate,
  stripAt,
  touser,
  type VariableContext,
} from '../lib/twitchChat/variables';
import { subscriber, redis } from '../services/redis';
import { TwitchAnalytics } from './twitchAnalytics';
import { AD_WARNING_TICK_MS, TwitchAdWarnings } from './twitchAdWarnings';
import { TwitchPoints } from './twitchPoints';
import { findViewerByLogin, getViewer, pointsRank } from './twitchPointsData';
import { formatPoints, formatWatchTime } from '../lib/twitchChat/points';
import {
  botSubscriptions,
  broadcasterSubscriptions,
  describeGamesPlayed,
  handleBits,
  handleChannelEvent,
  handleNotification,
  lastOfflineKey,
  readStreamRecord,
  trackGame,
} from './twitchChatAlerts';
import { handleChatMessage, runNuke, shoutout } from './twitchChatCommands';
import { flushCheckIns } from './twitchCheckIn';
import { TwitchFrogs } from './twitchFrogs';
import { ttsOnCheer, ttsOnNotification } from './twitchChatTts';
import { bonkOnChannelEvent, bonkOnCheer, bonkOnNotification } from './twitchBonk';
import {
  alertsOnChannelEvent,
  alertsOnCheer,
  alertsOnNotification,
  seedTwitchGoals,
  streamAlertsTick,
} from './twitchStreamAlerts';
import { modelOnChannelEvent, modelOnCheer, modelOnNotification } from './twitchModelActions';
import { TTS_CONTROLS, TwitchTts, type TtsCommandResult, type TtsControl } from './twitchTts';
import { OUTBOX_TICK_MS, TwitchRewardOutbox } from './twitchRewardOutbox';
import { TTS_OUTBOX_TICK_MS, TwitchTtsOutbox } from './twitchTtsOutbox';
import { tellPet } from './twitchTtsPet';
import { TwitchViewerChecks } from './twitchViewerChecks';
import {
  addCounter,
  findQuote,
  formatQuote,
  getCounter,
  pruneModLog,
  writeModLog,
  type ModLogEntry,
} from './twitchChatData';
import type {
  ChannelState,
  ChatEvent,
  ChatRuntime,
  Chatter,
  SendResult,
} from './twitchChatRuntime';

/**
 * The Twitch chat bot (TWITCH_CHAT module). One EventSub WebSocket as the bot
 * account for every configured channel (chat, subs, follows, raids, live,
 * title changes), plus one per connected broadcaster for the events only they
 * can grant (hype trains, polls, predictions, charity, ads, rewards). Status
 * is written to Redis for the dashboard; the dashboard sends nukes and
 * rollbacks back over Redis.
 */

export const twitchChatStatusKey = (guildId: string) => `twitchchat:status:${guildId}`;
export const TWITCH_COMMAND_CHANNEL = 'twitchchat:command';
export const twitchCommandResultKey = (requestId: string) => `twitchchat:result:${requestId}`;

const SYNC_INTERVAL_MS = 2 * 60_000;
const TIMER_TICK_MS = 30_000;
const ANALYTICS_TICK_MS = 60_000;
const POINTS_TICK_MS = 60_000;
/** TTS upkeep: expiry, lost overlay leases, refunds (and the engine check each minute). */
const TTS_TICK_MS = 5_000;
const STREAM_CACHE_MS = 60_000;
/**
 * "No stream" from Helix while we know we're live is Helix lagging the
 * stream.online event (30–90 s), so it's asked again sooner.
 */
const EMPTY_STREAM_CACHE_MS = 10_000;
/** How long after stream.online a sync still trusts it over an empty Helix answer. */
const HELIX_LIVE_LAG_MS = 5 * 60_000;
/**
 * Twitch limits chat per channel (a moderator may send 100 messages per 30 s),
 * so each channel gets its own budget, well under that: one busy chat can't
 * use up the bot's messages everywhere else. The ceiling across every channel
 * stays far under the API's own rate limit.
 */
const SEND_LIMIT = 40;
const SEND_LIMIT_TOTAL = 200;
const SEND_WINDOW_MS = 30_000;

/** Sliding-window send budget: per channel, plus one ceiling for the whole bot. */
export class SendBudget {
  private readonly channels = new Map<string, number[]>();
  private readonly all: number[] = [];

  constructor(
    private readonly perChannel = SEND_LIMIT,
    private readonly total = SEND_LIMIT_TOTAL,
    private readonly windowMs = SEND_WINDOW_MS,
  ) {}

  /** Spend one message for `channel`; false when it (or the bot) is out for now. */
  take(channel: string, now: number): boolean {
    const recent = (list: number[]) => {
      while (list.length > 0 && now - (list[0] ?? 0) > this.windowMs) list.shift();
      return list;
    };
    recent(this.all);
    const mine = recent(this.channels.get(channel) ?? []);
    if (mine.length >= this.perChannel || this.all.length >= this.total) return false;
    mine.push(now);
    this.all.push(now);
    this.channels.set(channel, mine);
    // Forget channels that went quiet, so the map doesn't grow forever.
    if (this.channels.size > 100) {
      for (const [id, list] of this.channels)
        if (recent(list).length === 0) this.channels.delete(id);
    }
    return true;
  }
}

/**
 * Fallback for when the database can't say who owns a channel several servers
 * name (twitchChannelOwner in @refx/database is the real rule, the same one
 * the dashboard enforces): the one its broadcaster connected their account
 * from, else the one already serving it (a server added later never takes a
 * channel over), else the one that set up Twitch first.
 */
export function pickChannelOwner(
  guildIds: string[],
  options: { bound: string | null; current: string | null; since: Map<string, number> },
): string | undefined {
  if (options.bound && guildIds.includes(options.bound)) return options.bound;
  if (options.current && guildIds.includes(options.current)) return options.current;
  const since = (id: string) => options.since.get(id) ?? Number.MAX_SAFE_INTEGER;
  return [...guildIds].sort((a, b) => since(a) - since(b) || a.localeCompare(b))[0];
}

/**
 * Whether a server may use a broadcaster's token: one bound to it, or (an
 * account connected before accounts were bound) while it's the only server
 * naming the channel. Never just because a server typed the channel's name.
 */
export function broadcasterUsableBy(
  account: { guildId: string | null } | null,
  guildId: string,
  contested: boolean,
): boolean {
  if (!account) return false;
  if (account.guildId !== null) return account.guildId === guildId;
  return !contested;
}

/** What a server that names a channel another server owns is told. */
export function channelTakenProblem(login: string): string {
  return `Another server already uses the Twitch channel “${login}”, and each channel can only be linked to one server.`;
}

/** How long a cached Helix stream answer holds. */
export function streamCacheMs(value: HelixStream | null, live: boolean): number {
  return value === null && live ? EMPTY_STREAM_CACHE_MS : STREAM_CACHE_MS;
}

/**
 * True while a channel went live (stream.online) recently enough that Helix
 * may not list the stream yet, so an empty answer doesn't mean offline.
 */
export function justWentLive(state: ChannelState, now: number): boolean {
  return Boolean(state.live && state.liveStream && now - state.liveStream.at < HELIX_LIVE_LAG_MS);
}

/** A broadcaster token's scopes in a stable order: when it changes, their socket restarts. */
export function ownerScopeSignature(scopes: readonly string[]): string {
  return [...new Set(scopes)].sort().join(' ');
}

const EMPTY_SET: ReadonlySet<string> = new Set();

export interface TwitchChatStatus {
  checkedAt: string;
  botLogin: string | null;
  channel: string | null;
  connected: boolean;
  isModerator: boolean | null;
  live: boolean;
  /** The bot account is missing permissions added since it was connected. */
  botNeedsReconnect: boolean;
  broadcaster: 'connected' | 'missing' | 'needs-reconnect';
  problem: string | null;
}

export class TwitchChatService implements ChatRuntime {
  readonly helix: TwitchHelix;
  readonly startedAt = Date.now();
  bot = { id: '', login: '' };
  private botScopes: string[] = [];
  private readonly socket: EventSubSocket;
  private readonly ownerSockets = new Map<string, EventSubSocket>();
  private readonly ownerHelix = new Map<string, TwitchHelix>();
  private readonly ownerSubscribed = new Set<string>();
  /** EventSub types each broadcaster socket is subscribed to (set per session). */
  private readonly ownerActive = new Map<string, Set<string>>();
  /** The scopes each broadcaster socket was started with (a change restarts it). */
  private readonly ownerScopes = new Map<string, string>();
  private channels = new Map<string, ChannelState>();
  private subscribed = new Set<string>();
  private readonly subscribeErrors = new Map<string, string>();
  private syncTimer: NodeJS.Timeout | null = null;
  private tickTimer: NodeJS.Timeout | null = null;
  private analyticsTimer: NodeJS.Timeout | null = null;
  readonly analytics: TwitchAnalytics;
  readonly points: TwitchPoints;
  private pointsTimer: NodeJS.Timeout | null = null;
  readonly tts: TwitchTts;
  readonly frogs: TwitchFrogs;
  private ttsTimer: NodeJS.Timeout | null = null;
  private readonly adWarnings: TwitchAdWarnings;
  private adWarningTimer: NodeJS.Timeout | null = null;
  /** Rewards redeemed on the viewer site: checked, announced or refunded here. */
  private readonly rewardOutbox: TwitchRewardOutbox;
  private rewardOutboxTimer: NodeJS.Timeout | null = null;
  /** TTS sent on the viewer site: checked, then queued like !tts, or refunded here. */
  private readonly ttsOutbox: TwitchTtsOutbox;
  private ttsOutboxTimer: NodeJS.Timeout | null = null;
  private syncing: Promise<void> | null = null;
  private resyncQueued = false;
  private readonly sendBudget = new SendBudget();
  /** Channels more than one server names (see channelOwner). */
  private contested = new Set<string>();
  /** Servers that name a channel another server owns: guildId → channel. */
  private lostChannels = new Map<string, string>();
  private lastPrune = 0;

  constructor(readonly ctx: BotContext) {
    this.helix = new TwitchHelix(ctx.prisma);
    this.analytics = new TwitchAnalytics(this);
    this.points = new TwitchPoints(this);
    this.tts = new TwitchTts(this);
    this.frogs = new TwitchFrogs(this);
    this.adWarnings = new TwitchAdWarnings(this);
    // One view of Twitch's ban lists for both, so a channel without a usable token is asked once.
    const viewerChecks = new TwitchViewerChecks(this);
    this.rewardOutbox = new TwitchRewardOutbox(this, undefined, viewerChecks);
    this.ttsOutbox = new TwitchTtsOutbox(this, undefined, viewerChecks);
    this.socket = new EventSubSocket(
      {
        onSession: (sessionId, migrated) => this.onBotSession(sessionId, migrated),
        onNotification: (type, event, messageId) =>
          this.onEvent(type, event as Record<string, unknown>, messageId),
        onRevoked: (type, status, condition) => {
          this.ctx.logger.warn({ type, status, condition }, 'Twitch subscription revoked');
          const id = condition.broadcaster_user_id ?? condition.to_broadcaster_user_id;
          if (id) this.subscribed.delete(id);
        },
      },
      ctx.logger,
    );
  }

  start(): void {
    this.ctx.config.onUpdate((_guildId, module) => {
      if (module === 'TWITCH_CHAT') this.requestSync();
    });
    void subscriber.subscribe(TWITCH_COMMAND_CHANNEL).catch(() => undefined);
    void subscriber.subscribe(TWITCH_REWARD_NUDGE_CHANNEL).catch(() => undefined);
    void subscriber.subscribe(TWITCH_TTS_NUDGE_CHANNEL).catch(() => undefined);
    void subscriber.subscribe(TWITCH_TTS_STARTED_CHANNEL).catch(() => undefined);
    subscriber.on('message', (channel, raw) => {
      if (channel === TWITCH_COMMAND_CHANNEL) void this.onDashboardCommand(raw);
      // Only a nudge: the outbox reads the rows themselves, whatever it says.
      else if (channel === TWITCH_REWARD_NUDGE_CHANNEL) void this.runRewardOutbox();
      else if (channel === TWITCH_TTS_NUDGE_CHANNEL) void this.runTtsOutbox();
      else if (channel === TWITCH_TTS_STARTED_CHANNEL) this.onTtsStarted(raw);
    });
    this.requestSync();
    this.syncTimer = setInterval(() => this.requestSync(), SYNC_INTERVAL_MS);
    this.tickTimer = setInterval(() => void this.runTimers(), TIMER_TICK_MS);
    this.analyticsTimer = setInterval(() => void this.runAnalytics(), ANALYTICS_TICK_MS);
    this.pointsTimer = setInterval(() => void this.runPoints(), POINTS_TICK_MS);
    this.ttsTimer = setInterval(() => void this.runTts(), TTS_TICK_MS);
    this.adWarningTimer = setInterval(() => void this.runAdWarnings(), AD_WARNING_TICK_MS);
    this.rewardOutboxTimer = setInterval(() => void this.runRewardOutbox(), OUTBOX_TICK_MS);
    this.ttsOutboxTimer = setInterval(() => void this.runTtsOutbox(), TTS_OUTBOX_TICK_MS);
  }

  async stop(): Promise<void> {
    if (this.syncTimer) clearInterval(this.syncTimer);
    if (this.tickTimer) clearInterval(this.tickTimer);
    if (this.analyticsTimer) clearInterval(this.analyticsTimer);
    if (this.pointsTimer) clearInterval(this.pointsTimer);
    if (this.ttsTimer) clearInterval(this.ttsTimer);
    if (this.adWarningTimer) clearInterval(this.adWarningTimer);
    if (this.rewardOutboxTimer) clearInterval(this.rewardOutboxTimer);
    if (this.ttsOutboxTimer) clearInterval(this.ttsOutboxTimer);
    // Stop taking events first so nothing new is buffered, then write what is.
    this.socket.stop();
    for (const socket of this.ownerSockets.values()) socket.stop();
    // TTS waits for messages still being queued, so a refused !tts is refunded.
    // Check-ins waiting for their combined confirmation are posted now, and so
    // are frog box replies still waiting for their reveal.
    await Promise.all([
      this.analytics.shutdown(),
      this.points.shutdown(),
      this.tts.shutdown(),
      flushCheckIns(),
      this.frogs.shutdown(),
    ]);
  }

  requestSync(): void {
    if (this.syncing) {
      this.resyncQueued = true;
      return;
    }
    this.syncing = this.sync()
      .catch((err: unknown) => this.ctx.logger.warn({ err }, 'Twitch chat sync failed'))
      .finally(() => {
        this.syncing = null;
        if (this.resyncQueued) {
          this.resyncQueued = false;
          this.requestSync();
        }
      });
  }

  // ── Sync ──────────────────────────────────────────────────────────────────

  private async sync(): Promise<void> {
    if (Date.now() - this.lastPrune > 6 * 3_600_000) {
      this.lastPrune = Date.now();
      void pruneModLog();
      void pruneRewardRedemptions(
        new Date(Date.now() - REWARD_REDEMPTION_KEEP_DAYS * 86_400_000),
      ).catch((err: unknown) =>
        this.ctx.logger.warn({ err }, 'Twitch reward redemption prune failed'),
      );
    }
    const wanted: { guildId: string; config: TwitchChatConfig }[] = [];
    for (const guildId of this.ctx.client.guilds.cache.keys()) {
      if (!(await this.ctx.config.isEnabled(guildId, 'TWITCH_CHAT'))) {
        await this.ctx.redis.del(twitchChatStatusKey(guildId));
        continue;
      }
      wanted.push({ guildId, config: await this.ctx.config.getConfig(guildId, 'TWITCH_CHAT') });
    }

    const account = wanted.length > 0 ? await this.helix.account() : null;
    this.bot = account ? { id: account.twitchUserId, login: account.login } : { id: '', login: '' };
    this.botScopes = account?.scopes ?? [];
    if (!account || wanted.every((w) => !w.config.channel)) {
      this.stopAll();
      this.lostChannels = new Map();
      for (const { guildId, config } of wanted) {
        await this.writeStatus(guildId, {
          channel: config.channel,
          connected: false,
          isModerator: null,
          live: false,
          broadcaster: 'missing',
          problem: !account
            ? 'Connect the bot’s Twitch account.'
            : 'Set the Twitch channel to join.',
        });
      }
      return;
    }

    const logins = [
      ...new Set(wanted.flatMap((w) => (w.config.channel ? [w.config.channel] : []))),
    ];
    const users = await this.helix.usersByLogin(logins);
    const idByLogin = new Map(users.map((u) => [u.login.toLowerCase(), u.id]));

    const claims = new Map<
      string,
      { guildId: string; config: TwitchChatConfig; login: string }[]
    >();
    for (const { guildId, config } of wanted) {
      const login = config.channel;
      const broadcasterId = login ? idByLogin.get(login) : undefined;
      if (!login || !broadcasterId) {
        await this.writeStatus(guildId, {
          channel: login,
          connected: false,
          isModerator: null,
          live: false,
          broadcaster: 'missing',
          problem: login
            ? `Twitch has no channel called “${login}”.`
            : 'Set the Twitch channel to join.',
        });
        continue;
      }
      claims.set(broadcasterId, [...(claims.get(broadcasterId) ?? []), { guildId, config, login }]);
    }

    // One server per channel: never whichever server happens to come last.
    const next = new Map<string, ChannelState>();
    const contested = new Set<string>();
    const lost = new Map<string, string>();
    for (const [broadcasterId, list] of claims) {
      let chosen = list[0];
      if (!chosen) continue;
      if (list.length > 1) {
        contested.add(broadcasterId);
        const ownerId = await this.channelOwner(
          broadcasterId,
          chosen.login,
          list.map((claim) => claim.guildId),
        );
        // The owner may be a server that isn't serving it right now (Twitch
        // paused there, or bound to it while it names another channel): then
        // nobody here gets the channel.
        chosen = list.find((claim) => claim.guildId === ownerId);
        for (const other of list) {
          if (other === chosen) continue;
          lost.set(other.guildId, other.login);
          this.ctx.logger.warn(
            { channel: other.login, guildId: other.guildId, servedFor: chosen?.guildId ?? null },
            'Twitch channel named by more than one server; skipped',
          );
          await this.writeStatus(other.guildId, {
            channel: other.login,
            connected: false,
            isModerator: null,
            live: false,
            broadcaster: 'missing',
            problem: channelTakenProblem(other.login),
          });
        }
        if (!chosen) continue;
      }
      const { guildId, config, login } = chosen;
      // Chat state (cooldowns, nukes, votes) never carries over to another server.
      const old = this.channels.get(broadcasterId);
      const previous = old?.guildId === guildId ? old : undefined;
      next.set(broadcasterId, {
        guildId,
        login,
        broadcasterId,
        config,
        publicHome: await this.publicHome(login, guildId),
        blocked: compileBlockedTerms(config.blockedTerms),
        keywords: compileKeywords(config.keywords),
        live: previous?.live ?? false,
        timerLastSent: previous?.timerLastSent ?? new Map(),
        timerLines: previous?.timerLines ?? new Map(),
        timerIndex: previous?.timerIndex ?? new Map(),
        timerMode: previous?.timerMode ?? null,
        timerLastAny: previous?.timerLastAny ?? 0,
        lastAlertAt: previous?.lastAlertAt ?? 0,
        cooldowns: previous?.cooldowns ?? new Map(),
        permits: previous?.permits ?? new Map(),
        offences: previous?.offences ?? new Map(),
        history: previous?.history ?? new ChatHistory(),
        radiation: previous?.radiation ?? [],
        votekick: previous?.votekick ?? null,
        voteskip: previous?.voteskip ?? null,
        filesay: previous?.filesay ?? null,
        thanked: previous?.thanked ?? new Set(),
        stream: previous?.stream ?? null,
        liveStream: previous?.liveStream ?? null,
        channelInfo: previous?.channelInfo ?? null,
      });
    }
    const before = this.channels;
    this.channels = next;
    this.contested = contested;
    this.lostChannels = lost;

    // The bot-made TTS reward is switched off on Twitch with TTS (and back on).
    for (const [id, state] of next) {
      const old = before.get(id);
      if (old) void this.tts.followRewardSwitch(old.config.tts, state);
    }

    // Live state, so commands/timers know whether we're streaming.
    for (const state of this.channels.values()) {
      const stream = await this.stream(state);
      state.live = Boolean(stream) || justWentLive(state, Date.now());
      if (!state.live) state.liveStream = null;
      if (stream?.game_name)
        await trackGame(state.broadcasterId, stream.game_name, Date.parse(stream.started_at));
    }

    if (this.channels.size === 0) {
      this.stopAll();
      return;
    }
    if (!this.socket.running) {
      this.subscribed.clear();
      this.socket.start();
    } else if (this.socket.sessionId) {
      await this.subscribeBot(this.socket.sessionId);
    }
    await this.syncOwners();
    await this.reportStatuses();
  }

  /**
   * The server that owns a channel several servers name, by the same rule the
   * dashboard enforces (twitchChannelOwner: the broadcaster's binding, else
   * the server that named it first), so a restart or the order servers load
   * in never changes who gets it. Undefined: none of these servers owns it.
   */
  private async channelOwner(
    broadcasterId: string,
    login: string,
    guildIds: string[],
  ): Promise<string | undefined> {
    const db = this.ctx.prisma;
    try {
      return (await twitchChannelOwner(db, login))?.guildId;
    } catch (err) {
      this.ctx.logger.warn({ err, channel: login }, 'Twitch channel owner lookup failed');
    }
    const [account, rows] = await Promise.all([
      db.twitchAccount
        .findUnique({
          where: { id: broadcasterAccountId(broadcasterId) },
          select: { guildId: true },
        })
        .catch(() => null),
      db.guildModuleConfig
        .findMany({
          where: { guildId: { in: guildIds }, module: 'TWITCH_CHAT' },
          select: { guildId: true, createdAt: true },
        })
        .catch(() => []),
    ]);
    return pickChannelOwner(guildIds, {
      bound: account?.guildId ?? null,
      current: this.channels.get(broadcasterId)?.guildId ?? null,
      since: new Map(rows.map((row) => [row.guildId, row.createdAt.getTime()])),
    });
  }

  /**
   * The homepage channel, when `login` is it and `guildId` is the server it
   * belongs to: then chat links use the short addresses (/commands, ...),
   * which the web serves for that server only. Asked even when just one
   * server names the channel, since the owner may be a server bound to it
   * that names another channel. A failed lookup keeps the long links: they
   * always work (redirecting to the short ones when those are right).
   */
  private async publicHome(login: string, guildId: string): Promise<string | null> {
    const home = homepageChannelLogin();
    if (!home || login.toLowerCase() !== home) return null;
    try {
      return (await twitchChannelOwner(this.ctx.prisma, home))?.guildId === guildId ? home : null;
    } catch (err) {
      this.ctx.logger.warn({ err, channel: home }, 'Twitch homepage channel owner lookup failed');
      return null;
    }
  }

  private mayUseBroadcaster(state: ChannelState, account: { guildId: string | null } | null) {
    return broadcasterUsableBy(account, state.guildId, this.contested.has(state.broadcasterId));
  }

  private stopAll(): void {
    this.channels.clear();
    this.socket.stop();
    this.subscribed.clear();
    for (const socket of this.ownerSockets.values()) socket.stop();
    this.ownerSockets.clear();
    this.ownerSubscribed.clear();
    this.ownerActive.clear();
    this.ownerScopes.clear();
  }

  private async onBotSession(sessionId: string, migrated: boolean): Promise<void> {
    if (migrated) return;
    this.subscribed.clear();
    await this.subscribeBot(sessionId);
    await this.reportStatuses();
  }

  /**
   * Subscribe; the first chat error (if any) and the types that took (202, or
   * 409 already there). Pass `active` to see each type the moment it takes.
   */
  private async subscribeWith(
    helix: TwitchHelix,
    sessionId: string,
    subscriptions: [string, string, Record<string, string>][],
    active: Set<string> = new Set<string>(),
  ): Promise<{ firstError: string | null; active: Set<string> }> {
    let firstError: string | null = null;
    for (const [type, version, condition] of subscriptions) {
      let res = await helix.subscribe(type, version, condition, sessionId);
      // Newer event versions may not be available everywhere yet.
      if (res.status === 400 && version !== '1')
        res = await helix.subscribe(type, '1', condition, sessionId);
      if (res.status === 202 || res.status === 409) {
        active.add(type);
      } else {
        this.ctx.logger.warn(
          { type, status: res.status, message: res.message },
          'Twitch subscription failed',
        );
        if (type === 'channel.chat.message') firstError = res.message ?? `HTTP ${res.status}`;
      }
    }
    return { firstError, active };
  }

  private async subscribeBot(sessionId: string): Promise<void> {
    if (!this.bot.id) return;
    for (const state of this.channels.values()) {
      if (this.subscribed.has(state.broadcasterId)) continue;
      const { firstError: error } = await this.subscribeWith(
        this.helix,
        sessionId,
        botSubscriptions(state.broadcasterId, this.bot.id),
      );
      if (error) {
        this.subscribeErrors.set(state.broadcasterId, error);
      } else {
        this.subscribed.add(state.broadcasterId);
        this.subscribeErrors.delete(state.broadcasterId);
        this.ctx.logger.info({ channel: state.login }, 'Twitch chat joined');
      }
    }
  }

  /** One socket per broadcaster who connected their own account. */
  private async syncOwners(): Promise<void> {
    const wanted = new Set<string>();
    for (const state of this.channels.values()) {
      const helix =
        this.ownerHelix.get(state.broadcasterId) ??
        new TwitchHelix(this.ctx.prisma, broadcasterAccountId(state.broadcasterId));
      const account = await helix.account();
      if (!account || !this.mayUseBroadcaster(state, account)) continue;
      if (account.guildId === null) await this.bindLegacyBroadcaster(state, account.id);
      this.ownerHelix.set(state.broadcasterId, helix);
      wanted.add(state.broadcasterId);
      // A reconnect that granted (or dropped) scopes restarts the socket, so
      // new subscriptions (Twitch goals) start within one sync, no restart.
      const scopes = [...account.scopes];
      const signature = ownerScopeSignature(scopes);
      const running = this.ownerSockets.get(state.broadcasterId);
      if (running) {
        if (this.ownerScopes.get(state.broadcasterId) === signature) continue;
        this.ctx.logger.info(
          { channel: state.login },
          'Twitch broadcaster scopes changed; reconnecting their events',
        );
        this.stopOwner(state.broadcasterId);
      }
      const broadcasterId = state.broadcasterId;
      const socket: EventSubSocket = new EventSubSocket(
        {
          onSession: async (sessionId, migrated) => {
            // A socket that was replaced (scopes changed) doesn't speak for the new one.
            const mine = () => this.ownerSockets.get(broadcasterId) === socket;
            if (migrated || !mine()) return;
            this.ownerSubscribed.delete(broadcasterId);
            // Each type counts as live as soon as Twitch takes it, so chat
            // stops counting cheers the moment channel.bits.use is on (no
            // window where both count the same cheer).
            const active = new Set<string>();
            this.ownerActive.set(broadcasterId, active);
            await this.subscribeWith(
              helix,
              sessionId,
              broadcasterSubscriptions(broadcasterId, scopes),
              active,
            );
            if (!mine()) return;
            this.ownerSubscribed.add(broadcasterId);
            const current = this.channels.get(broadcasterId);
            if (current && active.has('channel.goal.progress'))
              seedTwitchGoals(this, current, helix);
          },
          onNotification: (type, event, messageId) =>
            this.onEvent(type, event as Record<string, unknown>, messageId),
        },
        this.ctx.logger,
      );
      this.ownerSockets.set(broadcasterId, socket);
      this.ownerScopes.set(broadcasterId, signature);
      socket.start();
    }
    for (const id of [...this.ownerSockets.keys()]) {
      if (wanted.has(id)) continue;
      this.stopOwner(id);
      this.ownerHelix.delete(id);
    }
  }

  /** Stop a broadcaster's socket and forget what it was subscribed to. */
  private stopOwner(broadcasterId: string): void {
    this.ownerSockets.get(broadcasterId)?.stop();
    this.ownerSockets.delete(broadcasterId);
    this.ownerSubscribed.delete(broadcasterId);
    this.ownerActive.delete(broadcasterId);
    this.ownerScopes.delete(broadcasterId);
  }

  /**
   * The EventSub types the broadcaster's own socket holds right now. None
   * while the socket is between sessions (restart() and stop() clear its
   * session id), so chat counts cheers again during a reconnect.
   */
  broadcasterEvents(state: ChannelState): ReadonlySet<string> {
    if (!this.ownerSockets.get(state.broadcasterId)?.sessionId) return EMPTY_SET;
    return this.ownerActive.get(state.broadcasterId) ?? EMPTY_SET;
  }

  /**
   * A broadcaster account connected before accounts were bound to a server
   * (and not matched by the migration's backfill) is bound to the server using
   * it the first time the bot uses it, while that server is the only one
   * holding a claim on the channel. From then on it works only for that
   * server, whoever else names the channel later.
   */
  private async bindLegacyBroadcaster(state: ChannelState, accountId: string): Promise<void> {
    try {
      const bound = await bindUnboundTwitchBroadcaster(
        this.ctx.prisma,
        { id: accountId, login: state.login },
        state.guildId,
      );
      if (bound) {
        this.ctx.logger.info(
          { channel: state.login, guildId: state.guildId },
          'Twitch broadcaster account bound to its server',
        );
      }
    } catch (err) {
      this.ctx.logger.warn({ err, channel: state.login }, 'Binding the broadcaster account failed');
    }
  }

  /** The broadcaster's API client, only for the server their account belongs to. */
  async broadcasterHelix(state: ChannelState): Promise<TwitchHelix | null> {
    const helix =
      this.ownerHelix.get(state.broadcasterId) ??
      new TwitchHelix(this.ctx.prisma, broadcasterAccountId(state.broadcasterId));
    return this.mayUseBroadcaster(state, await helix.account()) ? helix : null;
  }

  private async reportStatuses(): Promise<void> {
    const moderated = this.bot.id ? await this.helix.moderatedChannelIds(this.bot.id) : null;
    const botNeedsReconnect = TWITCH_BOT_SCOPES.some((scope) => !this.botScopes.includes(scope));
    for (const state of this.channels.values()) {
      const isModerator = moderated
        ? moderated.has(state.broadcasterId) || state.broadcasterId === this.bot.id
        : null;
      const connected = this.subscribed.has(state.broadcasterId);
      const row = await prisma.twitchAccount.findUnique({
        where: { id: broadcasterAccountId(state.broadcasterId) },
        select: { scopes: true, guildId: true },
      });
      const owner = row && this.mayUseBroadcaster(state, row) ? row : null;
      const broadcaster = !owner
        ? 'missing'
        : TWITCH_BROADCASTER_SCOPES.some((scope) => !owner.scopes.includes(scope))
          ? 'needs-reconnect'
          : 'connected';
      let problem: string | null = null;
      if (isModerator === false) {
        problem = `${this.bot.login} isn’t a moderator in ${state.login}’s chat yet. Have ${state.login} type /mod ${this.bot.login} in chat.`;
      } else if (!connected) {
        const error = this.subscribeErrors.get(state.broadcasterId);
        problem = error
          ? `Twitch refused to let the bot read chat: ${error}`
          : 'Connecting to Twitch chat…';
      }
      await this.writeStatus(state.guildId, {
        channel: state.login,
        connected,
        isModerator,
        live: state.live,
        broadcaster,
        problem,
        botNeedsReconnect,
      });
    }
  }

  private async writeStatus(
    guildId: string,
    status: Omit<TwitchChatStatus, 'checkedAt' | 'botLogin' | 'botNeedsReconnect'> & {
      botNeedsReconnect?: boolean;
    },
  ): Promise<void> {
    const value: TwitchChatStatus = {
      checkedAt: new Date().toISOString(),
      botLogin: this.bot.login || null,
      botNeedsReconnect: false,
      ...status,
    };
    await this.ctx.redis
      .set(twitchChatStatusKey(guildId), JSON.stringify(value), 'EX', 600)
      .catch(() => undefined);
  }

  // ── Events ────────────────────────────────────────────────────────────────

  private onEvent(type: string, event: Record<string, unknown>, messageId?: string): void {
    const broadcasterId = String(event.broadcaster_user_id ?? event.to_broadcaster_user_id ?? '');
    const state = this.channels.get(broadcasterId);
    if (!state) return;
    const run = async () => {
      if (type === 'channel.chat.message') {
        const chat = event as unknown as ChatEvent;
        if (chat.chatter_user_id === this.bot.id) return;
        this.analytics.onMessage(state, chat);
        // Shared Chat also delivers partner channels' messages: no points for those.
        const ours =
          !chat.source_broadcaster_user_id ||
          chat.source_broadcaster_user_id === state.broadcasterId;
        if (ours) this.points.onMessage(state, chat);
        if (chat.cheer?.bits) this.analytics.onBits(state, chat.cheer.bits);
        if (chat.cheer?.bits && ours) {
          this.points.onBits(
            state,
            {
              id: chat.chatter_user_id,
              login: chat.chatter_user_login,
              name: chat.chatter_user_name,
            },
            chat.cheer.bits,
          );
        }
        if (chat.cheer?.bits) {
          await handleBits(
            this,
            state,
            {
              id: chat.chatter_user_id,
              login: chat.chatter_user_login,
              name: chat.chatter_user_name,
            },
            chat.cheer.bits,
            chat.message.text,
          );
        }
        let moderated = false;
        try {
          moderated = await handleChatMessage(this, state, chat);
        } finally {
          // After moderation, so a cheer whose message the bot just removed
          // (nuke radiation, blocked term, filter) isn't read out. In the
          // background; never throws.
          if (chat.cheer?.bits && ours && !moderated) {
            ttsOnCheer(this, state, chat);
            bonkOnCheer(this, state, chat);
            modelOnCheer(this, state, chat);
          }
          // Bits count toward goals even when the message was removed (they
          // were spent); only its text is dropped from the alert.
          if (chat.cheer?.bits && ours) alertsOnCheer(this, state, chat, { moderated });
        }
      } else if (type === 'channel.chat.notification') {
        this.analytics.onNotification(state, event as never);
        this.points.onNotification(state, event as never);
        ttsOnNotification(this, state, event as never);
        bonkOnNotification(this, state, event as never);
        modelOnNotification(this, state, event as never);
        alertsOnNotification(this, state, event as never);
        await handleNotification(this, state, event as never);
      } else {
        this.analytics.onChannelEvent(state, type, event);
        this.points.onChannelEvent(state, type, event);
        // Follows, raids and rewards throw things at the model and play its
        // animations (both in the background).
        bonkOnChannelEvent(this, state, type, event);
        modelOnChannelEvent(this, state, type, event);
        // Stream Alerts: follows, raids, Twitch goals and Bits use (background).
        alertsOnChannelEvent(this, state, type, event, messageId);
        await handleChannelEvent(this, state, type, event);
      }
    };
    void run().catch((err: unknown) =>
      this.ctx.logger.warn({ err, type }, 'Twitch event handling failed'),
    );
  }

  // ── Sending & moderation ──────────────────────────────────────────────────

  async say(state: ChannelState, message: string, replyTo?: string): Promise<boolean> {
    return (await this.send(state, message, replyTo)) === 'sent';
  }

  async send(state: ChannelState, message: string, replyTo?: string): Promise<SendResult> {
    if (!this.bot.id || !message.trim()) return 'failed';
    if (!this.sendBudget.take(state.broadcasterId, Date.now())) {
      this.ctx.logger.warn({ channel: state.login }, 'Twitch chat send skipped (rate limit)');
      return 'budget';
    }
    const result = await this.helix.sendMessage(state.broadcasterId, this.bot.id, message, replyTo);
    if (!result.ok)
      this.ctx.logger.warn(
        { channel: state.login, reason: result.reason },
        'Twitch chat send failed',
      );
    return result.ok ? 'sent' : 'failed';
  }

  async respond(
    state: ChannelState,
    chatter: Chatter | null,
    message: string,
    type: TwitchResponseType,
    options: { publicFallback?: boolean } = {},
  ): Promise<void> {
    if (!message.trim()) return;
    if (!chatter || type === 'say') {
      await this.say(state, message);
      return;
    }
    if (type === 'reply' && chatter.messageId) {
      await this.say(state, message, chatter.messageId);
      return;
    }
    if (type === 'whisper') {
      if (chatter.id && (await this.helix.whisper(this.bot.id, chatter.id, message))) return;
      // A private-only message (a cooldown notice) never ends up in chat.
      if (options.publicFallback === false) return;
      // Whispers need a phone-verified bot account; fall back to a reply.
      if (chatter.id) {
        await this.say(state, message, chatter.messageId);
        return;
      }
    }
    await this.say(state, `@${chatter.name}, ${message}`);
  }

  async punish(
    state: ChannelState,
    chatter: { id: string; login: string; messageId?: string },
    action: 'delete' | 'timeout' | 'ban',
    seconds: number,
    reason: string,
  ): Promise<boolean> {
    if (!this.bot.id || !chatter.id || chatter.id === state.broadcasterId) return false;
    if (action === 'delete') {
      return chatter.messageId
        ? this.helix.deleteMessage(state.broadcasterId, this.bot.id, chatter.messageId)
        : false;
    }
    return this.helix.ban(
      state.broadcasterId,
      this.bot.id,
      chatter.id,
      action === 'ban' ? null : seconds,
      reason,
    );
  }

  log(state: ChannelState, entry: ModLogEntry): Promise<string | null> {
    this.analytics.onModeration(state, entry);
    return writeModLog(state.guildId, entry);
  }

  /** The live state for a channel (states are rebuilt on every sync). */
  channelState(broadcasterId: string): ChannelState | undefined {
    return this.channels.get(broadcasterId);
  }

  dashboardUrl(path: string): string | null {
    const base = (process.env.DASHBOARD_URL ?? process.env.AUTH_URL ?? '').replace(/\/+$/, '');
    return base ? `${base}${path}` : null;
  }

  // ── Stream info (cached) ──────────────────────────────────────────────────

  async stream(state: ChannelState): Promise<HelixStream | null> {
    if (
      state.stream &&
      Date.now() - state.stream.at < streamCacheMs(state.stream.value, state.live)
    )
      return state.stream.value;
    const value = await this.helix.stream(state.broadcasterId);
    if (value === undefined) return state.stream?.value ?? null;
    state.stream = { at: Date.now(), value };
    return value;
  }

  async channel(state: ChannelState): Promise<HelixChannel | null> {
    if (state.channelInfo && Date.now() - state.channelInfo.at < STREAM_CACHE_MS)
      return state.channelInfo.value;
    const value = await this.helix.channel(state.broadcasterId);
    state.channelInfo = { at: Date.now(), value };
    return value;
  }

  // ── Variables ─────────────────────────────────────────────────────────────

  variables(
    state: ChannelState,
    chatter: Chatter | null,
    args: string[],
    extra: { commandId?: string; bits?: number; values?: Record<string, string | number> } = {},
  ): VariableContext {
    return {
      user: chatter?.name ?? '',
      args,
      channel: state.login,
      msgId: chatter?.messageId,
      bits: extra.bits,
      extra: extra.values,
      lookup: (name, arg, ctx) => this.lookup(state, chatter, name, arg, ctx, extra.commandId),
    };
  }

  private async userFor(state: ChannelState, chatter: Chatter | null, login: string) {
    const name = stripAt(login).toLowerCase();
    if (chatter && name === chatter.login)
      return { id: chatter.id, login: chatter.login, created_at: undefined as string | undefined };
    const [user] = await this.helix.usersByLogin([name]);
    return user ?? null;
  }

  private async lookup(
    state: ChannelState,
    chatter: Chatter | null,
    name: string,
    arg: string,
    ctx: VariableContext,
    commandId?: string,
  ): Promise<string | null> {
    const integrations = state.config.integrations;
    switch (name) {
      case 'uptime': {
        const stream = await this.stream(state);
        return stream ? formatUptime(Date.now() - Date.parse(stream.started_at)) : 'offline';
      }
      case 'downtime': {
        if (state.live) return 'live now';
        const at = Number(await redis.get(lastOfflineKey(state.broadcasterId)).catch(() => null));
        return at ? formatSpan(Date.now() - at) : 'a while';
      }
      case 'game':
        return (await this.channel(state))?.game_name || 'no category';
      case 'title':
        return (await this.channel(state))?.title || 'no title';
      case 'gamesplayed':
        return describeGamesPlayed(await readStreamRecord(state.broadcasterId)) || 'nothing yet';
      case 'viewers':
        return String((await this.stream(state))?.viewer_count ?? 0);
      case 'followers':
      case 'followcount':
        return String((await this.helix.followerCount(state.broadcasterId)) ?? 0);
      case 'subcount': {
        const owner = await this.broadcasterHelix(state);
        if (!owner) return 'unknown';
        return String((await owner.subscriberCount(state.broadcasterId)) ?? 0);
      }
      case 'botuptime':
        return formatSpan(Date.now() - this.startedAt);
      case 'chatters': {
        const chatters = await this.helix.chatters(state.broadcasterId, this.bot.id);
        return String(chatters?.total ?? 0);
      }
      case 'randomchatter':
      case 'randomuser': {
        const chatters = await this.helix.chatters(state.broadcasterId, this.bot.id);
        const list = chatters?.logins.filter((login) => login !== this.bot.login) ?? [];
        return list[Math.floor(Math.random() * list.length)] ?? state.login;
      }
      case 'followage':
      case 'followdate': {
        const who = arg || touser(ctx);
        const user = await this.userFor(state, chatter, who);
        if (!user) return `no user called ${who}`;
        const at = await this.helix.followedAt(state.broadcasterId, user.id);
        if (at === undefined) return 'unknown';
        if (at === null) return `${user.login} isn’t following`;
        return name === 'followage' ? formatFollowAge(at) : formatDate(at);
      }
      case 'accountage':
      case 'accountdate': {
        const who = arg || touser(ctx);
        const user = await this.userFor(state, chatter, who);
        const created =
          user?.created_at ??
          (user ? (await this.helix.usersById([user.id]))[0]?.created_at : undefined);
        if (!created) return `no user called ${who}`;
        return name === 'accountage'
          ? formatFollowAge(new Date(created))
          : formatDate(new Date(created));
      }
      case 'count': {
        if (arg) return String(await addCounter(state.guildId, arg, 1));
        return commandId ? String(await addCounter(state.guildId, `cmd:${commandId}`, 1)) : null;
      }
      case 'points':
      case 'pointsrank':
      case 'watchtime': {
        // $(points name), else the first word after the command, else the
        // caller themselves (by id, so display names never matter).
        const who = stripAt(arg || ctx.args[0] || '').toLowerCase();
        let userId = chatter && (!who || who === chatter.login) ? chatter.id : null;
        if (!userId && who) {
          userId =
            (await findViewerByLogin(state.guildId, who))?.userId ??
            (await this.userFor(state, chatter, who))?.id ??
            null;
          if (!userId) return `no user called ${who}`;
        }
        const row = userId ? await getViewer(state.guildId, userId) : null;
        if (name === 'watchtime') return formatWatchTime(row?.watchSeconds ?? 0);
        if (name === 'points') return formatPoints(row?.points ?? 0);
        const exclude = [...state.config.points.ignored, this.bot.login.toLowerCase()];
        return row && row.points > 0
          ? `#${formatPoints(await pointsRank(state.guildId, row.points, exclude))}`
          : 'unranked';
      }
      case 'pointsname':
        return state.config.points.name;
      case 'getcount':
        return arg ? String(await getCounter(state.guildId, arg)) : null;
      case 'quote': {
        const quote = await findQuote(state.guildId, arg);
        return quote ? formatQuote(quote) : 'no quotes yet';
      }
      case 'dadjoke':
        return dadJoke();
      case 'fact':
        return randomFact();
      case 'weather':
        return weather(arg);
      case 'customapi':
      case 'urlfetch':
        return customApi(arg);
      case 'twitchemotes':
        return (await this.helix.channelEmotes(state.broadcasterId)).join(' ') || 'no emotes';
      case '7tvemotes':
        return (await sevenTvEmotes(state.broadcasterId)).join(' ') || 'no 7TV emotes';
      case 'bttvemotes':
        return (await bttvEmotes(state.broadcasterId)).join(' ') || 'no BTTV emotes';
      case 'ffzemotes':
        return (await ffzEmotes(state.broadcasterId)).join(' ') || 'no FFZ emotes';
      case 'youtube':
        return latestYouTube(arg || integrations.youtubeChannelId);
      case 'tiktok':
        return latestTikTok(arg || integrations.tiktokUser);
      case 'mastodon':
        return latestMastodon(arg || integrations.mastodon);
      case 'lastfm':
        return lastFm(arg || integrations.lastfmUser);
      case 'leagueoflegends':
      case 'league':
        return leagueRank(arg || integrations.riotId, integrations.riotRegion);
      case 'teamfighttactics':
      case 'tft':
        return tftRank(arg || integrations.riotId, integrations.riotRegion);
      case 'valorant':
        return valorantRank(arg || integrations.riotId, integrations.valorantRegion);
      default:
        return null;
    }
  }

  // ── Analytics ─────────────────────────────────────────────────────────────

  private async runAnalytics(): Promise<void> {
    // Stream Alerts' total goals check Twitch's numbers (paced, in the background).
    for (const state of this.channels.values()) streamAlertsTick(this, state);
    await this.analytics.flush();
    await this.analytics.tick([...this.channels.values()]);
  }

  // ── Points ────────────────────────────────────────────────────────────────

  private async runPoints(): Promise<void> {
    await this.points.tick(
      [...this.channels.values()].filter((state) => this.subscribed.has(state.broadcasterId)),
    );
  }

  // ── Text to speech ────────────────────────────────────────────────────────

  private async runTts(): Promise<void> {
    // tick() skips while the previous one runs, and logs its own failures.
    await this.tts
      .tick([...this.channels.values()])
      .catch((err: unknown) => this.ctx.logger.warn({ err }, 'Twitch TTS tick failed'));
  }

  /** The overlay started reading a message: the stream pet shows it too. */
  private onTtsStarted(raw: string): void {
    // Tracked, so a restart lets it finish; never throws.
    void this.tts.guard(() => tellPet(this, [...this.channels.values()], raw));
  }

  // ── Ad break warnings ─────────────────────────────────────────────────────

  /**
   * Web redemptions: check, announce or refund. Until the bot account is
   * known nothing could be posted, so only stale rows are refunded then.
   */
  private async runRewardOutbox(): Promise<void> {
    // tick() never throws and runs again if nudged while busy.
    await this.rewardOutbox.tick(this.bot.id ? [...this.channels.values()] : []);
  }

  /**
   * Web TTS: check, then queue like !tts, or refund. Until the bot account is
   * known nothing could be posted, so only stale requests are refunded then.
   */
  private async runTtsOutbox(): Promise<void> {
    // tick() never throws and runs again if nudged while busy.
    await this.ttsOutbox.tick(this.bot.id ? [...this.channels.values()] : []);
  }

  private async runAdWarnings(): Promise<void> {
    // tick() skips while the previous one runs, and logs its own failures.
    await this.adWarnings
      .tick([...this.channels.values()].filter((state) => this.subscribed.has(state.broadcasterId)))
      .catch((err: unknown) => this.ctx.logger.warn({ err }, 'Twitch ad warning tick failed'));
  }

  // ── Timers ────────────────────────────────────────────────────────────────

  private async runTimers(): Promise<void> {
    const now = Date.now();
    for (const state of this.channels.values()) {
      if (!this.subscribed.has(state.broadcasterId)) continue;
      const schedule: TimerSchedule = {
        lastSent: state.timerLastSent,
        lines: state.timerLines,
        mode: state.timerMode,
        lastAny: state.timerLastAny,
        lastAlert: state.lastAlertAt,
        gapMs: state.config.timerOptions.gapMinutes * 60_000,
      };
      // One timer per tick at most, kept the channel's gap away from the bot's
      // last timer or alert (no bursts on going live, no piling onto alerts).
      const timer = pickDueTimer(state.config.timers, state.live, now, schedule);
      if (timer) markTimerSent(schedule, timer.id, now);
      state.timerMode = schedule.mode;
      state.timerLastAny = schedule.lastAny;
      if (!timer) continue;
      const index = (state.timerIndex.get(timer.id) ?? 0) % timer.messages.length;
      state.timerIndex.set(timer.id, index + 1);
      const template = timer.messages[index] ?? '';
      const message = await renderTwitchTemplate(template, this.variables(state, null, []));
      await this.say(state, message).catch(() => undefined);
    }
  }

  // ── Dashboard commands ────────────────────────────────────────────────────

  private async onDashboardCommand(raw: string): Promise<void> {
    let command: {
      guildId: string;
      type: string;
      payload?: Record<string, unknown>;
      requestId?: string;
    };
    try {
      command = JSON.parse(raw) as typeof command;
    } catch {
      return;
    }
    if (!command.requestId) return;
    const state = [...this.channels.values()].find((s) => s.guildId === command.guildId);
    if (!state) {
      // A server whose channel belongs to another server hears why at once,
      // instead of waiting for the dashboard's "the bot didn't answer".
      const lost = this.lostChannels.get(command.guildId);
      if (lost) {
        const result: TtsCommandResult = {
          ok: false,
          message: `${channelTakenProblem(lost)} The bot doesn’t act in that chat for this server.`,
        };
        await redis
          .set(twitchCommandResultKey(command.requestId), JSON.stringify(result), 'EX', 60)
          .catch(() => undefined);
      }
      return;
    }
    let result: TtsCommandResult;
    try {
      result = await this.runDashboardCommand(state, command.type, command.payload ?? {});
    } catch (err) {
      result = { ok: false, message: err instanceof Error ? err.message : 'Something went wrong.' };
    }
    await redis
      .set(twitchCommandResultKey(command.requestId), JSON.stringify(result), 'EX', 60)
      .catch(() => undefined);
  }

  private async runDashboardCommand(
    state: ChannelState,
    type: string,
    payload: Record<string, unknown>,
  ): Promise<TtsCommandResult> {
    const actor = `dashboard:${String(payload.actor ?? '')}`;
    if (type === 'nuke') {
      const args = [String(payload.phrase ?? '')];
      args.push(`${Number(payload.scrollback ?? 60)}s`);
      const action = String(payload.action ?? 'timeout');
      args.push(action === 'timeout' ? `${Number(payload.seconds ?? 600)}s` : action);
      if (Number(payload.radiation ?? 0) > 0) args.push(`-r=${Number(payload.radiation)}s`);
      const spec = parseNuke(args);
      if ('error' in spec) return { ok: false, message: spec.error };
      const { count } = await runNuke(this, state, spec, actor);
      return { ok: true, message: `Nuked ${count} chatter${count === 1 ? '' : 's'}.` };
    }
    if (type === 'rollback') {
      const log = await prisma.twitchModLog.findFirst({
        where: { id: String(payload.logId ?? ''), guildId: state.guildId, kind: 'nuke' },
      });
      if (!log) return { ok: false, message: 'That nuke wasn’t found.' };
      const data = (log.data ?? {}) as { users?: { id: string; login: string }[]; action?: string };
      state.radiation = state.radiation.filter((r) => r.logId !== log.id);
      if (data.action === 'delete')
        return {
          ok: true,
          message: 'Deleted messages can’t be restored, but the radiation is stopped.',
        };
      let undone = 0;
      for (const user of data.users ?? []) {
        if (await this.helix.unban(state.broadcasterId, this.bot.id, user.id)) undone++;
      }
      await writeModLog(state.guildId, {
        kind: 'rollback',
        action: 'unban',
        detail: `Undid nuke “${String((log.data as { phrase?: string })?.phrase ?? '')}” for ${undone} chatter${undone === 1 ? '' : 's'}`,
        actor,
      });
      return {
        ok: true,
        message: `Lifted ${undone} timeout${undone === 1 ? '' : 's'}/ban${undone === 1 ? '' : 's'}.`,
      };
    }
    if (type === 'say') {
      const message = String(payload.message ?? '').trim();
      if (!message) return { ok: false, message: 'Write a message.' };
      await this.say(state, message.slice(0, 500));
      return { ok: true, message: 'Sent.' };
    }
    if (type === 'deckSay') {
      // A Frog Deck button (pressed by the streamer or a mod): its message is
      // checked against the channel's blocked terms like chat is.
      const message = String(payload.message ?? '').trim().slice(0, 300);
      if (!message) return { ok: false, message: 'The button has no message.' };
      if (findBlockedTerm(state.blocked, message, `deck:${state.login}`)) {
        return { ok: false, message: 'That message has a blocked term, so the bot won’t say it.' };
      }
      const sent = await this.say(state, message);
      return sent
        ? { ok: true, message: 'Sent to chat.' }
        : { ok: false, message: 'Twitch didn’t take the message. Try again in a moment.' };
    }
    if (type === 'shoutout') {
      const login = stripAt(String(payload.login ?? '')).toLowerCase();
      if (!login) return { ok: false, message: 'Give a username.' };
      await shoutout(this, state, login);
      return { ok: true, message: `Shouted out ${login}.` };
    }
    if (type === 'ttsTest') {
      const text = String(payload.text ?? '').trim();
      if (!text) return { ok: false, message: 'Write something to read out.' };
      if (!this.bot.id) return { ok: false, message: 'Connect the bot’s Twitch account first.' };
      const result = await this.tts.enqueue(state, {
        source: 'test',
        user: { id: this.bot.id, login: this.bot.login, name: this.bot.login },
        text: text.slice(0, 1000),
        bypassLive: true,
      });
      if (!result.ok) return { ok: false, message: result.reason };
      return {
        ok: true,
        message:
          result.status === 'pending'
            ? 'Queued. It waits for approval like any other message.'
            : `Queued (#${result.position}). It plays on the overlay.`,
      };
    }
    if (type === 'ttsReward') return this.tts.syncReward(state, actor);
    if (type === 'ttsControl') {
      const action = String(payload.action ?? '');
      const control = TTS_CONTROLS.find((c): c is TtsControl => c === action);
      if (!control) return { ok: false, message: 'Unknown action.' };
      return this.tts.control(state, control, actor);
    }
    return { ok: false, message: 'Unknown command.' };
  }
}

export { TWITCH_BOT_ACCOUNT_ID };
