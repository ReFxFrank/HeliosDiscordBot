import { randomUUID } from 'node:crypto';
import {
  STREAM_ALERTS_FLOOD_MAX,
  STREAM_ALERTS_FLOOD_SECONDS,
  STREAM_ALERT_METRIC_LABELS,
  STREAM_ALERT_TTL,
  crossedMilestones,
  nextMilestone,
  pickEventAlert,
  pushStreamAlertEvent,
  raidPartyCooldownKey,
  raidPartyRunningKey,
  raidPartyRunningSeconds,
  streamAlertAvatar,
  streamAlertCounterKey,
  streamAlertFiredKey,
  streamAlertFiredSetKey,
  streamAlertFloodKey,
  streamAlertFollowKey,
  streamAlertPolledKey,
  streamAlertPriority,
  streamAlertSeenKey,
  streamAlertSubPoints,
  streamAlertTotalCounterKey,
  streamAlertTierLabel,
  streamAlertVars,
  streamAlertsOverlayKey,
  streamGoalWindow,
  streamGoalCounterKey,
  streamGoalWindowTtl,
  twitchGoalFiredKey,
  twitchGoalMetric,
  type StreamAlert,
  type StreamAlertEventBody,
  type StreamAlertEventName,
  type StreamAlertGoalTrigger,
  type StreamAlertMetric,
  type StreamAlertRaider,
  type StreamGoalSubOptions,
  type StreamGoalSubUnit,
} from '@refx/shared';
import { findBlockedTerm } from '../lib/twitchChat/filters';
import type { HelixGoal } from '../lib/twitchChat/helix';
import { redis } from '../services/redis';
import type { ChannelState, ChatEvent, ChatRuntime } from './twitchChatRuntime';

/**
 * Stream Alerts: goal alerts (follower, sub and bit goals set on the dashboard
 * or on Twitch), optional alerts for single events, and the Raid Party. The
 * bot counts and pushes small events into Redis; the OBS overlay
 * (/overlay/alerts/<key>) polls for them and plays them.
 *
 * Goal counters live in Redis per (metric, window), not per goal: each event
 * does one INCRBY per window, so a goal made mid-stream sees the stream's
 * progress straight away, and NX "fired" keys per milestone make the whole
 * path safe to replay. Every entry point is fire-and-forget and never throws.
 */

type GoalAlert = StreamAlert & { trigger: StreamAlertGoalTrigger };

/** A sub notice as goals count it. */
export interface SubCount {
  kind: 'sub' | 'resub' | 'gift';
  /** Subs (a gift bomb: its size). */
  count: number;
  /** Sub points (tier 1 = 1, tier 2 = 2, tier 3 = 6, Prime = 1). */
  points: number;
}

/** One event's worth of goal progress. */
export type MetricHit =
  { metric: 'followers' | 'bits'; amount: number } | { metric: 'subs'; sub: SubCount };

/** Who tipped a goal over, for $(name) and $(amount). */
interface Tipper {
  name?: string;
  amount?: number;
}

type SubOptions = StreamGoalSubOptions;
const DEFAULT_SUB_OPTIONS: SubOptions = { countResubs: true, giftsCount: true, subUnit: 'count' };

/**
 * Atomic "add to the cached Helix total, only if there is one": a missing
 * total is seeded by the tick (silently), never started from an event.
 */
export const STREAM_ALERT_INCR_IF_EXISTS_LUA = `
if redis.call('EXISTS', KEYS[1]) == 1 then
  local n = redis.call('INCRBY', KEYS[1], ARGV[1])
  redis.call('EXPIRE', KEYS[1], ARGV[2])
  return n
end
return false
`;

/**
 * How much one event adds to a counter. Totals follow Twitch's own number
 * (a resub doesn't change it); other windows follow the goal's sub options.
 */
export function goalDelta(hit: MetricHit, options: SubOptions | null, total: boolean): number {
  if (hit.metric !== 'subs') return Math.max(0, Math.floor(hit.amount));
  const { kind, count, points } = hit.sub;
  const opts = options ?? DEFAULT_SUB_OPTIONS;
  if (kind === 'resub' && (total || !opts.countResubs)) return 0;
  if (kind === 'gift' && !total && !opts.giftsCount) return 0;
  return Math.max(0, Math.floor(opts.subUnit === 'points' ? points : count));
}

