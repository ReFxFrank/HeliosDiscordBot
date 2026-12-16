import {
  AD_WARNING_TICK_MS,
  adBreakEndKey,
  adBreakEndPlan,
  adWarningPlan,
  parseAdBreakEnd,
  formatAdTimeLeft,
  parseAdSchedule,
  type AdSchedule,
} from '../lib/twitchChat/ads';
import { redis } from '../services/redis';
import { announce } from './twitchChatAlerts';
import type { ChannelState, ChatRuntime } from './twitchChatRuntime';

export { AD_WARNING_TICK_MS };
/** How often Twitch's ad schedule is fetched while live. */
const SCHEDULE_REFRESH_MS = 60_000;
/** Right before warning, a schedule older than this is fetched again (a snooze moves the ad). */
const CONFIRM_MS = 15_000;
/** After Twitch refuses (no broadcaster, missing permission), ask again this much later. */
const REFUSED_BACKOFF_MS = 10 * 60_000;
/**
 * After a failed request (network, timeout, 5xx, 429), ask again this much
 * later. Short, so a blip doesn't outlast the warning window.
 */
const ERROR_BACKOFF_MS = 2 * AD_WARNING_TICK_MS;
/** One warning per scheduled ad, even across a restart. */
const WARNED_TTL_SECONDS = 60 * 60;

interface ChannelAds {
  schedule: AdSchedule | null;
  fetchedAt: number;
  /** Don't ask Twitch again before this. */
  retryAt: number;
  /** `nextAdAt` of the ad already warned about. */
  warnedFor: number | null;
  /** Last failure reported in the log, so it isn't repeated every minute. */
  lastProblem: string | null;
}

/**
 * Posts the "Ad break warning" alert a set time before Twitch's next
 * scheduled (automatic) ad break. Twitch only knows the time of scheduled
 * breaks; ads started by hand are covered by the "Ad breaks" alert when they
 * begin. The same tick posts "Ad break over" once a running break's time is up.
 */
export class TwitchAdWarnings {
  private readonly channels = new Map<string, ChannelAds>();
  private running = false;

  constructor(private readonly rt: ChatRuntime) {}

  /**
   * `now` pins the clock for this tick (a test hook); otherwise the time is read
   * afresh around every Twitch request, since a slow one can take seconds.
   */
  async tick(states: readonly ChannelState[], now?: number): Promise<void> {
    if (this.running) return;
    this.running = true;
    const clock = now === undefined ? Date.now : () => now;
    try {
      // Break ends first: they only read Redis, so a slow Twitch request for
      // another channel's schedule can't hold them back.
      for (const state of states) {
        await this.checkBreakEnd(state, clock).catch((err: unknown) =>
          this.rt.ctx.logger.warn({ err, channel: state.login }, 'Twitch ad break over failed'),
        );
      }
      const seen = new Set<string>();
      for (const state of states) {
        seen.add(state.broadcasterId);
        await this.check(state, clock).catch((err: unknown) =>
          this.rt.ctx.logger.warn({ err, channel: state.login }, 'Twitch ad warning failed'),
        );
      }
      for (const id of this.channels.keys()) if (!seen.has(id)) this.channels.delete(id);
    } finally {
      this.running = false;
    }
  }

  private async check(state: ChannelState, clock: () => number): Promise<void> {
    const alert = state.config.alerts.adWarning;
    if (!alert.enabled || !alert.message.trim() || !state.live) {
      this.channels.delete(state.broadcasterId);
      return;
    }
    let ads = this.channels.get(state.broadcasterId);
    if (!ads) {
      ads = { schedule: null, fetchedAt: 0, retryAt: 0, warnedFor: null, lastProblem: null };
      this.channels.set(state.broadcasterId, ads);
    }
    // A pause after a failure only holds back requests; planning carries on
    // from the schedule already known.
    const canFetch = (): boolean => clock() >= ads.retryAt;
    const leadMs = state.config.alertOptions.adWarningSeconds * 1000;
    if (canFetch() && clock() - ads.fetchedAt >= SCHEDULE_REFRESH_MS) {
      await this.fetch(state, ads, clock);
    }
    let plan = adWarningPlan(ads.schedule, leadMs, clock(), ads.warnedFor);
    if (plan.action === 'warn' && clock() - ads.fetchedAt > CONFIRM_MS && canFetch()) {
      // A snooze moves the ad; when Twitch can't be asked, warn from what's known.
      await this.fetch(state, ads, clock);
      plan = adWarningPlan(ads.schedule, leadMs, clock(), ads.warnedFor);
    }
    if (plan.action !== 'warn' || !ads.schedule) return;

    const { nextAdAt, duration } = ads.schedule;
    ads.warnedFor = nextAdAt;
    const first = await redis
      .set(
        `twitchads:warned:${state.broadcasterId}:${nextAdAt}`,
        '1',
        'EX',
        WARNED_TTL_SECONDS,
        'NX',
      )
      .catch(() => 'OK');
    if (first !== 'OK') return;
    await announce(this.rt, state, 'adWarning', {
      timeleft: formatAdTimeLeft(plan.secondsLeft),
      seconds: plan.secondsLeft,
      duration,
    });
  }

  /**
   * "Ad break over": once the running break's time is up (saved when it
   * began), post the alert. Deleting the saved end claims it, so it's posted
   * once even if two ticks or bots race. An end long past (the bot was down)
   * or one reached after the stream ended is dropped quietly.
   */
  private async checkBreakEnd(state: ChannelState, clock: () => number): Promise<void> {
    const alert = state.config.alerts.adBreakEnd;
    // When off, the saved end just expires on its own.
    if (!alert.enabled || !alert.message.trim()) return;
    const key = adBreakEndKey(state.broadcasterId);
    const raw = await redis.get(key);
    if (!raw) return;
    const end = parseAdBreakEnd(raw);
    const plan = end ? adBreakEndPlan(end.endsAt, clock()) : 'stale';
    if (plan === 'wait') return;
    if ((await redis.del(key)) !== 1) return;
    if (plan !== 'post' || !end || !state.live) return;
    await announce(this.rt, state, 'adBreakEnd', { duration: end.duration });
  }

  /** Fetch the ad schedule; false (and a pause) when Twitch can't be asked. */
  private async fetch(state: ChannelState, ads: ChannelAds, clock: () => number): Promise<boolean> {
    const helix = await this.rt.broadcasterHelix(state);
    if (!helix) {
      this.refused(state, ads, clock(), 'the broadcaster isn’t connected', REFUSED_BACKOFF_MS);
      return false;
    }
    const res = await helix.request<{ data?: unknown }>('GET', '/channels/ads', {
      query: { broadcaster_id: state.broadcasterId },
    });
    if (res.status !== 200) {
      const refused = res.status === 401 || res.status === 403;
      this.refused(
        state,
        ads,
        clock(),
        `Twitch answered ${res.status || 'nothing'}${res.message ? `: ${res.message}` : ''}`,
        refused ? REFUSED_BACKOFF_MS : ERROR_BACKOFF_MS,
      );
      return false;
    }
    ads.schedule = parseAdSchedule(res.data?.data);
    ads.fetchedAt = clock();
    ads.lastProblem = null;
    return true;
  }

  private refused(
    state: ChannelState,
    ads: ChannelAds,
    now: number,
    problem: string,
    backoffMs: number,
  ): void {
    ads.retryAt = now + backoffMs;
    if (ads.lastProblem === problem) return;
    ads.lastProblem = problem;
    this.rt.ctx.logger.warn({ channel: state.login, problem }, 'Twitch ad schedule unavailable');
  }
}
