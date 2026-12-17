import {
  claimWebAnnouncement,
  claimWebRedemption,
  markRedemptionAnnounced,
  openTwitchStream,
  passWebRedemption,
  refundWebRedemption,
  unannouncedWebRedemptions,
  unscreenedWebRedemptions,
  type ResolvedRedemption,
  type WebRedemptionRow,
} from '@refx/database';
import {
  TWITCH_POINTS_MAX,
  TWITCH_REWARD_DEFAULT_MESSAGE,
  renderRewardMessage,
  rewardRefundLabel,
  twitchPermissionRank,
  type RewardRefundReason,
  type TwitchPermission,
} from '@refx/shared';
import { checkFilters, findBlockedTerm } from '../lib/twitchChat/filters';
import { writeModLog, type ModLogEntry } from './twitchChatData';
import { sendRewardAlert } from './twitchRewardAlerts';
import type { ChannelState, ChatRuntime } from './twitchChatRuntime';
import { TwitchViewerChecks, type ChatCheck } from './twitchViewerChecks';

/**
 * The outbox for rewards redeemed on the viewer site (/c/<channel>). The web
 * app charges the viewer and saves the redemption unscreened; this tick, run
 * every few seconds and straight away when the web app nudges it over Redis
 * (TWITCH_REWARD_NUDGE_CHANNEL), does what chat does before it saves a
 * redemption, then announces it:
 *
 * 1. takes the row with a lease (a crashed bot's lease runs out and the row
 *    is taken again; after OUTBOX_MAX_ATTEMPTS it's refunded);
 * 2. refunds it when the stream it was redeemed in has ended;
 * 3. checks the text the way chat checks a message: the channel's blocked
 *    terms (the same matcher), then its spam filters (zalgo, links, caps,
 *    long words, …, each only while it's on), with chat's exemptions: mods
 *    and the broadcaster skip both, the filters' "exempt from" level and the
 *    link filter's subscribers and !permit count. The viewer's level is only
 *    asked of Twitch when the text would be refused for an ordinary viewer;
 * 4. checks the viewer isn't banned or timed out (Twitch's ban list, with the
 *    broadcaster's token). When no token can read it the redemption is
 *    refunded ("unchecked"): web text is never announced for someone whose
 *    ban state is unknown. A redemption with text is then checked the way
 *    Twitch checks a chat message before the bot ever sees it: the chat modes
 *    (emote-, subscribers-, followers-only) and AutoMod
 *    (TwitchViewerChecks.chatCheck), refunded "unchecked" when nobody can ask;
 * 5. on a pass marks it screened, pushes its on-screen alert (once; see
 *    twitchRewardAlerts), then posts the reward's announcement,
 *    built here from the config (never from anything the browser sent). An
 *    announcement that didn't go out (the send budget, Twitch) is sent again
 *    on later ticks for ANNOUNCE_RETRY_WINDOW_MS, so every web redeem is
 *    announced, and announcedAt is only set once it was.
 *
 * A row nobody could process within OUTBOX_STALE_MS (the bot was offline) is
 * refunded with "not processed", in any server, so a viewer is never left out
 * of pocket. Every refund gives the points back in the same transaction as
 * the status change and writes a mod log entry, like the dashboard's.
 */

/** How often the tick runs without a nudge. */
export const OUTBOX_TICK_MS = 10_000;
/** How long one bot holds a row while it checks and announces it. */
export const OUTBOX_LEASE_MS = 60_000;
/** Tries (one per lease) before a row is refunded as not processed. */
export const OUTBOX_MAX_ATTEMPTS = 5;
/** A web redemption still unchecked this long after it was made is refunded. */
export const OUTBOX_STALE_MS = 30 * 60_000;
/** Rows looked at per tick (the rest wait for the next one). */
const BATCH = 25;
/** How long one bot holds a passed row while it sends (or resends) its announcement. */
export const ANNOUNCE_LEASE_MS = 15_000;
/** An announcement that didn't go out is tried again for this long after the row passed. */
export const ANNOUNCE_RETRY_WINDOW_MS = 10 * 60_000;

