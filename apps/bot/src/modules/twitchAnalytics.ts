import { Prisma, prisma } from '@refx/database';
import { BRAND, TWITCH_ANALYTICS_RETENTION_DAYS } from '@refx/shared';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  type MessageCreateOptions,
} from 'discord.js';
import { formatUptime } from '../lib/twitchChat/variables';
import { configuredTextChannel } from '../lib/guildChannel';
import { redis } from '../services/redis';
import type { ChannelState, ChatEvent, ChatRuntime } from './twitchChatRuntime';
import { resetStreamCounters, type ModLogEntry } from './twitchChatData';

/**
 * Twitch analytics (part of TWITCH_CHAT). The chat bot already sees every
 * message and event, so this just counts them:
 *
 * - chat: buffered in memory and flushed every minute (messages per hour,
 *   per chatter per day, first/last seen per chatter);
 * - streams: one row per broadcast, viewers sampled every few minutes;
 * - support: follows, subs, gifts, bits and raids per day and per stream;
 * - growth: follower/sub totals snapshotted hourly;
 * - moderation: the bot's deletes/timeouts/bans per day, by filter.
 *
 * When a stream ends a recap can be posted to a Discord channel. Everything
 * older than a year is pruned daily.
 */

const SAMPLE_EVERY_MS = 5 * 60_000;
const SNAPSHOT_EVERY_MS = 60 * 60_000;
const PRUNE_EVERY_MS = 24 * 60 * 60_000;
/** Treat a stream as over after this many consecutive "offline" checks. */
const OFFLINE_CHECKS_BEFORE_END = 3;
/** A stream.online within this window of an open stream's start is the same stream. */
const SAME_STREAM_MS = 15 * 60_000;
const CHUNK = 500;
const TWITCH_PURPLE = 0x9146ff;

type DailyField = 'follows' | 'subs' | 'giftedSubs' | 'bits' | 'raids' | 'raidViewers';
type StreamField = DailyField | 'modActions';

interface ChatBuffer {
  /** hour (epoch ms) → messages */
  hours: Map<number, number>;
  /** UTC day (YYYY-MM-DD) → userId → { login, count } */
  days: Map<string, Map<string, { login: string; count: number }>>;
  /** Messages and chatters while live, for the open stream. */
  streamMessages: number;
  streamChatters: Set<string>;
}

interface OpenStream {
  id: string;
  streamId: string | null;
  startedAt: number;
  lastSample: number;
  offlineChecks: number;
  /** Helix /streams has reported this broadcast at least once (it lags EventSub at start). */
  seenByHelix: boolean;
}

/** Only count "offline" checks after Helix has seen the stream, or once it's this old. */
const HELIX_GRACE_MS = 10 * 60_000;
/** stream.online with the id of a stream closed this recently resumes it. */
const REOPEN_WITHIN_MS = 30 * 60_000;
/** Most a shutdown waits for analytics (Docker's stop grace is 10s). */
const SHUTDOWN_TIMEOUT_MS = 5_000;

/**
 * Is `info` the same broadcast as `known`? Stream ids decide when both have
 * one; otherwise starts within SAME_STREAM_MS match.
 */
export function sameBroadcast(
  known: { streamId: string | null; startedAt: number },
  info: { streamId: string | null; startedAt: number },
): boolean {
  if (known.streamId && info.streamId) return known.streamId === info.streamId;
  return Math.abs(known.startedAt - info.startedAt) < SAME_STREAM_MS;
}

export const dayKey = (at: number | Date) => new Date(at).toISOString().slice(0, 10);
const dayDate = (key: string) => new Date(`${key}T00:00:00.000Z`);
const hourStart = (at: number) => Math.floor(at / 3_600_000) * 3_600_000;
const streamChattersKey = (id: string) => `twitchanalytics:chatters:${id}`;
const followSeenKey = (guildId: string, userId: string) =>
  `twitchanalytics:follow:${guildId}:${userId}`;

interface Sample {
  0: number;
  1: number;
}

export function averageViewers(samples: Sample[]): number {
  if (samples.length === 0) return 0;
  return Math.round(samples.reduce((sum, s) => sum + s[1], 0) / samples.length);
}

