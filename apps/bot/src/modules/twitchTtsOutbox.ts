import {
  claimTtsWebAnnouncement,
  claimTtsWebRequest,
  markTtsWebAnnounced,
  openTwitchStream,
  refundTtsWebRequest,
  renewTtsWebRequest,
  unannouncedTtsWebRequests,
  waitingTtsWebRequests,
  type RefundedTtsWeb,
  type TtsWebRow,
  type UnannouncedTtsWeb,
} from '@refx/database';
import {
  TTS_ACTIVE_STATUSES,
  TWITCH_POINTS_MAX,
  ttsWebRefundLabel,
  type TtsWebRefundReason,
  type TwitchPermission,
} from '@refx/shared';
import { writeModLog, type ModLogEntry } from './twitchChatData';
import type { ChannelState, ChatRuntime } from './twitchChatRuntime';
import { redemptionStreamEnded, webTextRefused } from './twitchRewardOutbox';
import type { TtsEnqueueResult } from './twitchTts';
import { TwitchViewerChecks, type ChatCheck } from './twitchViewerChecks';

/**
 * The outbox for TTS messages sent on the viewer site (/c/<channel>/tts). The
 * web app charged the viewer the !tts price and saved a CHECKING request; this
 * tick, run every few seconds and straight away when the web app nudges it
 * (TWITCH_TTS_NUDGE_CHANNEL), does what a web reward redeem gets, then what
 * !tts does:
 *
 * 1. takes the request with a lease, renewed while the voice is being made (a
 *    crashed bot's lease runs out and it's taken again, and after
 *    TTS_OUTBOX_MAX_ATTEMPTS it's refunded);
 * 2. refunds it when the stream it was sent in has ended;
 * 3. checks the text like the reward outbox does (blocked terms and the spam
 *    filters, with chat's exemptions), the viewer against Twitch's ban
 *    list, then what Twitch does before a chat message reaches the bot at
 *    all: the chat modes (emote-, subscribers-, followers-only) and AutoMod
 *    (TwitchViewerChecks.chatCheck). Refunded "unchecked" when nobody can ask;
 *    the lease is kept (asked again later) when Twitch doesn't answer;
 * 4. puts it through the TTS queue exactly like !tts (TwitchTts.enqueue:
 *    TTS on, live only, blocked users, the per-viewer cooldown, one message
 *    waiting per viewer, the queue size, TTS's blocked words, the length,
 *    mods approving each message), in the voice the viewer picked. A refusal
 *    there refunds the request with the queue's own reason; once it's in the
 *    queue, a skip, expiry or rejection is refunded by the queue's settlement,
 *    the same as a !tts message;
 * 5. says in chat that it was sent from the website. A line that didn't go
 *    out is sent again on later ticks for TTS_ANNOUNCE_RETRY_WINDOW_MS while
 *    the message is still waiting, and announcedAt is set once it was.
 *
 * A request nobody got to within TTS_WEB_STALE_MS (the bot was offline) is
 * refunded as "not processed", in any server. Every refund gives back what
 * was charged, once, in the same transaction as the status change.
 */

/** How often the tick runs without a nudge. */
export const TTS_OUTBOX_TICK_MS = 10_000;
/** How long one bot holds a request: the checks, then making the voice (up to ~45 s), then the queue. */
export const TTS_OUTBOX_LEASE_MS = 120_000;
/** Tries (one per lease) before a request is refunded as not processed. */
export const TTS_OUTBOX_MAX_ATTEMPTS = 5;
/** A request still unchecked this long after it was sent is refunded (TTS is stale by then). */
export const TTS_WEB_STALE_MS = 10 * 60_000;
/** Requests looked at per tick (the rest wait for the next one). */
const BATCH = 10;
/** How often the lease is renewed while a request is being made into a message. */
export const TTS_OUTBOX_RENEW_MS = 30_000;
/** How long one bot holds a queued request while it resends its chat line. */
export const TTS_ANNOUNCE_LEASE_MS = 15_000;
/** A chat line that didn't go out is tried again for this long after it was queued. */
export const TTS_ANNOUNCE_RETRY_WINDOW_MS = 5 * 60_000;

/** The database side, swappable in tests. */
export interface TtsOutboxStore {
  waiting(query: { guildIds?: string[]; now: Date; take: number; before?: Date }): Promise<TtsWebRow[]>;
  claim(id: string, now: Date, leaseMs: number): Promise<boolean>;
  /** Hold a request still being worked on for another `leaseMs`. */
  renew(id: string, now: Date, leaseMs: number): Promise<boolean>;
  /** Queued requests whose chat line didn't go out, queued since `since`. */
  unannounced(query: { guildIds: string[]; now: Date; since: Date; take: number }): Promise<UnannouncedTtsWeb[]>;
  claimAnnouncement(id: string, now: Date, since: Date, leaseMs: number): Promise<boolean>;
  announced(id: string, at: Date): Promise<void>;
  refund(input: {
    id: string;
    reason: TtsWebRefundReason;
    pointsMax: number;
    now: Date;
  }): Promise<RefundedTtsWeb | null>;
  openStream(guildId: string): Promise<{ live: boolean; streamId: string | null }>;
  /** A mod log entry for a server the bot isn't running a channel for. */
  log(guildId: string, entry: ModLogEntry): Promise<unknown>;
}