/** The database side, swappable in tests. */
export interface RewardOutboxStore {
  unscreened(query: {
    guildIds?: string[];
    now: Date;
    take: number;
    before?: Date;
  }): Promise<WebRedemptionRow[]>;
  claim(id: string, now: Date, leaseMs: number): Promise<boolean>;
  pass(id: string, now: Date, leaseMs: number): Promise<boolean>;
  /** Passed rows whose announcement wasn't sent, screened since `since`. */
  unannounced(query: { guildIds: string[]; now: Date; since: Date; take: number }): Promise<WebRedemptionRow[]>;
  claimAnnouncement(id: string, now: Date, since: Date, leaseMs: number): Promise<boolean>;
  announced(id: string, at: Date): Promise<void>;
  refund(input: {
    guildId: string;
    id: string;
    reason: RewardRefundReason;
    pointsMax: number;
    now: Date;
  }): Promise<ResolvedRedemption | null>;
  openStream(guildId: string): Promise<{ live: boolean; streamId: string | null }>;
  /** A mod log entry for a server the bot isn't running a channel for. */
  log(guildId: string, entry: ModLogEntry): Promise<unknown>;
}

export const databaseOutboxStore: RewardOutboxStore = {
  unscreened: (query) => unscreenedWebRedemptions(query),
  claim: (id, now, leaseMs) => claimWebRedemption(id, now, leaseMs),
  pass: (id, now, leaseMs) => passWebRedemption(id, now, leaseMs),
  unannounced: (query) => unannouncedWebRedemptions(query),
  claimAnnouncement: (id, now, since, leaseMs) => claimWebAnnouncement(id, now, since, leaseMs),
  announced: (id, at) => markRedemptionAnnounced(id, at),
  refund: (input) => refundWebRedemption(input),
  openStream: (guildId) => openTwitchStream(guildId),
  log: (guildId, entry) => writeModLog(guildId, entry),
};

/**
 * Whether a web redemption's text would have been stopped in chat, for a
 * viewer of this level (default: an ordinary viewer, the strictest): a
 * blocked term (the same matcher and lookalikes as chat), then any spam
 * filter that's on (checkFilters, chat's own). Chat's exemptions hold: mods
 * and the broadcaster are never checked, the filters skip anyone at their
 * "exempt from" level or above, and the link filter lets subscribers (when
 * allowed) and a viewer a mod !permit-ted through. Per-message state chat
 * keeps (the repeated-message filter, emote counts) doesn't apply to web
 * text.
 */
export function webTextRefused(
  state: Pick<ChannelState, 'blocked' | 'config' | 'broadcasterId' | 'permits'>,
  row: Pick<WebRedemptionRow, 'id' | 'input' | 'userId' | 'login' | 'displayName'>,
  level: TwitchPermission = 'everyone',
  now = Date.now(),
): boolean {
  const text = row.input?.trim();
  if (!text || row.userId === state.broadcasterId) return false;
  const rank = twitchPermissionRank(level);
  if (rank >= twitchPermissionRank('moderator')) return false;
  if (
    state.blocked &&
    findBlockedTerm(state.blocked, text, `${state.broadcasterId}:reward:${row.id}`)
  ) {
    return true;
  }
  const { filters } = state.config;
  if (rank >= twitchPermissionRank(filters.exempt)) return false;
  const hit = checkFilters(filters, {
    text,
    emotes: 0,
    repeats: 0,
    permitted: (state.permits.get(row.login) ?? 0) > now,
    isSubscriber: rank >= twitchPermissionRank('subscriber'),
    nameLength: (row.displayName || row.login).length,
  });
  return hit !== null;
}

/**
 * Whether the stream a redemption was made in is over: it named a stream,
 * and the channel is now offline or live in a different one. (Offline
 * redemptions name no stream and never end this way.)
 */
export function redemptionStreamEnded(
  row: Pick<WebRedemptionRow, 'streamId'>,
  open: { live: boolean; streamId: string | null },
): boolean {
  if (!row.streamId) return false;
  if (!open.live) return true;
  return open.streamId !== null && open.streamId !== row.streamId;
}

/** What a chat check that refused the text is refunded as. */
const CHAT_REFUND: Partial<Record<ChatCheck, RewardRefundReason>> = {
  held: 'blocked',
  emote_only: 'emote_only',
  subscribers_only: 'subscribers_only',
  followers_only: 'followers_only',
  unchecked: 'unchecked',
};