/** Moderation source label for the analytics breakdown, or null when it isn't one. */
export function moderationSource(entry: ModLogEntry): { source: string; count: number } | null {
  if (!['delete', 'timeout', 'ban', 'warning'].includes(entry.action)) return null;
  const data = (entry.data ?? {}) as {
    filter?: string;
    users?: unknown[];
    done?: boolean;
    punished?: number;
  };
  // `done: false` = Twitch refused the action (bot not a mod, target is a mod…).
  if (data.done === false) return null;
  if (entry.kind === 'filter') return { source: `filter:${data.filter ?? 'other'}`, count: 1 };
  if (entry.kind === 'blocked_term') return { source: 'blocked_term', count: 1 };
  if (entry.kind === 'nuke') {
    // `punished` = actions Twitch accepted; `users` = everyone matched (older log rows).
    const count =
      typeof data.punished === 'number'
        ? data.punished
        : Array.isArray(data.users)
          ? data.users.length
          : 0;
    return count > 0 ? { source: 'nuke', count } : null;
  }
  return null;
}

export class TwitchAnalytics {
  private readonly buffers = new Map<string, ChatBuffer>();
  private readonly open = new Map<string, OpenStream | null>();
  /** The last broadcast closed per guild, so a stale Helix answer can't reopen it. */
  private readonly closed = new Map<string, { streamId: string | null; startedAt: number }>();
  /** Per-guild chain: stream open/sample/close never run concurrently. */
  private readonly locks = new Map<string, Promise<void>>();
  private readonly lastSnapshot = new Map<string, number>();
  private lastPrune = 0;
  private flushing: Promise<void> | null = null;
  private stopping = false;

  constructor(private readonly rt: ChatRuntime) {}

  private get logger() {
    return this.rt.ctx.logger;
  }

  private warn(err: unknown, what: string): void {
    this.logger.warn({ err }, `Twitch analytics: ${what}`);
  }

  /**
   * Run `fn` after any stream lifecycle work already queued for this guild.
   * Once shutting down, new work is dropped: an open stream is picked up again
   * (and closed if it ended) by the next process's tick.
   */
  private serial(guildId: string, fn: () => Promise<void>): Promise<void> {
    if (this.stopping) return Promise.resolve();
    const previous = this.locks.get(guildId) ?? Promise.resolve();
    const next = previous.then(fn, fn);
    const settled = next.catch(() => undefined);
    this.locks.set(guildId, settled);
    void settled.then(() => {
      if (this.locks.get(guildId) === settled) this.locks.delete(guildId);
    });
    return next;
  }

  /**
   * Flush, then flush again: the first call may only join a flush that took its
   * snapshot before the caller's moment (e.g. stream.offline), missing later chat.
   */
  private async flushFully(): Promise<void> {
    await this.flush();
    await this.flush();
  }

  /**
   * On shutdown: let open/close work (and its recap) finish, then write
   * everything buffered — but never hold up the process for more than a few
   * seconds (Redis outages queue commands forever; Docker kills after 10s).
   */
  async shutdown(timeoutMs = SHUTDOWN_TIMEOUT_MS): Promise<void> {
    this.stopping = true;
    const work = (async () => {
      await Promise.all([...this.locks.values()]);
      await this.flushFully();
      await Promise.all([...this.locks.values()]);
    })();
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<'timeout'>((resolve) => {
      timer = setTimeout(() => resolve('timeout'), timeoutMs);
    });
    const outcome = await Promise.race([work.then(() => 'done' as const), timeout]);
    clearTimeout(timer);
    if (outcome === 'timeout') this.logger.warn('Twitch analytics: shutdown flush timed out');
  }

  // ── Chat ──────────────────────────────────────────────────────────────────

  onMessage(state: ChannelState, chat: ChatEvent): void {
    const now = Date.now();
    let buffer = this.buffers.get(state.guildId);
    if (!buffer) {
      buffer = { hours: new Map(), days: new Map(), streamMessages: 0, streamChatters: new Set() };
      this.buffers.set(state.guildId, buffer);
    }
    const hour = hourStart(now);
    buffer.hours.set(hour, (buffer.hours.get(hour) ?? 0) + 1);
    const day = dayKey(now);
    let users = buffer.days.get(day);
    if (!users) {
      users = new Map();
      buffer.days.set(day, users);
    }
    const user = users.get(chat.chatter_user_id);
    if (user) user.count += 1;
    else users.set(chat.chatter_user_id, { login: chat.chatter_user_login, count: 1 });
    if (state.live) {
      buffer.streamMessages += 1;
      buffer.streamChatters.add(chat.chatter_user_id);
    }
  }