// ── Plumbing ────────────────────────────────────────────────────────────────

/** Run in the background; log and swallow anything that goes wrong. */
function inBackground(
  rt: ChatRuntime,
  state: ChannelState,
  what: string,
  run: () => Promise<void>,
): void {
  const warn = (err: unknown) =>
    rt.ctx.logger.warn({ err, channel: state.login, what }, 'Twitch stream alert failed');
  try {
    void run().catch(warn);
  } catch (err) {
    warn(err);
  }
}

/** SET NX EX: true the first time. */
async function first(key: string, seconds: number): Promise<boolean> {
  return (await redis.set(key, '1', 'EX', Math.max(1, Math.ceil(seconds)), 'NX')) === 'OK';
}

/** Push one event for the overlay; false (logged) when Redis refused. */
async function pushOne(
  rt: ChatRuntime,
  state: ChannelState,
  body: StreamAlertEventBody,
): Promise<boolean> {
  try {
    await pushStreamAlertEvent(redis, state.guildId, body);
    return true;
  } catch (err) {
    rt.ctx.logger.warn(
      { err, channel: state.login, type: body.type },
      'Twitch stream alert push failed',
    );
    return false;
  }
}

/** Push in order (goal alerts first, then the event alert that caused them). */
async function pushAll(
  rt: ChatRuntime,
  state: ChannelState,
  bodies: readonly (StreamAlertEventBody | null)[],
): Promise<void> {
  for (const body of bodies) if (body) await pushOne(rt, state, body);
}

/** A goal alert to push, and the fired marks it took (freed again if it can't be pushed). */
export interface GoalFire {
  body: StreamAlertEventBody;
  fired: string[];
}

/**
 * Push goal alerts. One Redis refused is unmarked again, so the milestone
 * can still play at its next crossing instead of being lost for good.
 */
async function pushGoals(
  rt: ChatRuntime,
  state: ChannelState,
  fires: readonly GoalFire[],
): Promise<void> {
  for (const { body, fired } of fires) {
    if (await pushOne(rt, state, body)) continue;
    if (fired.length > 0) await redis.del(...fired).catch(() => undefined);
  }
}

/**
 * Whether a goal alert pushed now would be seen: while live, or while the
 * overlay is open (its heartbeat). Asked once per event, and only if needed.
 */
function seenCheck(state: ChannelState): () => Promise<boolean> {
  let answer: Promise<boolean> | null = null;
  return () => {
    answer ??= state.live
      ? Promise.resolve(true)
      : redis
          .get(streamAlertsOverlayKey(state.guildId))
          .then((value) => Boolean(value))
          .catch(() => false);
    return answer;
  };
}

/** The current stream's id, or null while offline (nothing counts toward "this stream" goals). */
async function currentStreamId(rt: ChatRuntime, state: ChannelState): Promise<string | null> {
  if (state.liveStream?.id) return state.liveStream.id;
  if (!state.live) return null;
  return (await rt.stream(state))?.id ?? null;
}

function goalAlerts(state: ChannelState, metric?: StreamAlertMetric): GoalAlert[] {
  return state.config.streamAlerts.alerts.filter(
    (alert): alert is GoalAlert =>
      alert.trigger.type === 'goal' && (!metric || alert.trigger.metric === metric),
  );
}

// ── Goals ───────────────────────────────────────────────────────────────────

interface Counter {
  key: string;
  window: string;
  delta: number;
  goals: GoalAlert[];
}

/** Add to a counter; the new value, or null when a total isn't cached yet. */
async function bump(counter: Counter): Promise<number | null> {
  if (counter.window === 'total') {
    const raw = await redis.eval(
      STREAM_ALERT_INCR_IF_EXISTS_LUA,
      1,
      counter.key,
      counter.delta,
      STREAM_ALERT_TTL.total,
    );
    const value = typeof raw === 'number' ? raw : raw === null ? Number.NaN : Number(raw);
    return Number.isFinite(value) ? value : null;
  }
  const now = await redis.incrby(counter.key, counter.delta);
  await redis.expire(counter.key, streamGoalWindowTtl(counter.window));
  return now;
}

/**
 * A goal's alert when the count went past a milestone not fired before. All
 * crossed milestones are marked; one alert plays, showing the highest. When
 * nobody could see it (offline, no overlay) it's marked without playing.
 */