export class TwitchRewardOutbox {
  private running: Promise<void> | null = null;
  private again: ChannelState[] | null = null;

  constructor(
    private readonly rt: ChatRuntime,
    private readonly store: RewardOutboxStore = databaseOutboxStore,
    /** Twitch's view of the viewer (level, bans); shared with the TTS outbox. */
    private readonly checks: TwitchViewerChecks = new TwitchViewerChecks(rt),
  ) {}

  /**
   * Check and announce (or refund) waiting web redemptions. A call while one
   * runs makes it go round once more when it's done (a nudge is never lost).
   * Never throws.
   */
  tick(states: ChannelState[]): Promise<void> {
    if (this.running) {
      this.again = states;
      return this.running;
    }
    this.running = (async () => {
      let next: ChannelState[] | null = states;
      while (next) {
        this.again = null;
        try {
          await this.runOnce(next);
        } catch (err) {
          this.rt.ctx.logger.warn({ err }, 'Twitch reward outbox failed');
        }
        next = this.again;
      }
    })().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  private async runOnce(states: ChannelState[]): Promise<void> {
    const now = new Date();
    const byGuild = new Map<string, ChannelState>();
    for (const state of states) byGuild.set(state.guildId, state);

    // Rows nobody got to in time, in any server (also ones whose channel the
    // bot no longer runs): refunded, so nobody is left out of pocket.
    const stale = await this.store.unscreened({
      now,
      take: BATCH,
      before: new Date(now.getTime() - OUTBOX_STALE_MS),
    });
    for (const row of stale) {
      try {
        if (await this.store.claim(row.id, now, OUTBOX_LEASE_MS)) {
          await this.refund(byGuild.get(row.guildId) ?? null, row, 'not_processed', now);
        }
      } catch (err) {
        this.rt.ctx.logger.warn({ err, id: row.id }, 'Twitch reward outbox stale refund failed');
      }
    }

    if (byGuild.size === 0) return;
    const guildIds = [...byGuild.keys()];

    // Passed rows whose announcement didn't go out on an earlier tick.
    const since = new Date(now.getTime() - ANNOUNCE_RETRY_WINDOW_MS);
    const unsent = await this.store.unannounced({ guildIds, now, since, take: BATCH });
    for (const row of unsent) {
      const state = byGuild.get(row.guildId);
      if (!state) continue;
      try {
        if (await this.store.claimAnnouncement(row.id, now, since, ANNOUNCE_LEASE_MS)) {
          await this.announce(state, row);
        }
      } catch (err) {
        this.rt.ctx.logger.warn(
          { err, channel: state.login, id: row.id },
          'Twitch reward outbox announcement retry failed',
        );
      }
    }

    const rows = await this.store.unscreened({ guildIds, now, take: BATCH });
    const streams = new Map<string, { live: boolean; streamId: string | null }>();
    for (const row of rows) {
      const state = byGuild.get(row.guildId);
      if (!state) continue;
      try {
        await this.process(state, row, now, streams);
      } catch (err) {
        // The lease runs out and the next tick tries again (counted).
        this.rt.ctx.logger.warn(
          { err, channel: state.login, id: row.id },
          'Twitch reward outbox row failed',
        );
      }
    }
  }

  private async process(
    state: ChannelState,
    row: WebRedemptionRow,
    now: Date,
    streams: Map<string, { live: boolean; streamId: string | null }>,
  ): Promise<void> {
    if (!(await this.store.claim(row.id, now, OUTBOX_LEASE_MS))) return;
    if (row.attempts + 1 > OUTBOX_MAX_ATTEMPTS) {
      return this.refund(state, row, 'not_processed', now);
    }
    let open = streams.get(row.guildId);
    if (!open) {
      open = await this.store.openStream(row.guildId);
      streams.set(row.guildId, open);
    }
    if (redemptionStreamEnded(row, open)) return this.refund(state, row, 'stream_ended', now);
    // The viewer's level, asked of Twitch at most once and only when needed.
    let level: Promise<TwitchPermission | 'retry'> | null = null;
    const levelOf = () => (level ??= this.checks.viewerLevel(state, row.userId));
    // Checked as an ordinary viewer first; only text that would be refused
    // asks Twitch who they are (a mod's or a subscriber's may be allowed).
    if (webTextRefused(state, row)) {
      const known = await levelOf();
      // Twitch didn't answer: keep the lease, so it's asked again when it runs out.
      if (known === 'retry') return;
      if (webTextRefused(state, row, known)) return this.refund(state, row, 'blocked', now);
    }

    const ban = await this.checks.banCheck(state, row.userId);
    if (ban === 'retry') return;
    if (ban === 'banned') return this.refund(state, row, 'banned', now);
    // Nobody can tell whether they're banned: never announce their text.
    if (ban === 'unchecked') return this.refund(state, row, 'unchecked', now);

    // Text goes out in the announcement: what Twitch would have done to it in chat.
    const text = row.input?.trim();
    if (text) {
      const chat = await this.checks.chatCheck(state, { id: row.id, userId: row.userId, text }, levelOf);
      if (chat === 'retry') return;
      const refusal = CHAT_REFUND[chat];
      if (refusal) return this.refund(state, row, refusal, now);
    }

    // Exactly one caller gets past this, so it's announced once at most; it
    // holds the row while it sends, and a send that fails is tried again.
    if (!(await this.store.pass(row.id, new Date(), ANNOUNCE_LEASE_MS))) return;
    // The on-screen alert goes out here, once: announce() is retried while
    // chat sends fail, and the alert mustn't repeat with it. Not awaited
    // (it never throws), so a slow Redis can't hold up the outbox.
    void sendRewardAlert(this.rt, state, {
      id: row.id,
      source: 'web',
      viewer: row.displayName || row.login,
      reward: state.config.rewards.rewards.find((entry) => entry.id === row.rewardId),
      title: row.rewardTitle,
      cost: row.cost,
      input: row.input,
    });
    await this.announce(state, row);
  }

  /** Post a passed row's announcement; marked announced only when Twitch took it. */
  private async announce(state: ChannelState, row: WebRedemptionRow): Promise<void> {
    const reward = state.config.rewards.rewards.find((entry) => entry.id === row.rewardId);
    const message = renderRewardMessage(reward?.message ?? TWITCH_REWARD_DEFAULT_MESSAGE, {
      user: row.displayName || row.login,
      reward: row.rewardTitle,
      cost: row.cost,
      currency: state.config.points.name,
      input: row.input ?? '',
    });
    if (await this.rt.say(state, message)) {
      await this.store.announced(row.id, new Date());
      return;
    }
    // The lease runs out and a later tick sends it again (for a while).
    this.rt.ctx.logger.warn(
      { channel: state.login, id: row.id },
      'Twitch reward outbox: the announcement wasn’t sent; trying again',
    );
  }

  private async refund(
    state: ChannelState | null,
    row: WebRedemptionRow,
    reason: RewardRefundReason,
    now: Date,
  ): Promise<void> {
    const resolved = await this.store.refund({
      guildId: row.guildId,
      id: row.id,
      reason,
      pointsMax: TWITCH_POINTS_MAX,
      now,
    });
    if (!resolved) return;
    const capped = resolved.refunded < resolved.cost;
    const detail = [
      `Refunded: ${resolved.rewardTitle} (web, ${rewardRefundLabel(reason) ?? reason})`,
      resolved.input
        ? `“${resolved.input.length > 120 ? `${resolved.input.slice(0, 119)}…` : resolved.input}”`
        : null,
      resolved.cost > 0
        ? `(+${resolved.refunded.toLocaleString('en-US')} back${capped ? `, not ${resolved.cost.toLocaleString('en-US')}: points cap` : ''})`
        : null,
    ]
      .filter(Boolean)
      .join(' ');
    const entry: ModLogEntry = {
      kind: 'reward',
      action: 'refund',
      detail,
      userLogin: resolved.login,
      userId: resolved.userId,
      actor: 'bot',
      data: { id: resolved.id, source: 'WEB', reason, cost: resolved.cost, refunded: resolved.refunded },
    };
    await (state ? this.rt.log(state, entry) : this.store.log(row.guildId, entry));
  }
}