export const databaseTtsOutboxStore: TtsOutboxStore = {
  waiting: (query) => waitingTtsWebRequests(query),
  claim: (id, now, leaseMs) => claimTtsWebRequest(id, now, leaseMs),
  renew: (id, now, leaseMs) => renewTtsWebRequest(id, now, leaseMs),
  unannounced: (query) => unannouncedTtsWebRequests(query),
  claimAnnouncement: (id, now, since, leaseMs) => claimTtsWebAnnouncement(id, now, since, leaseMs),
  announced: (id, at) => markTtsWebAnnounced(id, at),
  refund: (input) => refundTtsWebRequest(input),
  openStream: (guildId) => openTwitchStream(guildId),
  log: (guildId, entry) => writeModLog(guildId, entry),
};

/**
 * The chat line for a website TTS that made it into the queue. A resent line
 * (no position: it's moved since) says the same without one.
 */
export function ttsWebAnnouncement(
  name: string,
  result: { status: string; position?: number | null },
): string {
  if (result.status === 'pending') return `${name} sent a TTS from the website. It’s waiting for a mod to approve it.`;
  return result.position
    ? `${name} sent a TTS from the website (#${result.position} in the queue).`
    : `${name} sent a TTS from the website.`;
}

/** What a chat check that refused the text is refunded as. */
const CHAT_REFUND: Partial<Record<ChatCheck, TtsWebRefundReason>> = {
  held: 'blocked',
  emote_only: 'emote_only',
  subscribers_only: 'subscribers_only',
  followers_only: 'followers_only',
  unchecked: 'unchecked',
};

export class TwitchTtsOutbox {
  private running: Promise<void> | null = null;
  private again: ChannelState[] | null = null;

  constructor(
    private readonly rt: ChatRuntime,
    private readonly store: TtsOutboxStore = databaseTtsOutboxStore,
    private readonly checks: TwitchViewerChecks = new TwitchViewerChecks(rt),
  ) {}