async function fireGoal(
  rt: ChatRuntime,
  state: ChannelState,
  alert: GoalAlert,
  window: string,
  old: number,
  now: number,
  tipper: Tipper,
  visible: () => Promise<boolean>,
): Promise<GoalFire | null> {
  if (!state.config.streamAlerts.enabled || !alert.enabled) return null;
  const { trigger } = alert;
  const milestones = crossedMilestones(old, now, trigger.target, trigger.mode);
  if (milestones.length === 0) return null;
  const ttl = streamGoalWindowTtl(window);
  let top: number | null = null;
  const fired: string[] = [];
  for (const milestone of milestones) {
    const key = streamAlertFiredKey(state.guildId, alert.id, window, milestone);
    if (await first(key, ttl)) {
      top = milestone;
      fired.push(key);
    }
  }
  if (fired.length > 0 && window.startsWith('since:')) {
    // "Reset progress" (Since goals only) deletes these marks from this set.
    const set = streamAlertFiredSetKey(state.guildId, alert.id);
    await redis.sadd(set, ...fired);
    await redis.expire(set, ttl);
  }
  if (top === null) return null;
  if (!(await visible())) {
    rt.ctx.logger.info(
      { channel: state.login, alert: alert.name, milestone: top },
      'Stream alert goal reached while nobody could see it; marked without playing',
    );
    return null;
  }
  return {
    fired,
    body: {
      type: 'alert',
      id: randomUUID(),
      source: 'live',
      alertId: alert.id,
      trigger: 'goal',
      priority: streamAlertPriority('goal'),
      vars: streamAlertVars({
        goal: alert.name,
        metric: STREAM_ALERT_METRIC_LABELS[trigger.metric],
        count: now,
        target: top,
        next:
          trigger.mode === 'every'
            ? (nextMilestone(now, trigger.target, 'every') ?? undefined)
            : undefined,
        name: tipper.name,
        amount: tipper.amount,
      }),
    },
  };
}

/** Every way a sub goal can count (resubs or not, gifts or not, subs or points). */
const SUB_VARIANTS: readonly SubOptions[] = [true, false].flatMap((countResubs) =>
  [true, false].flatMap((giftsCount) =>
    (['count', 'points'] as const).map((subUnit) => ({ countResubs, giftsCount, subUnit })),
  ),
);

/**
 * Count one event toward every window that needs it and return the goal
 * alerts it set off. The stream window always counts while live, for subs
 * in every way a sub goal can count them, so a goal made or changed
 * mid-stream is accurate straight away. "Since" and "total" windows count
 * only for the goals that use them. Switched-off alerts still count.
 */
export async function countMetric(
  rt: ChatRuntime,
  state: ChannelState,
  hit: MetricHit,
  tipper: Tipper,
): Promise<GoalFire[]> {
  const streamId = await currentStreamId(rt, state);
  const counters = new Map<string, Counter>();
  const add = (key: string, window: string, delta: number, goal?: GoalAlert) => {
    const counter = counters.get(key) ?? { key, window, delta, goals: [] };
    if (goal) counter.goals.push(goal);
    counters.set(key, counter);
  };
  if (streamId) {
    const window = `stream:${streamId}`;
    if (hit.metric === 'subs') {
      for (const options of SUB_VARIANTS) {
        add(
          streamGoalCounterKey(state.guildId, { metric: 'subs', ...options }, window),
          window,
          goalDelta(hit, options, false),
        );
      }
    } else {
      add(
        streamAlertCounterKey(state.guildId, hit.metric, window),
        window,
        goalDelta(hit, null, false),
      );
    }
  }
  for (const alert of goalAlerts(state, hit.metric)) {
    const window = streamGoalWindow(alert.trigger, streamId);
    if (!window) continue;
    add(
      streamGoalCounterKey(state.guildId, alert.trigger, window),
      window,
      goalDelta(hit, alert.trigger, window === 'total'),
      alert,
    );
  }

  const visible = seenCheck(state);
  const bodies: GoalFire[] = [];
  for (const counter of counters.values()) {
    if (counter.delta <= 0) continue;
    const now = await bump(counter);
    if (now === null) continue;
    for (const alert of counter.goals) {
      const body = await fireGoal(
        rt,
        state,
        alert,
        counter.window,
        now - counter.delta,
        now,
        tipper,
        visible,
      );
      if (body) bodies.push(body);
    }
  }
  return bodies;
}

