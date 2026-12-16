import { intervalPoints } from '../lib/twitchChat/points';
import { redis } from '../services/redis';
import type { ChannelState, ChatEvent, ChatRuntime } from './twitchChatRuntime';
import { awardMany, grantPoints, type Award, type ViewerRef } from './twitchPointsData';

/**
 * Loyalty points (part of TWITCH_CHAT): everyone in chat earns points every
 * interval (watch time while live), chatters get a bonus, and follows, subs,
 * gifts, bits and raids can pay out once. The mini-games and raffles live in
 * twitchChatPoints.ts and keep their per-channel state here, so shutdown can
 * refund bets that were never settled.
 */

/** A pending !duel, keyed by the challenged viewer's id. */
export interface Duel {
  from: ViewerRef;
  to: ViewerRef;
  amount: number;
  until: number;
}

export interface Heist {
  startedBy: string;
  crew: Map<string, { id: string; login: string; name: string; bet: number }>;
  closesAt: number;
  timer: NodeJS.Timeout;
}

export interface Raffle {
  /** A ticket pot viewers pay into, or a free raffle for a made-up prize. */
  kind: 'tickets' | 'free';
  /**
   * The guild whose points it uses: every ticket is paid, refunded and won
   * there, even if another guild takes over the channel meanwhile.
   */
  guildId: string;
  /** Ticket pot: the price of one ticket. Free raffle: the prize. */
  amount: number;
  startedBy: string;
  /** Free raffle: who typed !join. */
  entrants: Map<string, ViewerRef>;
  /** Ticket pot: who holds how many tickets (all paid for, refunded if it doesn't draw). */
  tickets: Map<string, { viewer: ViewerRef; count: number }>;
  /** Ticket pot: most tickets one viewer may hold (fixed when it starts). */
  maxTickets: number;
  /**
   * Ticket pot: purchases not yet announced. Confirmations go out as one
   * message every few seconds, not one per !join (chat's send budget).
   */
  recent: Map<string, { name: string; count: number }>;
  noteTimer: NodeJS.Timeout | null;
  closesAt: number;
  timer: NodeJS.Timeout;
}

/** Points paid into a ticket pot so far. */
export function rafflePot(raffle: Raffle): number {
  let tickets = 0;
  for (const holder of raffle.tickets.values()) tickets += holder.count;
  return tickets * raffle.amount;
}

export interface PointsGames {
  duels: Map<string, Duel>;
  heist: Heist | null;
  /** When the next heist may start. */
  heistReadyAt: number;
  raffle: Raffle | null;
}

interface Schedule {
  mode: 'live' | 'offline';
  /** Start of the current interval. */
  since: number;
  /** When it pays out. */
  at: number;
}

interface Seen {
  login: string;
  name: string;
  at: number;
}

const SHUTDOWN_TIMEOUT_MS = 4_000;
/** Pay out up to this early rather than a whole tick late. */
const TICK_SLACK_MS = 30_000;
/** One raid bonus per raider this often. */
const RAID_BONUS_EVERY_S = 86_400;
/** Remember sub badges this long without seeing the viewer chat again. */
const SUB_MEMORY_MS = 35 * 86_400_000;

const followKey = (guildId: string, userId: string) => `twitchpoints:follow:${guildId}:${userId}`;
const raidKey = (guildId: string, userId: string) => `twitchpoints:raid:${guildId}:${userId}`;

export class TwitchPoints {
  /** Who chatted, per guild, since the current interval started. */
  private readonly active = new Map<string, Map<string, Seen>>();
  /** Viewers seen with a sub badge, per guild: userId → last seen. */
  private readonly subs = new Map<string, Map<string, number>>();
  private readonly schedules = new Map<string, Schedule>();
  private readonly gameState = new Map<string, PointsGames>();
  /** broadcasterId → guildId, for refunds at shutdown. */
  private readonly guilds = new Map<string, string>();
  private ticking: Promise<void> | null = null;
  private stopping = false;
  /** Commands and game timers still running (shutdown waits for them). */
  private readonly inFlight = new Set<Promise<unknown>>();