  /** Write buffered chat counts. Serialised so two flushes never double-count. */
  flush(): Promise<void> {
    if (this.flushing) return this.flushing;
    this.flushing = this.flushAll()
      .catch((err: unknown) => this.warn(err, 'flush failed'))
      .finally(() => {
        this.flushing = null;
      });
    return this.flushing;
  }

  private async flushAll(): Promise<void> {
    const buffers = [...this.buffers.entries()];
    this.buffers.clear();
    for (const [guildId, buffer] of buffers) {
      await this.flushGuild(guildId, buffer).catch((err: unknown) => {
        // The transaction rolled back: keep the counts for the next flush.
        this.restore(guildId, buffer);
        this.warn(err, 'chat flush failed (kept for retry)');
      });
    }
  }

  /** Merge a buffer that failed to write back into the live one. */
  private restore(guildId: string, failed: ChatBuffer): void {
    const live = this.buffers.get(guildId);
    if (!live) {
      this.buffers.set(guildId, failed);
      return;
    }
    for (const [hour, n] of failed.hours) live.hours.set(hour, (live.hours.get(hour) ?? 0) + n);
    for (const [day, users] of failed.days) {
      const liveUsers = live.days.get(day) ?? new Map<string, { login: string; count: number }>();
      for (const [id, u] of users) {
        const existing = liveUsers.get(id);
        if (existing) existing.count += u.count;
        else liveUsers.set(id, { ...u });
      }
      live.days.set(day, liveUsers);
    }
    live.streamMessages += failed.streamMessages;
    for (const id of failed.streamChatters) live.streamChatters.add(id);
  }

  /** All of one guild's chat counts in one transaction: written fully or not at all. */
  private async flushGuild(guildId: string, buffer: ChatBuffer): Promise<void> {
    const open = buffer.streamMessages > 0 ? await this.openStream(guildId) : null;
    await prisma.$transaction(
      async (tx) => {
        await this.writeChat(tx, guildId, buffer);
        if (open) {
          await tx.twitchStream.update({
            where: { id: open.id },
            data: { messages: { increment: buffer.streamMessages } },
          });
        }
      },
      { timeout: 30_000, maxWait: 10_000 },
    );
    if (open && buffer.streamChatters.size > 0) {
      const key = streamChattersKey(open.id);
      await redis.sadd(key, ...buffer.streamChatters).catch(() => undefined);
      await redis.expire(key, 3 * 86_400).catch(() => undefined);
    }
  }

  private async writeChat(
    tx: Prisma.TransactionClient,
    guildId: string,
    buffer: ChatBuffer,
  ): Promise<void> {
    for (const [hour, messages] of buffer.hours) {
      await tx.twitchChatHour.upsert({
        where: { guildId_hour: { guildId, hour: new Date(hour) } },
        create: { guildId, hour: new Date(hour), messages },
        update: { messages: { increment: messages } },
      });
    }

    const now = new Date();
    for (const [day, users] of buffer.days) {
      const list = [...users.entries()];
      let messages = 0;
      let newToday = 0;
      let newEver = 0;
      for (let i = 0; i < list.length; i += CHUNK) {
        const chunk = list.slice(i, i + CHUNK);
        messages += chunk.reduce((sum, [, u]) => sum + u.count, 0);
        const dayRows = Prisma.join(
          chunk.map(
            ([id, u]) => Prisma.sql`(${guildId}, ${day}::date, ${id}, ${u.login}, ${u.count})`,
          ),
        );
        const daily = await tx.$queryRaw<{ inserted: boolean }[]>`
          INSERT INTO "TwitchChatterDay" ("guildId", "day", "userId", "login", "messages")
          VALUES ${dayRows}
          ON CONFLICT ("guildId", "day", "userId") DO UPDATE
            SET "messages" = "TwitchChatterDay"."messages" + EXCLUDED."messages",
                "login" = EXCLUDED."login"
          RETURNING (xmax = 0) AS inserted`;
        newToday += daily.filter((r) => r.inserted).length;

        const everRows = Prisma.join(
          chunk.map(
            ([id, u]) => Prisma.sql`(${guildId}, ${id}, ${u.login}, ${u.count}, ${now}, ${now})`,
          ),
        );
        const ever = await tx.$queryRaw<{ inserted: boolean }[]>`
          INSERT INTO "TwitchChatter" ("guildId", "userId", "login", "messages", "firstSeen", "lastSeen")
          VALUES ${everRows}
          ON CONFLICT ("guildId", "userId") DO UPDATE
            SET "messages" = "TwitchChatter"."messages" + EXCLUDED."messages",
                "login" = EXCLUDED."login",
                "lastSeen" = EXCLUDED."lastSeen"
          RETURNING (xmax = 0) AS inserted`;
        newEver += ever.filter((r) => r.inserted).length;
      }
      const date = dayDate(day);
      await tx.twitchDailyStat.upsert({
        where: { guildId_day: { guildId, day: date } },
        create: { guildId, day: date, messages, chatters: newToday, newChatters: newEver },
        update: {
          messages: { increment: messages },
          chatters: { increment: newToday },
          newChatters: { increment: newEver },
        },
      });
    }
  }