// ── Event alerts ────────────────────────────────────────────────────────────

/** One more event alert in the flood bucket; false once it's over the limit. */
async function underFloodLimit(state: ChannelState): Promise<boolean> {
  const key = streamAlertFloodKey(state.guildId);
  const count = await redis.incr(key);
  await redis.expire(key, STREAM_ALERTS_FLOOD_SECONDS, 'NX');
  return count <= STREAM_ALERTS_FLOOD_MAX;
}

/**
 * The event alert for an event (the variant with the highest minimum it
 * reaches), or null. Never throws: a Redis error on the flood bucket skips
 * this alert (logged) and leaves the goal alerts around it alone.
 */
async function eventAlert(
  rt: ChatRuntime,
  state: ChannelState,
  event: StreamAlertEventName,
  amount: number,
  vars: Record<string, unknown>,
): Promise<StreamAlertEventBody | null> {
  const section = state.config.streamAlerts;
  if (!section.enabled) return null;
  const alert = pickEventAlert(section.alerts, event, amount);
  if (!alert) return null;
  let allowed: boolean;
  try {
    allowed = await underFloodLimit(state);
  } catch (err) {
    rt.ctx.logger.warn(
      { err, channel: state.login, event },
      'Stream alert skipped (flood check failed)',
    );
    return null;
  }
  if (!allowed) {
    rt.ctx.logger.info({ channel: state.login, event }, 'Stream alert skipped (flood guard)');
    return null;
  }
  return {
    type: 'alert',
    id: randomUUID(),
    source: 'live',
    alertId: alert.id,
    trigger: 'event',
    event,
    priority: streamAlertPriority('event', event),
    vars: streamAlertVars(vars),
  };
}

// ── Cheers ──────────────────────────────────────────────────────────────────

/**
 * A cheer's words for $(message): cheermotes taken out, and nothing at all
 * when it hits the channel's blocked terms (it's going on stream).
 */
export function cheerMessage(
  state: Pick<ChannelState, 'blocked' | 'broadcasterId'>,
  chat: Pick<ChatEvent, 'message' | 'message_id'>,
): string {
  const fragments = chat.message.fragments;
  const raw = fragments?.length
    ? fragments
        .filter((fragment) => fragment.type !== 'cheermote')
        .map((fragment) => fragment.text)
        .join('')
    : chat.message.text.replace(/\bcheer\d+\b/gi, '');
  const text = raw.replace(/\s+/g, ' ').trim();
  if (!text) return '';
  const key = `${state.broadcasterId}:stream-alert:${chat.message_id}`;
  return findBlockedTerm(state.blocked, text, key) ? '' : text;
}

/**
 * A cheer in this channel's chat (not a Shared Chat partner's). Called
 * whether or not moderation removed the message: the bits were spent, so
 * they count, but a removed message is never shown. Bits count here only
 * when the broadcaster's channel.bits.use isn't subscribed (it counts them
 * then, power-ups included); the cheer alert always comes from chat.
 */
export function alertsOnCheer(
  rt: ChatRuntime,
  state: ChannelState,
  chat: ChatEvent,
  options: { moderated: boolean },
): void {
  const bits = chat.cheer?.bits ?? 0;
  if (!(bits > 0)) return;
  inBackground(rt, state, 'bits', async () => {
    if (chat.message_id) {
      const fresh = await first(
        streamAlertSeenKey(state.guildId, 'cheer', chat.message_id),
        STREAM_ALERT_TTL.seen,
      );
      if (!fresh) return;
    }
    const name = chat.chatter_user_name || chat.chatter_user_login;
    const countHere = !rt.broadcasterEvents(state).has('channel.bits.use');
    const goals = countHere
      ? await countMetric(rt, state, { metric: 'bits', amount: bits }, { name, amount: bits })
      : [];
    await pushGoals(rt, state, goals);
    const message = options.moderated ? '' : cheerMessage(state, chat);
    const alert = await eventAlert(rt, state, 'bits', bits, { name, amount: bits, message });
    await pushAll(rt, state, [alert]);
  });
}