  constructor(private readonly rt: ChatRuntime) {}

  private get logger() {
    return this.rt.ctx.logger;
  }

  /** The bot itself and the configured bots never earn. */
  ignored(state: ChannelState, login: string): boolean {
    const name = login.toLowerCase();
    return name === this.rt.bot.login.toLowerCase() || state.config.points.ignored.includes(name);
  }

  /** Per-channel mini-game state (created on first use). */
  games(state: ChannelState): PointsGames {
    this.guilds.set(state.broadcasterId, state.guildId);
    let games = this.gameState.get(state.broadcasterId);
    if (!games) {
      games = { duels: new Map(), heist: null, heistReadyAt: 0, raffle: null };
      this.gameState.set(state.broadcasterId, games);
    }
    return games;
  }

  get isStopping(): boolean {
    return this.stopping;
  }

  /** Run game work so shutdown can wait for it before refunding. */
  guard<T>(work: () => Promise<T>): Promise<T> {
    const running = work();
    this.inFlight.add(running);
    void running.finally(() => this.inFlight.delete(running)).catch(() => undefined);
    return running;
  }

  // ── Chat activity ─────────────────────────────────────────────────────────

  onMessage(state: ChannelState, chat: ChatEvent): void {
    if (!state.config.points.enabled || this.ignored(state, chat.chatter_user_login)) return;
    const now = Date.now();
    let seen = this.active.get(state.guildId);
    if (!seen) this.active.set(state.guildId, (seen = new Map()));
    seen.set(chat.chatter_user_id, {
      login: chat.chatter_user_login,
      name: chat.chatter_user_name,
      at: now,
    });
    // Badges show whether they're subscribed right now (mods and VIPs who
    // sub carry the sub badge as well).
    let subs = this.subs.get(state.guildId);
    if (!subs) this.subs.set(state.guildId, (subs = new Map()));
    const badges = new Set((chat.badges ?? []).map((b) => b.set_id));
    if (badges.has('subscriber') || badges.has('founder')) subs.set(chat.chatter_user_id, now);
    else subs.delete(chat.chatter_user_id);
  }

  // ── Interval earnings ─────────────────────────────────────────────────────

  /** Called every minute; pays out channels whose interval is up. */
  async tick(states: ChannelState[]): Promise<void> {
    if (this.ticking || this.stopping) return;
    // Channels no longer served (module off, channel removed) start afresh
    // if they come back, rather than paying out a stale interval at once.
    const served = new Set(states.map((state) => state.guildId));
    for (const id of [...this.schedules.keys()]) if (!served.has(id)) this.schedules.delete(id);
    for (const id of [...this.active.keys()]) if (!served.has(id)) this.active.delete(id);
    this.ticking = (async () => {
      for (const state of states) {
        try {
          await this.tickChannel(state);
        } catch (err) {
          this.logger.warn({ err, channel: state.login }, 'Twitch points tick failed');
        }
      }
      this.pruneSubs();
    })().finally(() => {
      this.ticking = null;
    });
    await this.ticking;
  }