  // ── Support & moderation counters ─────────────────────────────────────────

  private async bump(
    state: ChannelState,
    values: Partial<Record<StreamField, number>>,
  ): Promise<void> {
    const daily: Partial<Record<DailyField, number>> = { ...values };
    delete (daily as Partial<Record<StreamField, number>>).modActions;
    if (Object.keys(daily).length > 0) {
      const day = dayDate(dayKey(Date.now()));
      await prisma.twitchDailyStat.upsert({
        where: { guildId_day: { guildId: state.guildId, day } },
        create: { guildId: state.guildId, day, ...daily },
        update: Object.fromEntries(
          Object.entries(daily).map(([key, n]) => [key, { increment: n }]),
        ),
      });
    }
    const open = state.live ? await this.openStream(state.guildId) : null;
    if (open) {
      await prisma.twitchStream.update({
        where: { id: open.id },
        data: Object.fromEntries(Object.entries(values).map(([key, n]) => [key, { increment: n }])),
      });
    }
  }

  onBits(state: ChannelState, bits: number): void {
    if (bits > 0) void this.bump(state, { bits }).catch((err: unknown) => this.warn(err, 'bits'));
  }

  onNotification(
    state: ChannelState,
    event: {
      notice_type: string;
      sub_gift?: { community_gift_id?: string | null } | null;
      community_sub_gift?: { total: number } | null;
    },
  ): void {
    let values: Partial<Record<StreamField, number>> | null = null;
    switch (event.notice_type) {
      case 'sub':
      case 'resub':
        values = { subs: 1 };
        break;
      case 'sub_gift':
        // Gift bombs are counted once, from community_sub_gift.
        if (event.sub_gift && !event.sub_gift.community_gift_id) values = { giftedSubs: 1 };
        break;
      case 'community_sub_gift':
        if (event.community_sub_gift?.total)
          values = { giftedSubs: event.community_sub_gift.total };
        break;
    }
    if (values) void this.bump(state, values).catch((err: unknown) => this.warn(err, 'subs'));
  }

  onModeration(state: ChannelState, entry: ModLogEntry): void {
    const hit = moderationSource(entry);
    if (!hit) return;
    const day = dayDate(dayKey(Date.now()));
    void prisma.twitchModDaily
      .upsert({
        where: {
          guildId_day_source_action: {
            guildId: state.guildId,
            day,
            source: hit.source,
            action: entry.action,
          },
        },
        create: {
          guildId: state.guildId,
          day,
          source: hit.source,
          action: entry.action,
          count: hit.count,
        },
        update: { count: { increment: hit.count } },
      })
      .then(() => this.bump(state, { modActions: hit.count }))
      .catch((err: unknown) => this.warn(err, 'moderation'));
  }