// ── Subs ────────────────────────────────────────────────────────────────────

/** The parts of a channel.chat.notification event Stream Alerts reads. */
export interface StreamAlertNotification {
  notice_type: string;
  message_id?: string;
  source_broadcaster_user_id?: string | null;
  chatter_user_login?: string;
  chatter_user_name?: string;
  chatter_is_anonymous?: boolean;
  sub?: { sub_tier?: string; is_prime?: boolean } | null;
  resub?: {
    cumulative_months?: number;
    streak_months?: number | null;
    sub_tier?: string;
    is_prime?: boolean;
  } | null;
  sub_gift?: {
    recipient_user_name?: string;
    sub_tier?: string;
    community_gift_id?: string | null;
  } | null;
  community_sub_gift?: { total?: number; sub_tier?: string } | null;
}

/** What a notice counts and which event alert it plays; null when it's not for us. */
export function notificationPlan(
  event: StreamAlertNotification,
  broadcasterId: string,
): {
  sub: SubCount;
  event: StreamAlertEventName;
  amount: number;
  vars: Record<string, unknown>;
} | null {
  // Shared Chat delivers partner channels' notices too (shared_chat_sub, …).
  if (event.notice_type.startsWith('shared_chat')) return null;
  if (event.source_broadcaster_user_id && event.source_broadcaster_user_id !== broadcasterId) {
    return null;
  }
  const name = event.chatter_is_anonymous
    ? 'Anonymous'
    : event.chatter_user_name || event.chatter_user_login || '';
  switch (event.notice_type) {
    case 'sub': {
      if (!event.sub) return null;
      const { sub_tier: tier, is_prime: prime = false } = event.sub;
      return {
        sub: { kind: 'sub', count: 1, points: streamAlertSubPoints(tier, prime) },
        event: 'sub',
        amount: 0,
        vars: { name, tier: streamAlertTierLabel(tier, prime), months: 1 },
      };
    }
    case 'resub': {
      if (!event.resub) return null;
      const { sub_tier: tier, is_prime: prime = false } = event.resub;
      const months = Math.max(1, Math.floor(event.resub.cumulative_months ?? 1));
      return {
        sub: { kind: 'resub', count: 1, points: streamAlertSubPoints(tier, prime) },
        event: 'resub',
        amount: months,
        vars: {
          name,
          tier: streamAlertTierLabel(tier, prime),
          months,
          streak: event.resub.streak_months ?? undefined,
        },
      };
    }
    case 'sub_gift': {
      // Part of a gift bomb: its community_sub_gift counts and plays for all of them.
      if (!event.sub_gift || event.sub_gift.community_gift_id) return null;
      const tier = event.sub_gift.sub_tier;
      return {
        sub: { kind: 'gift', count: 1, points: streamAlertSubPoints(tier) },
        event: 'giftsub',
        amount: 0,
        vars: {
          name,
          recipient: event.sub_gift.recipient_user_name,
          tier: streamAlertTierLabel(tier),
        },
      };
    }
    case 'community_sub_gift': {
      if (!event.community_sub_gift) return null;
      const total = Math.max(1, Math.floor(event.community_sub_gift.total ?? 1));
      const tier = event.community_sub_gift.sub_tier;
      return {
        sub: { kind: 'gift', count: total, points: total * streamAlertSubPoints(tier) },
        event: 'giftbomb',
        amount: total,
        vars: { name, amount: total, tier: streamAlertTierLabel(tier) },
      };
    }
    default:
      return null;
  }
}

/** channel.chat.notification: subs, resubs, gift subs and gift bombs. */
export function alertsOnNotification(
  rt: ChatRuntime,
  state: ChannelState,
  event: StreamAlertNotification,
): void {
  const plan = notificationPlan(event, state.broadcasterId);
  if (!plan) return;
  inBackground(rt, state, event.notice_type, async () => {
    if (event.message_id) {
      const fresh = await first(
        streamAlertSeenKey(state.guildId, 'n', event.message_id),
        STREAM_ALERT_TTL.seen,
      );
      if (!fresh) return;
    }
    const goals = await countMetric(
      rt,
      state,
      { metric: 'subs', sub: plan.sub },
      {
        name: typeof plan.vars.name === 'string' ? plan.vars.name : undefined,
        amount: plan.sub.count,
      },
    );
    await pushGoals(rt, state, goals);
    const alert = await eventAlert(rt, state, plan.event, plan.amount, plan.vars);
    await pushAll(rt, state, [alert]);
  });
}