  /**
   * Check and queue (or refund) waiting web TTS requests. A call while one
   * runs makes it go round once more when it's done. Never throws.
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
          this.rt.ctx.logger.warn({ err }, 'Twitch TTS website outbox failed');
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

    // Requests nobody got to in time, in any server: refunded.
    const stale = await this.store.waiting({
      now,
      take: BATCH,
      before: new Date(now.getTime() - TTS_WEB_STALE_MS),
    });
    for (const row of stale) {
      try {
        if (await this.store.claim(row.id, now, TTS_OUTBOX_LEASE_MS)) {
          await this.refund(byGuild.get(row.guildId) ?? null, row, 'not_processed', now);
        }
      } catch (err) {
        this.rt.ctx.logger.warn({ err, id: row.id }, 'Twitch TTS website stale refund failed');
      }
    }

    // Shutting down: leave them; the next start (or the stale sweep) gets them.
    if (byGuild.size === 0 || this.rt.tts.isStopping) return;
    const guildIds = [...byGuild.keys()];

    // Queued requests whose chat line didn't go out on an earlier tick.
    const since = new Date(now.getTime() - TTS_ANNOUNCE_RETRY_WINDOW_MS);
    for (const row of await this.store.unannounced({ guildIds, now, since, take: BATCH })) {
      const state = byGuild.get(row.guildId);
      if (!state) continue;
      try {
        if (await this.store.claimAnnouncement(row.id, now, since, TTS_ANNOUNCE_LEASE_MS)) {
          await this.resend(state, row);
        }
      } catch (err) {
        this.rt.ctx.logger.warn({ err, channel: state.login, id: row.id }, 'Twitch TTS website announcement retry failed');
      }
    }

    const rows = await this.store.waiting({ guildIds, now, take: BATCH });
    const streams = new Map<string, { live: boolean; streamId: string | null }>();
    for (const row of rows) {
      const state = byGuild.get(row.guildId);
      if (!state) continue;
      try {
        await this.process(state, row, now, streams);
      } catch (err) {
        // The lease runs out and a later tick tries again (counted).
        this.rt.ctx.logger.warn({ err, channel: state.login, id: row.id }, 'Twitch TTS website request failed');
      }
    }
  }

  private async process(
    state: ChannelState,
    row: TtsWebRow,
    now: Date,
    streams: Map<string, { live: boolean; streamId: string | null }>,
  ): Promise<void> {
    // The clock now, not the tick's: earlier requests may have taken a while.
    if (!(await this.store.claim(row.id, new Date(), TTS_OUTBOX_LEASE_MS))) return;
    if (row.attempts + 1 > TTS_OUTBOX_MAX_ATTEMPTS) return this.refund(state, row, 'not_processed', now);
    let open = streams.get(row.guildId);
    if (!open) {
      open = await this.store.openStream(row.guildId);
      streams.set(row.guildId, open);
    }
    if (redemptionStreamEnded(row, open)) return this.refund(state, row, 'stream_ended', now);

    // The viewer's level, asked of Twitch at most once and only when needed.
    let level: Promise<TwitchPermission | 'retry'> | null = null;
    const levelOf = () => (level ??= this.checks.viewerLevel(state, row.userId));

    // The reward outbox's text check, as an ordinary viewer first; only text
    // that would be refused asks Twitch who they are.
    const asRow = { id: row.id, input: row.text, userId: row.userId, login: row.login, displayName: row.displayName };
    if (webTextRefused(state, asRow)) {
      const known = await levelOf();
      if (known === 'retry') return;
      if (webTextRefused(state, asRow, known)) return this.refund(state, row, 'blocked', now);
    }
    const ban = await this.checks.banCheck(state, row.userId, 'website TTS');
    if (ban === 'retry') return;
    if (ban === 'banned') return this.refund(state, row, 'banned', now);
    if (ban === 'unchecked') return this.refund(state, row, 'unchecked', now);
    // What Twitch would have done to "!tts <text>" before the bot saw it.
    const chat = await this.checks.chatCheck(state, { id: row.id, userId: row.userId, text: row.text }, levelOf);
    if (chat === 'retry') return;
    const refusal = CHAT_REFUND[chat];
    if (refusal) return this.refund(state, row, refusal, now);

    // The same queue as !tts. A refusal refunds the request itself (once,
    // with the queue's reason), so there's nothing more to do for one here.
    // Making the voice can outlast the lease: it's renewed meanwhile, so no
    // other bot takes the request while this one is still on it.
    const name = row.displayName || row.login;
    const renew = setInterval(() => {
      this.store.renew(row.id, new Date(), TTS_OUTBOX_LEASE_MS).catch((err: unknown) => {
        this.rt.ctx.logger.warn({ err, id: row.id }, 'Twitch TTS website lease renewal failed');
      });
    }, TTS_OUTBOX_RENEW_MS);
    let result: TtsEnqueueResult;
    try {
      result = await this.rt.tts.enqueue(state, {
        source: 'web',
        user: { id: row.userId, login: row.login, name },
        text: row.text,
        cost: row.cost,
        exempt: row.staff,
        voice: row.voice,
        web: { requestId: row.id },
      });
    } finally {
      clearInterval(renew);
    }
    if (!result.ok) return;
    if (await this.rt.say(state, ttsWebAnnouncement(name, result))) {
      await this.store.announced(row.id, new Date());
      return;
    }
    // Its lease (set when it was queued) runs out and a later tick sends it again.
    this.rt.ctx.logger.warn(
      { channel: state.login, id: row.id },
      'Twitch TTS website: the chat line wasn’t sent; trying again',
    );
  }

  /** Send a queued request's chat line again, while its message still waits; marked announced once it went out. */
  private async resend(state: ChannelState, row: UnannouncedTtsWeb): Promise<void> {
    const waiting = row.messageStatus !== null && (TTS_ACTIVE_STATUSES as readonly string[]).includes(row.messageStatus);
    // Read, skipped or gone already: too late to say it's coming.
    if (!waiting) return this.store.announced(row.id, new Date());
    const line = ttsWebAnnouncement(row.displayName || row.login, { status: row.messageStatus ?? 'queued' });
    if (await this.rt.say(state, line)) return this.store.announced(row.id, new Date());
    this.rt.ctx.logger.warn(
      { channel: state.login, id: row.id },
      'Twitch TTS website: the chat line wasn’t sent again; trying again',
    );
  }

  private async refund(
    state: ChannelState | null,
    row: TtsWebRow,
    reason: TtsWebRefundReason,
    now: Date,
  ): Promise<void> {
    const refunded = await this.store.refund({ id: row.id, reason, pointsMax: TWITCH_POINTS_MAX, now });
    if (!refunded) return;
    const text = refunded.text.length > 120 ? `${refunded.text.slice(0, 119)}…` : refunded.text;
    const capped = refunded.refunded < refunded.cost;
    const entry: ModLogEntry = {
      kind: 'tts',
      action: 'rejected',
      detail: [
        `Website: refunded (${ttsWebRefundLabel(reason) ?? reason}) “${text}”`,
        refunded.cost > 0
          ? `(+${refunded.refunded.toLocaleString('en-US')} back${capped ? `, not ${refunded.cost.toLocaleString('en-US')}: points cap` : ''})`
          : null,
      ]
        .filter(Boolean)
        .join(' '),
      userLogin: refunded.login,
      userId: refunded.userId,
      actor: 'bot',
      data: { id: refunded.id, source: 'web', reason, cost: refunded.cost, refunded: refunded.refunded },
    };
    await (state ? this.rt.log(state, entry) : this.store.log(row.guildId, entry));
  }
}