  private async tickChannel(state: ChannelState): Promise<void> {
    const config = state.config.points;
    if (!config.enabled) {
      this.schedules.delete(state.guildId);
      this.active.delete(state.guildId);
      return;
    }
    const now = Date.now();
    const mode = state.live ? 'live' : 'offline';
    const length = config.intervalMinutes * 60_000;
    const schedule = this.schedules.get(state.guildId);
    if (!schedule || schedule.mode !== mode) {
      // Going live or offline starts a fresh interval.
      this.schedules.set(state.guildId, { mode, since: now, at: now + length });
      if (schedule) this.active.delete(state.guildId);
      return;
    }
    // Follows interval changes from the dashboard straight away.
    schedule.at = schedule.since + length;
    // Half a tick of slack so a payout never slips a whole minute.
    if (now + TICK_SLACK_MS < schedule.at) return;
    const since = schedule.since;
    const seen = this.active.get(state.guildId);
    const advance = () => {
      schedule.since = now;
      schedule.at = now + length;
      // Chat counted in this interval doesn't count again in the next.
      for (const [id, s] of seen ?? []) if (s.at <= now) seen?.delete(id);
    };

    const live = mode === 'live';
    if (!live && config.offlinePerInterval <= 0) return advance();

    const viewers = new Map<string, ViewerRef>();
    const chatters = await this.rt.helix.allChatters(state.broadcasterId, this.rt.bot.id);
    for (const c of chatters ?? []) {
      viewers.set(c.user_id, { id: c.user_id, login: c.user_login, name: c.user_name });
    }
    // The chatter list lags a few minutes (and needs the bot to be a mod);
    // anyone who chatted this interval counts and gets the bonus either way.
    const chatted = new Set<string>();
    for (const [id, s] of seen ?? []) {
      if (s.at < since || s.at > now) continue;
      chatted.add(id);
      if (!viewers.has(id)) viewers.set(id, { id, login: s.login, name: s.name });
    }

    const subs = this.subs.get(state.guildId);
    // Credit the time that actually passed (capped, in case writes failed for a while).
    const watchSeconds = live ? Math.round(Math.min(now - since, length + 60_000) / 1000) : 0;
    const awards: Award[] = [];
    for (const viewer of viewers.values()) {
      if (this.ignored(state, viewer.login)) continue;
      const points = intervalPoints(config, {
        live,
        active: chatted.has(viewer.id),
        subscriber: subs?.has(viewer.id) ?? false,
      });
      if (points <= 0 && watchSeconds <= 0) continue;
      awards.push({ ...viewer, points, watchSeconds });
    }
    // A failed write throws before advance(), so the next tick retries it.
    if (awards.length > 0) await awardMany(state.guildId, awards);
    advance();
    this.logger.debug(
      { channel: state.login, viewers: awards.length, live, fromChatters: Boolean(chatters) },
      'Twitch points awarded',
    );
  }

  private pruneSubs(): void {
    const cutoff = Date.now() - SUB_MEMORY_MS;
    for (const subs of this.subs.values()) {
      for (const [id, at] of subs) if (at < cutoff) subs.delete(id);
    }
  }

  // ── One-off bonuses ───────────────────────────────────────────────────────

  private async bonus(state: ChannelState, viewer: ViewerRef, amount: number, why: string) {
    if (!state.config.points.enabled || amount <= 0 || !viewer.id) return;
    if (this.ignored(state, viewer.login)) return;
    await grantPoints(state.guildId, viewer, amount).catch((err: unknown) =>
      this.logger.warn({ err, channel: state.login, why }, 'Twitch points bonus failed'),
    );
  }

  onBits(state: ChannelState, viewer: ViewerRef, bits: number): void {
    const config = state.config.points;
    const amount = Math.floor(bits / 100) * config.bitsBonus;
    void this.bonus(state, viewer, amount, 'bits');
  }

  /** channel.chat.notification: subs, resubs and gifts. */
  onNotification(
    state: ChannelState,
    event: {
      notice_type: string;
      chatter_user_id: string;
      chatter_user_login: string;
      chatter_user_name: string;
      chatter_is_anonymous?: boolean;
      sub_gift?: { community_gift_id?: string | null } | null;
      community_sub_gift?: { total: number } | null;
    },
  ): void {
    const config = state.config.points;
    if (!config.enabled || event.chatter_is_anonymous) return;
    const viewer = {
      id: event.chatter_user_id,
      login: event.chatter_user_login,
      name: event.chatter_user_name,
    };
    switch (event.notice_type) {
      case 'sub':
      case 'resub':
        this.subs.get(state.guildId)?.set(viewer.id, Date.now());
        void this.bonus(state, viewer, config.subBonus, 'sub');
        return;
      case 'sub_gift':
        // Part of a gift bomb: paid once from community_sub_gift.
        if (event.sub_gift?.community_gift_id) return;
        void this.bonus(state, viewer, config.giftBonus, 'gift');
        return;
      case 'community_sub_gift':
        void this.bonus(
          state,
          viewer,
          config.giftBonus * Math.max(1, event.community_sub_gift?.total ?? 1),
          'gift',
        );
        return;
      default:
    }
  }