  /** follow / raid / stream.online / stream.offline / channel.update. */
  onChannelEvent(state: ChannelState, type: string, event: Record<string, unknown>): void {
    const run = async () => {
      switch (type) {
        case 'channel.follow': {
          const userId = typeof event.user_id === 'string' ? event.user_id : '';
          if (!userId) return;
          // Unfollow + refollow fires again; count a follower once a month.
          const fresh = await redis
            .set(followSeenKey(state.guildId, userId), '1', 'EX', 30 * 86_400, 'NX')
            .catch(() => 'OK');
          if (fresh) await this.bump(state, { follows: 1 });
          return;
        }
        case 'channel.raid': {
          const viewers = typeof event.viewers === 'number' ? event.viewers : 0;
          await this.bump(state, { raids: 1, raidViewers: viewers });
          return;
        }
        case 'stream.online': {
          const startedAt = Date.parse(String(event.started_at ?? '')) || Date.now();
          const streamId = typeof event.id === 'string' ? event.id : null;
          const info = await this.rt.channel(state);
          await this.serial(state.guildId, async () => {
            await this.ensureStream(state, {
              streamId,
              startedAt,
              title: info?.title ?? '',
              game: info?.game_name ?? '',
              viewers: null,
              fresh: true,
            });
          });
          return;
        }
        case 'stream.offline':
          await this.serial(state.guildId, async () => {
            await this.flushFully();
            await this.closeStream(state, Date.now());
          });
          return;
        case 'channel.update': {
          const open = state.live ? await this.openStream(state.guildId) : null;
          if (!open) return;
          const title = typeof event.title === 'string' ? event.title : '';
          const game = typeof event.category_name === 'string' ? event.category_name : '';
          await this.updateInfo(open.id, title, game);
        }
      }
    };
    void run().catch((err: unknown) => this.warn(err, type));
  }

  // ── Streams ───────────────────────────────────────────────────────────────

  private async openStream(guildId: string): Promise<OpenStream | null> {
    if (this.open.has(guildId)) return this.open.get(guildId) ?? null;
    const row = await prisma.twitchStream.findFirst({
      where: { guildId, endedAt: null },
      orderBy: { startedAt: 'desc' },
      select: { id: true, streamId: true, startedAt: true, samples: true },
    });
    const samples = (row?.samples as Sample[] | null) ?? [];
    const open = row
      ? {
          id: row.id,
          streamId: row.streamId,
          startedAt: row.startedAt.getTime(),
          lastSample: samples[samples.length - 1]?.[0] ?? 0,
          offlineChecks: 0,
          seenByHelix: samples.length > 0,
        }
      : null;
    this.open.set(guildId, open);
    return open;
  }

  /** Was this broadcast already recorded and closed? (Helix lags stream.offline.) */
  private async alreadyClosed(
    guildId: string,
    info: { streamId: string | null; startedAt: number },
  ): Promise<boolean> {
    const last = this.closed.get(guildId);
    if (last && sameBroadcast(last, info)) return true;
    const row = await prisma.twitchStream.findFirst({
      where: {
        guildId,
        endedAt: { not: null },
        ...(info.streamId
          ? { streamId: info.streamId }
          : {
              startedAt: {
                gte: new Date(info.startedAt - SAME_STREAM_MS),
                lte: new Date(info.startedAt + SAME_STREAM_MS),
              },
            }),
      },
      select: { id: true },
    });
    return Boolean(row);
  }

  /**
   * stream.online for a broadcast we closed in the last half hour (the encoder
   * dropped and Twitch kept the stream id): reopen that row instead of
   * ignoring the rest of the stream.
   */
  private async reopen(
    state: ChannelState,
    info: { streamId: string | null },
  ): Promise<OpenStream | null> {
    if (!info.streamId) return null;
    const row = await prisma.twitchStream.findFirst({
      where: {
        guildId: state.guildId,
        streamId: info.streamId,
        endedAt: { gte: new Date(Date.now() - REOPEN_WITHIN_MS) },
      },
      orderBy: { startedAt: 'desc' },
      select: { id: true, startedAt: true, samples: true },
    });
    if (!row) return null;
    // recapPosted resets so the real end posts a recap with the whole stream's totals.
    await prisma.twitchStream.update({
      where: { id: row.id },
      data: { endedAt: null, recapPosted: false },
    });
    const samples = (row.samples as Sample[] | null) ?? [];
    const reopened: OpenStream = {
      id: row.id,
      streamId: info.streamId,
      startedAt: row.startedAt.getTime(),
      lastSample: samples[samples.length - 1]?.[0] ?? 0,
      offlineChecks: 0,
      seenByHelix: true,
    };
    this.closed.delete(state.guildId);
    this.open.set(state.guildId, reopened);
    this.logger.info({ channel: state.login }, 'Twitch analytics: stream resumed');
    return reopened;
  }