// ── Raids ───────────────────────────────────────────────────────────────────

/** The raider's profile picture, only from Twitch's image host; null on any failure. */
async function raiderAvatar(rt: ChatRuntime, userId: string): Promise<string | null> {
  if (!userId) return null;
  try {
    const [user] = await rt.helix.usersById([userId]);
    return streamAlertAvatar(user?.profile_image_url);
  } catch {
    return null;
  }
}

/**
 * Start the Raid Party for a raid when it's on, big enough and not cooling
 * down. True when it started (then the raid's own event alert is skipped).
 */
async function startRaidParty(
  rt: ChatRuntime,
  state: ChannelState,
  fromId: string,
  raider: Omit<StreamAlertRaider, 'avatar'>,
  viewers: number,
): Promise<boolean> {
  const section = state.config.streamAlerts;
  const party = section.raidParty;
  if (!section.enabled || !party.enabled || viewers < party.minViewers) return false;
  const cooldownKey = raidPartyCooldownKey(state.guildId);
  if (party.cooldownSeconds > 0 && !(await first(cooldownKey, party.cooldownSeconds))) {
    rt.ctx.logger.info({ channel: state.login, raider: raider.login }, 'Raid party cooling down');
    return false;
  }
  const id = randomUUID();
  const avatar = await raiderAvatar(rt, fromId);
  const pushed = await pushOne(rt, state, {
    type: 'party',
    id,
    source: 'live',
    raider: { ...raider, avatar },
    viewers,
  });
  if (!pushed) {
    // It never started, so the next raid may try again.
    if (party.cooldownSeconds > 0) await redis.del(cooldownKey).catch(() => undefined);
    return false;
  }
  await redis
    .set(raidPartyRunningKey(state.guildId), id, 'EX', raidPartyRunningSeconds(party))
    .catch(() => undefined);
  return true;
}

async function onRaid(rt: ChatRuntime, state: ChannelState, event: Record<string, unknown>) {
  const str = (key: string) => (typeof event[key] === 'string' ? (event[key] as string) : '');
  const viewers =
    typeof event.viewers === 'number' && Number.isFinite(event.viewers)
      ? Math.max(0, Math.floor(event.viewers))
      : 0;
  const fromId = str('from_broadcaster_user_id');
  if (fromId) {
    const fresh = await first(
      streamAlertSeenKey(state.guildId, 'raid', fromId),
      STREAM_ALERT_TTL.seenRaid,
    );
    if (!fresh) return;
  }
  const login = str('from_broadcaster_user_login');
  const name = str('from_broadcaster_user_name') || login;
  if (await startRaidParty(rt, state, fromId, { name, login }, viewers)) return;
  const alert = await eventAlert(rt, state, 'raid', viewers, { raider: name, name, viewers });
  await pushAll(rt, state, [alert]);
}

// ── Twitch Creator Goals ────────────────────────────────────────────────────

const sameGoalType = (a: string, b: string) =>
  a === b || (twitchGoalMetric(a) === 'followers' && twitchGoalMetric(b) === 'followers');

/**
 * Whether a progress event below the target means the broadcaster reset the
 * goal. Twitch sends current_amount 0 for a reset. The new_* types (and
 * new_bit, new_cheerer) only ever go up, so any drop below the target is a
 * reset too. Follower and subscription goals drop with unfollows and ended
 * subs, so only 0 counts there, and churn around the target never replays.
 */
export function twitchGoalWasReset(type: string, current: number, target: number): boolean {
  if (current <= 0) return true;
  return type.startsWith('new_') && current < target;
}

/**
 * A Twitch goal reached: once per (goal, target), every switched-on alert
 * for its kind plays. Marked even with no alert, so one made later never
 * plays for a goal already reached.
 */