  /** Follows (once per viewer) and raids. */
  onChannelEvent(state: ChannelState, type: string, event: Record<string, unknown>): void {
    const config = state.config.points;
    if (!config.enabled) return;
    const str = (key: string) => (typeof event[key] === 'string' ? (event[key] as string) : '');
    if (type === 'channel.follow' && config.followBonus > 0) {
      const viewer = { id: str('user_id'), login: str('user_login'), name: str('user_name') };
      if (!viewer.id) return;
      void (async () => {
        // Unfollowing and following again doesn't pay twice.
        const fresh = await redis
          .set(followKey(state.guildId, viewer.id), '1', 'EX', 365 * 86_400, 'NX')
          .catch(() => null);
        if (fresh === 'OK') await this.bonus(state, viewer, config.followBonus, 'follow');
      })();
    } else if (type === 'channel.raid' && config.raidBonus > 0) {
      const viewer = {
        id: str('from_broadcaster_user_id'),
        login: str('from_broadcaster_user_login'),
        name: str('from_broadcaster_user_name'),
      };
      const viewers = typeof event.viewers === 'number' ? event.viewers : 0;
      if (!viewer.id || viewers < 1) return;
      void (async () => {
        // One bonus per raider a day, so tiny repeat raids can't farm points.
        const fresh = await redis
          .set(raidKey(state.guildId, viewer.id), '1', 'EX', RAID_BONUS_EVERY_S, 'NX')
          .catch(() => null);
        if (fresh === 'OK') await this.bonus(state, viewer, config.raidBonus, 'raid');
      })();
    }
  }

  // ── Shutdown ──────────────────────────────────────────────────────────────

  /**
   * Stop timers and hand back bets that were never settled: an open heist's
   * bets and an open ticket pot's tickets. A free raffle just ends.
   */
  async shutdown(timeoutMs = SHUTDOWN_TIMEOUT_MS): Promise<void> {
    this.stopping = true;
    const deadline = Date.now() + timeoutMs;
    // Let half-finished commands and payouts land first (bounded).
    await Promise.race([
      Promise.allSettled([...this.inFlight]),
      new Promise((resolve) => setTimeout(resolve, Math.max(0, timeoutMs / 2))),
    ]);
    const refunds: Promise<unknown>[] = [];
    for (const [broadcasterId, games] of this.gameState) {
      const raffle = games.raffle;
      games.raffle = null;
      games.duels.clear();
      if (raffle) {
        clearTimeout(raffle.timer);
        if (raffle.noteTimer) clearTimeout(raffle.noteTimer);
        for (const { viewer, count } of raffle.tickets.values()) {
          const amount = count * raffle.amount;
          refunds.push(
            grantPoints(raffle.guildId, viewer, amount).catch((err: unknown) =>
              this.logger.error(
                { err, guildId: raffle.guildId, viewer: viewer.login, amount },
                'Raffle refund at shutdown failed: give these points back by hand',
              ),
            ),
          );
        }
      }
      const heist = games.heist;
      games.heist = null;
      if (!heist) continue;
      clearTimeout(heist.timer);
      const guildId = this.guildFor(broadcasterId);
      if (!guildId) continue;
      for (const member of heist.crew.values()) {
        refunds.push(grantPoints(guildId, member, member.bet).catch(() => undefined));
      }
    }
    const work = Promise.all(refunds).then(() => this.ticking ?? undefined);
    let timer: NodeJS.Timeout | undefined;
    const timeout = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, Math.max(0, deadline - Date.now()));
    });
    await Promise.race([work, timeout]);
    if (timer) clearTimeout(timer);
  }

  private guildFor(broadcasterId: string): string | undefined {
    return this.guilds.get(broadcasterId);
  }
}