  /**
   * The open row for this broadcast, creating it when needed. Null when the
   * broadcast already ended (a stale "live" answer from Helix). `fresh` marks
   * a stream.online event, which is trusted over Helix. Callers hold the
   * guild's `serial` lock.
   */
  private async ensureStream(
    state: ChannelState,
    info: {
      streamId: string | null;
      startedAt: number;
      title: string;
      game: string;
      viewers: number | null;
      fresh?: boolean;
    },
  ): Promise<OpenStream | null> {
    const open = await this.openStream(state.guildId);
    if (open) {
      const same =
        sameBroadcast(open, info) || (!open.streamId && info.startedAt <= open.startedAt);
      if (same) {
        open.offlineChecks = 0;
        if (info.streamId && !open.streamId) {
          open.streamId = info.streamId;
          await prisma.twitchStream.update({
            where: { id: open.id },
            data: { streamId: info.streamId },
          });
        }
        return open;
      }
      // Not the open broadcast. An older or already-closed one is a stale
      // Helix answer: keep the open stream as it is.
      if (info.startedAt <= open.startedAt || (await this.alreadyClosed(state.guildId, info)))
        return null;
      // A newer broadcast: the open one ended without us hearing about it.
      await this.closeStream(state, open.lastSample || info.startedAt);
    }
    if (info.fresh) {
      const resumed = await this.reopen(state, info);
      if (resumed) return resumed;
    }
    if (await this.alreadyClosed(state.guildId, info)) return null;
    const now = Date.now();
    const samples: Sample[] = info.viewers !== null ? [[now, info.viewers]] : [];
    const row = await prisma.twitchStream.create({
      data: {
        guildId: state.guildId,
        broadcasterId: state.broadcasterId,
        streamId: info.streamId,
        startedAt: new Date(info.startedAt),
        title: info.title,
        categories: info.game ? [{ name: info.game, since: info.startedAt }] : [],
        samples: samples as unknown as Prisma.InputJsonValue,
        peakViewers: info.viewers ?? 0,
        avgViewers: info.viewers ?? 0,
      },
      select: { id: true },
    });
    const created: OpenStream = {
      id: row.id,
      streamId: info.streamId,
      startedAt: info.startedAt,
      lastSample: info.viewers !== null ? now : 0,
      offlineChecks: 0,
      seenByHelix: false,
    };
    this.open.set(state.guildId, created);
    this.logger.info({ channel: state.login }, 'Twitch analytics: stream started');
    // Per-stream counters (deaths…) start again at 0. A resumed stream
    // (reopen above) keeps its counts.
    await resetStreamCounters(state.guildId).catch((err: unknown) =>
      this.logger.warn({ err, channel: state.login }, 'Could not reset stream counters'),
    );
    return created;
  }

  private async updateInfo(id: string, title: string, game: string): Promise<void> {
    const row = await prisma.twitchStream.findUnique({
      where: { id },
      select: { title: true, categories: true },
    });
    if (!row) return;
    const categories = (row.categories as { name: string; since: number }[] | null) ?? [];
    const data: Prisma.TwitchStreamUpdateInput = {};
    if (title && title !== row.title) data.title = title;
    if (game && categories[categories.length - 1]?.name !== game) {
      data.categories = [...categories, { name: game, since: Date.now() }];
    }
    if (Object.keys(data).length > 0) await prisma.twitchStream.update({ where: { id }, data });
  }

  /** End the open stream, total it up, and post the recap. */
  private async closeStream(state: ChannelState, endedAt: number): Promise<void> {
    const open = await this.openStream(state.guildId);
    if (!open) return;
    this.open.set(state.guildId, null);
    this.closed.set(state.guildId, { streamId: open.streamId, startedAt: open.startedAt });
    const row = await prisma.twitchStream.findUnique({ where: { id: open.id } });
    if (!row || row.endedAt) return;
    const samples = (row.samples as Sample[] | null) ?? [];
    const chatters = await redis.scard(streamChattersKey(open.id)).catch(() => 0);
    const followersAtEnd = await this.rt.helix.followerCount(state.broadcasterId).catch(() => null);
    // Claim the row: only the closer that flips endedAt posts the recap.
    const claimed = await prisma.twitchStream.updateMany({
      where: { id: open.id, endedAt: null },
      data: {
        endedAt: new Date(Math.max(endedAt, row.startedAt.getTime())),
        chatters,
        avgViewers: averageViewers(samples),
        followersAtEnd,
      },
    });
    if (claimed.count === 0) return;
    const updated = await prisma.twitchStream.findUnique({ where: { id: open.id } });
    if (!updated) return;
    // The chatter set is kept (it expires after 3 days) in case the stream resumes.
    this.logger.info({ channel: state.login }, 'Twitch analytics: stream ended');
    await this.postRecap(state, updated).catch((err: unknown) => this.warn(err, 'recap failed'));
  }