async function onTwitchGoal(
  rt: ChatRuntime,
  state: ChannelState,
  goal: { id: string; type: string; description: string; current: number; target: number },
): Promise<void> {
  const firedKey = twitchGoalFiredKey(state.guildId, goal.id, goal.target);
  const fresh = await first(firedKey, STREAM_ALERT_TTL.twitchGoal);
  if (!fresh) {
    // Still reached: keep the mark for as long as the goal stays reached, so
    // a goal left up for over a month never plays again on the next event.
    await redis.expire(firedKey, STREAM_ALERT_TTL.twitchGoal);
    return;
  }
  const section = state.config.streamAlerts;
  if (!section.enabled) return;
  const alerts = section.alerts.filter(
    (alert) =>
      alert.enabled &&
      alert.trigger.type === 'twitch-goal' &&
      alert.trigger.goalTypes.some((type) => sameGoalType(type, goal.type)),
  );
  if (alerts.length === 0) return;
  if (!(await seenCheck(state)())) {
    rt.ctx.logger.info(
      { channel: state.login, goal: goal.id },
      'Twitch goal reached while nobody could see it; marked without playing',
    );
    return;
  }
  const metric = twitchGoalMetric(goal.type);
  await pushAll(
    rt,
    state,
    alerts.map((alert) => ({
      type: 'alert' as const,
      id: randomUUID(),
      source: 'live' as const,
      alertId: alert.id,
      trigger: 'twitch-goal' as const,
      priority: streamAlertPriority('twitch-goal'),
      vars: streamAlertVars({
        goal: goal.description || alert.name,
        count: goal.current,
        target: goal.target,
        metric: metric ? STREAM_ALERT_METRIC_LABELS[metric] : undefined,
      }),
    })),
  );
}

/**
 * On the broadcaster's session: goals already reached are marked, so a
 * restart (or a reconnect that grants the scope) never plays them again.
 */
export function seedTwitchGoals(
  rt: ChatRuntime,
  state: ChannelState,
  helix: { goals(broadcasterId: string): Promise<HelixGoal[] | null> },
): void {
  inBackground(rt, state, 'goal seed', async () => {
    const goals = await helix.goals(state.broadcasterId);
    for (const goal of goals ?? []) {
      const target = Number(goal.target_amount);
      if (!goal.id || !(target > 0) || !(Number(goal.current_amount) >= target)) continue;
      await first(twitchGoalFiredKey(state.guildId, goal.id, target), STREAM_ALERT_TTL.twitchGoal);
    }
  });
}

// ── Channel events ──────────────────────────────────────────────────────────

/**
 * Follows, raids, Twitch goals and Bits use. `messageId` is EventSub's own
 * message id: Bits use events carry no id of their own, so they dedupe on it.
 */
export function alertsOnChannelEvent(
  rt: ChatRuntime,
  state: ChannelState,
  type: string,
  event: Record<string, unknown>,
  messageId?: string,
): void {
  const str = (key: string) => (typeof event[key] === 'string' ? (event[key] as string) : '');
  const num = (key: string) =>
    typeof event[key] === 'number' && Number.isFinite(event[key]) ? (event[key] as number) : 0;
  switch (type) {
    case 'channel.follow': {
      const userId = str('user_id');
      if (!userId) return;
      inBackground(rt, state, 'follow', async () => {
        // Our own key: analytics has already marked the follow seen by now.
        const fresh = await first(
          streamAlertFollowKey(state.guildId, userId),
          STREAM_ALERT_TTL.follow,
        );
        if (!fresh) return;
        const name = str('user_name') || str('user_login');
        const goals = await countMetric(
          rt,
          state,
          { metric: 'followers', amount: 1 },
          { name, amount: 1 },
        );
        await pushGoals(rt, state, goals);
        const alert = await eventAlert(rt, state, 'follow', 0, { name });
        await pushAll(rt, state, [alert]);
      });
      return;
    }
    case 'channel.raid':
      inBackground(rt, state, 'raid', () => onRaid(rt, state, event));
      return;
    case 'channel.goal.begin':
    case 'channel.goal.progress':
    case 'channel.goal.end': {
      const target = Math.floor(num('target_amount'));
      const current = Math.floor(num('current_amount'));
      const id = str('id');
      const reached =
        target > 0 &&
        (current >= target || (type === 'channel.goal.end' && event.is_achieved === true));
      if (id && !reached && type === 'channel.goal.progress' && target > 0) {
        if (twitchGoalWasReset(str('type'), current, target)) {
          // Reset on Twitch: the next time it's reached plays again.
          inBackground(rt, state, 'twitch goal reset', async () => {
            await redis.del(twitchGoalFiredKey(state.guildId, id, target));
          });
        }
        return;
      }
      if (!id || !reached) return;
      inBackground(rt, state, 'twitch goal', () =>
        onTwitchGoal(rt, state, {
          id,
          type: str('type'),
          description: str('description'),
          current,
          target,
        }),
      );
      return;
    }
    case 'channel.bits.use': {
      const bits = Math.floor(num('bits'));
      if (bits <= 0) return;
      inBackground(rt, state, 'bits use', async () => {
        if (messageId) {
          const fresh = await first(
            streamAlertSeenKey(state.guildId, 'bits', messageId),
            STREAM_ALERT_TTL.seen,
          );
          if (!fresh) return;
        }
        const name = str('user_name') || str('user_login');
        const goals = await countMetric(
          rt,
          state,
          { metric: 'bits', amount: bits },
          { name, amount: bits },
        );
        await pushGoals(rt, state, goals);
        // Cheers play their alert from chat (moderation-aware); power-ups play here, with no message.
        const alert =
          str('type') === 'cheer'
            ? null
            : await eventAlert(rt, state, 'bits', bits, { name, amount: bits });
        await pushAll(rt, state, [alert]);
      });
      return;
    }
    default:
  }
}