  /** Called every minute: sample viewers, notice missed online/offline, snapshot totals. */
  async tick(states: ChannelState[]): Promise<void> {
    const now = Date.now();
    for (const state of states) {
      try {
        const stream = await this.rt.stream(state);
        await this.serial(state.guildId, async () => {
          const open = await this.openStream(state.guildId);
          if (stream) {
            const current = await this.ensureStream(state, {
              streamId: stream.id,
              startedAt: Date.parse(stream.started_at) || now,
              title: stream.title,
              game: stream.game_name,
              viewers: null,
            });
            if (!current) return;
            current.seenByHelix = true;
            if (now - current.lastSample >= SAMPLE_EVERY_MS) {
              current.lastSample = now;
              await this.addSample(
                current.id,
                now,
                stream.viewer_count,
                stream.title,
                stream.game_name,
              );
            }
          } else if (open && !state.live) {
            // Helix lags EventSub when a stream starts: don't end a stream it hasn't seen yet.
            if (!open.seenByHelix && now - open.startedAt < HELIX_GRACE_MS) return;
            open.offlineChecks += 1;
            if (open.offlineChecks >= OFFLINE_CHECKS_BEFORE_END) {
              await this.flushFully();
              await this.closeStream(state, open.lastSample || now);
            }
          }
        });
        if (now - (this.lastSnapshot.get(state.guildId) ?? 0) >= SNAPSHOT_EVERY_MS) {
          this.lastSnapshot.set(state.guildId, now);
          await this.snapshot(state);
        }
      } catch (err) {
        this.warn(err, `tick failed for ${state.login}`);
      }
    }
    if (now - this.lastPrune >= PRUNE_EVERY_MS) {
      this.lastPrune = now;
      await this.prune().catch((err: unknown) => this.warn(err, 'prune failed'));
    }
  }

  private async addSample(
    id: string,
    at: number,
    viewers: number,
    title: string,
    game: string,
  ): Promise<void> {
    const row = await prisma.twitchStream.findUnique({
      where: { id },
      select: { samples: true, peakViewers: true },
    });
    if (!row) return;
    const samples = [...((row.samples as Sample[] | null) ?? []), [at, viewers] as Sample];
    await prisma.twitchStream.update({
      where: { id },
      data: {
        samples: samples as unknown as Prisma.InputJsonValue,
        peakViewers: Math.max(row.peakViewers, viewers),
        avgViewers: averageViewers(samples),
      },
    });
    await this.updateInfo(id, title, game);
  }

  /** Follower and subscriber totals for today's row. */
  private async snapshot(state: ChannelState): Promise<void> {
    const followers = await this.rt.helix.followerCount(state.broadcasterId).catch(() => null);
    const owner = await this.rt.broadcasterHelix(state);
    const subscribers = owner
      ? await owner.subscriberCount(state.broadcasterId).catch(() => null)
      : null;
    if (followers === null && subscribers === null) return;
    const day = dayDate(dayKey(Date.now()));
    const totals = {
      ...(followers !== null ? { followers } : {}),
      ...(subscribers !== null ? { subscribers } : {}),
    };
    await prisma.twitchDailyStat.upsert({
      where: { guildId_day: { guildId: state.guildId, day } },
      create: { guildId: state.guildId, day, ...totals },
      update: totals,
    });
  }

  private async prune(): Promise<void> {
    const cutoff = new Date(Date.now() - TWITCH_ANALYTICS_RETENTION_DAYS * 86_400_000);
    await prisma.twitchStream.deleteMany({ where: { startedAt: { lt: cutoff } } });
    await prisma.twitchDailyStat.deleteMany({ where: { day: { lt: cutoff } } });
    await prisma.twitchChatHour.deleteMany({ where: { hour: { lt: cutoff } } });
    await prisma.twitchChatterDay.deleteMany({ where: { day: { lt: cutoff } } });
    await prisma.twitchModDaily.deleteMany({ where: { day: { lt: cutoff } } });
    await prisma.twitchChatter.deleteMany({ where: { lastSeen: { lt: cutoff } } });
  }