// ── Total correction (every minute, from the analytics tick) ────────────────

async function helixTotals(
  rt: ChatRuntime,
  state: ChannelState,
  metric: 'followers' | 'subs',
): Promise<Partial<Record<StreamGoalSubUnit, number>> | null> {
  if (metric === 'followers') {
    const count = await rt.helix.followerCount(state.broadcasterId);
    return typeof count === 'number' ? { count } : null;
  }
  const helix = await rt.broadcasterHelix(state);
  const summary = helix ? await helix.subscriptionSummary(state.broadcasterId) : null;
  return summary ? { count: summary.total, points: summary.points } : null;
}

async function correctTotals(
  rt: ChatRuntime,
  state: ChannelState,
  goals: GoalAlert[],
): Promise<void> {
  const visible = seenCheck(state);
  for (const metric of ['followers', 'subs'] as const) {
    const mine = goals.filter((goal) => goal.trigger.metric === metric);
    if (mine.length === 0) continue;
    const paced = await first(
      streamAlertPolledKey(state.guildId, metric),
      state.live ? STREAM_ALERT_TTL.polledLive : STREAM_ALERT_TTL.polledOffline,
    );
    if (!paced) continue;
    const values = await helixTotals(rt, state, metric);
    if (!values) continue;
    const unitOf = (goal: GoalAlert): StreamGoalSubUnit =>
      metric === 'subs' ? goal.trigger.subUnit : 'count';
    for (const unit of new Set(mine.map(unitOf))) {
      const value = values[unit];
      if (typeof value !== 'number' || !Number.isFinite(value)) continue;
      const key = streamAlertTotalCounterKey(state.guildId, metric, unit);
      const cached = await redis.get(key);
      await redis.set(key, String(Math.floor(value)), 'EX', STREAM_ALERT_TTL.total);
      // First run, expired or a goal just made: seeded silently, so "every
      // 100 followers" made at 1,234 doesn't play twelve alerts.
      const old = cached === null ? Number.NaN : Number(cached);
      if (!Number.isFinite(old) || value <= old) continue;
      const fires: GoalFire[] = [];
      for (const goal of mine.filter((g) => unitOf(g) === unit)) {
        const fire = await fireGoal(rt, state, goal, 'total', old, Math.floor(value), {}, visible);
        if (fire) fires.push(fire);
      }
      await pushGoals(rt, state, fires);
    }
  }
}

/**
 * Keeps "total" goals in step with Twitch: Helix every 5 minutes while live
 * (30 offline), only while a switched-on total goal exists. A crossing only
 * this poll finds (events missed while the bot was down) fires by the same
 * rules, but only when someone can see it.
 */
export function streamAlertsTick(rt: ChatRuntime, state: ChannelState): void {
  let goals: GoalAlert[];
  try {
    goals = goalAlerts(state).filter((goal) => goal.enabled && goal.trigger.scope === 'total');
  } catch {
    return;
  }
  if (goals.length === 0) return;
  inBackground(rt, state, 'total', () => correctTotals(rt, state, goals));
}