  // ── Recap ─────────────────────────────────────────────────────────────────

  private async postRecap(
    state: ChannelState,
    stream: Prisma.TwitchStreamGetPayload<object>,
  ): Promise<void> {
    const channelId = state.config.analytics.recapChannelId;
    if (!channelId || stream.recapPosted || !stream.endedAt) return;
    // Only a channel of the linked server: a saved id from another server finds nothing.
    const channel = await configuredTextChannel(this.rt.ctx.client, state.guildId, channelId);
    if (!channel || !channel.isSendable()) {
      this.logger.warn({ channelId }, 'Twitch analytics: recap channel missing or not sendable');
      return;
    }
    await channel.send(
      buildRecap(
        state.login,
        stream,
        this.rt.dashboardUrl(`/servers/${state.guildId}/twitch/analytics`),
      ),
    );
    await prisma.twitchStream.update({ where: { id: stream.id }, data: { recapPosted: true } });
  }
}

const n = (value: number) => value.toLocaleString('en-US');

export function buildRecap(
  login: string,
  stream: {
    title: string;
    startedAt: Date;
    endedAt: Date | null;
    categories: unknown;
    avgViewers: number;
    peakViewers: number;
    messages: number;
    chatters: number;
    follows: number;
    subs: number;
    giftedSubs: number;
    bits: number;
    raids: number;
    raidViewers: number;
    modActions: number;
    followersAtEnd: number | null;
  },
  dashboardUrl: string | null,
): MessageCreateOptions {
  const ended = stream.endedAt ?? new Date();
  const categories = ((stream.categories as { name: string }[] | null) ?? [])
    .map((c) => c.name)
    .filter((name, i, all) => all.indexOf(name) === i);
  const support = [
    `**${n(stream.follows)}** new follower${stream.follows === 1 ? '' : 's'}`,
    `**${n(stream.subs)}** sub${stream.subs === 1 ? '' : 's'}`,
    stream.giftedSubs > 0 ? `**${n(stream.giftedSubs)}** gifted` : null,
    stream.bits > 0 ? `**${n(stream.bits)}** bits` : null,
    stream.raids > 0
      ? `**${n(stream.raids)}** raid${stream.raids === 1 ? '' : 's'} (${n(stream.raidViewers)} viewers)`
      : null,
  ].filter(Boolean);

  const embed = new EmbedBuilder()
    .setColor(TWITCH_PURPLE)
    .setAuthor({ name: `${login} · stream recap`, url: `https://twitch.tv/${login}` })
    .setTitle(stream.title.slice(0, 256) || 'Stream recap')
    .addFields(
      {
        name: 'Length',
        value: formatUptime(ended.getTime() - stream.startedAt.getTime()),
        inline: true,
      },
      { name: 'Average viewers', value: n(stream.avgViewers), inline: true },
      { name: 'Peak viewers', value: n(stream.peakViewers), inline: true },
      {
        name: 'Chat',
        value: `**${n(stream.messages)}** messages from **${n(stream.chatters)}** chatters`,
        inline: false,
      },
      { name: 'Support', value: support.join(' · '), inline: false },
    )
    .setFooter({ text: BRAND.footer })
    .setTimestamp(ended);
  if (categories.length > 0) {
    embed.addFields({ name: 'Played', value: categories.join(', ').slice(0, 1024), inline: false });
  }
  if (stream.modActions > 0 || stream.followersAtEnd !== null) {
    embed.addFields({
      name: 'Channel',
      value: [
        stream.followersAtEnd !== null ? `${n(stream.followersAtEnd)} followers` : null,
        stream.modActions > 0 ? `${n(stream.modActions)} moderation actions by the bot` : null,
      ]
        .filter(Boolean)
        .join(' · '),
      inline: false,
    });
  }
  const components = dashboardUrl
    ? [
        new ActionRowBuilder<ButtonBuilder>().addComponents(
          new ButtonBuilder()
            .setStyle(ButtonStyle.Link)
            .setLabel('Full analytics')
            .setURL(dashboardUrl),
        ),
      ]
    : [];
  return { embeds: [embed], components, allowedMentions: { parse: [] } };
}
