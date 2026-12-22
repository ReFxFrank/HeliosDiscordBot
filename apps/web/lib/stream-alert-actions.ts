'use server';

import { randomUUID } from 'node:crypto';
import { prisma } from '@refx/database';
import {
  STREAM_ALERTS_NOT_OPEN_NOTE,
  STREAM_ALERTS_SKIP_THROTTLE_MS,
  STREAM_ALERTS_TEST_THROTTLE_MS,
  STREAM_ALERT_EVENTS,
  STREAM_ALERT_ID,
  STREAM_ALERT_TRIGGER_TYPES,
  pushStreamAlertEvent,
  raidPartyRunningKey,
  raidPartyRunningSeconds,
  raidPartySchema,
  streamAlertAvatar,
  streamAlertDesignSchema,
  streamAlertFiredSetKey,
  streamAlertPriority,
  streamAlertVar,
  streamAlertVars,
  streamAlertsOverlayKey,
  streamAlertsSkipKey,
  streamAlertsTestKey,
  streamGoalCounterKey,
  streamGoalWindow,
  twitchChatConfigSchema,
  type StreamAlertEventBody,
  type StreamAlertEventName,
  type StreamAlertTriggerType,
  type StreamAlertVars,
  type TwitchStreamAlerts,
} from '@refx/shared';
import { writeAuditLog } from './audit';
import { assertCanManage, requireSession } from './auth-guards';
import type { ActionResult } from './config-core';
import { getRedis } from './redis';
import { twitchAppGet } from './twitch-avatars';

/**
 * The Stream Alerts page's buttons: send a test alert or a test party to the
 * overlay in OBS (with the editor's unsaved design), start or stop the raid
 * party by hand, skip or clear the alert queue, reset a goal's progress, and
 * read the overlay's live status. Every action checks the session and that
 * the user can manage the server. Tests, Start and Stop share a short
 * per-server throttle so a held-down button can't flood the overlay.
 */

export interface StreamAlertActionResult extends ActionResult {
  /** Sent, but something the streamer should know (e.g. the overlay isn't open). */
  note?: string;
}

/** A goal alert's count as the bot has it now. */
export interface StreamAlertGoalProgress {
  alertId: string;
  /** The count in the goal's current window; null when nothing is counted yet. */
  count: number | null;
  /**
   * The window counted in ("stream:<id>", "since:<ms>" or "total"), or null
   * when nothing counts right now (a "This stream" goal while offline).
   */
  window: string | null;
}

export interface StreamAlertsStatusResult {
  /** The overlay has polled in the last STREAM_ALERTS_OVERLAY_TTL_SECONDS. */
  overlayOpen: boolean;
  /** A party is playing (Stop party is useful). */
  partyRunning: boolean;
  /** The channel is live, as far as the stream history knows. */
  live: boolean;
  /** One entry per goal alert, in the saved order. */
  goals: StreamAlertGoalProgress[];
}

/** The part of a trigger a test needs: which kind, and which event for an event alert. */
export interface StreamAlertTestTrigger {
  type: StreamAlertTriggerType;
  event?: StreamAlertEventName;
}

const BUSY = 'One test at a time. Try again in a moment.';
const SEND_FAILED = 'Couldn’t send it. Try again in a moment.';
const LOAD_FAILED = 'Couldn’t read the saved settings. Try again in a moment.';
/** The sample raider of a test party. */
const TEST_RAIDER = { name: 'FroggoFan', login: 'froggofan', avatar: null } as const;
const TEST_VIEWERS = 42;
const LOGIN = /^[A-Za-z0-9_]{1,25}$/;

async function guard(guildId: string): Promise<{ userId: string }> {
  const session = await requireSession();
  await assertCanManage(session, guildId);
  return { userId: session.user.id };
}

/** The saved section and module switch; null when the database couldn't be read. */
async function loadSection(
  guildId: string,
): Promise<{ section: TwitchStreamAlerts; moduleEnabled: boolean } | null> {
  let row: { config: unknown; enabled: boolean } | null;
  try {
    row = await prisma.guildModuleConfig.findUnique({
      where: { guildId_module: { guildId, module: 'TWITCH_CHAT' } },
      select: { config: true, enabled: true },
    });
  } catch {
    return null;
  }
  const parsed = twitchChatConfigSchema.safeParse(row?.config ?? {});
  const section = parsed.success
    ? parsed.data.streamAlerts
    : twitchChatConfigSchema.parse({}).streamAlerts;
  return { section, moduleEnabled: Boolean(row?.enabled) && parsed.success };
}

/** Take the throttle; false when another test, Start or Stop just ran. */
async function takeThrottle(guildId: string): Promise<boolean> {
  const free = await getRedis().set(
    streamAlertsTestKey(guildId),
    '1',
    'PX',
    STREAM_ALERTS_TEST_THROTTLE_MS,
    'NX',
  );
  return free === 'OK';
}

/** One Skip counts for a moment; false when one was just sent. */
async function takeSkip(guildId: string): Promise<boolean> {
  const free = await getRedis().set(
    streamAlertsSkipKey(guildId),
    '1',
    'PX',
    STREAM_ALERTS_SKIP_THROTTLE_MS,
    'NX',
  );
  return free === 'OK';
}

/** `ok`, with the "not open in OBS" note when the overlay hasn't polled lately. */
async function sentResult(guildId: string): Promise<StreamAlertActionResult> {
  const open = await getRedis()
    .get(streamAlertsOverlayKey(guildId))
    .catch(() => '1');
  return open ? { ok: true } : { ok: true, note: STREAM_ALERTS_NOT_OPEN_NOTE };
}

/** The first problem zod found, as one sentence. */
function firstProblem(error: { issues: { message: string }[] }, fallback: string): string {
  return error.issues[0]?.message || fallback;
}

/** Sample values for a test of this kind of alert (the editor may send its own). */
function sampleVars(trigger: StreamAlertTestTrigger): StreamAlertVars {
  if (trigger.type === 'goal') {
    return {
      goal: 'Follower goal',
      metric: 'followers',
      count: 100,
      target: 100,
      next: 150,
      name: 'FroggoFan',
      amount: 1,
    };
  }
  if (trigger.type === 'twitch-goal') {
    return { goal: 'Road to 1,000', count: 1000, target: 1000, metric: 'followers' };
  }
  switch (trigger.event) {
    case 'sub':
    case 'resub':
      return { name: 'FroggoFan', tier: 'Tier 1', months: 6, streak: 3 };
    case 'giftsub':
      return { name: 'FroggoFan', recipient: 'LilyPad', tier: 'Tier 1' };
    case 'giftbomb':
      return { name: 'FroggoFan', amount: 10, tier: 'Tier 1' };
    case 'bits':
      return { name: 'FroggoFan', amount: 500, message: 'Ribbit ribbit!' };
    case 'raid':
      return { raider: 'FroggoFan', name: 'FroggoFan', viewers: TEST_VIEWERS };
    default:
      return { name: 'FroggoFan' };
  }
}

/**
 * Send a test of one alert to the overlay, with the design as edited (saved
 * or not). Works while the alerts are switched off: it's a test.
 */
export async function streamAlertTest(
  guildId: string,
  design: unknown,
  trigger: StreamAlertTestTrigger,
  options: { alertId?: string; vars?: StreamAlertVars } = {},
): Promise<StreamAlertActionResult> {
  await guard(guildId);
  if (
    !trigger ||
    typeof trigger !== 'object' ||
    !STREAM_ALERT_TRIGGER_TYPES.includes(trigger.type)
  ) {
    return { ok: false, error: 'Pick what this alert is for first.' };
  }
  const event =
    trigger.type === 'event' && STREAM_ALERT_EVENTS.includes(trigger.event as StreamAlertEventName)
      ? (trigger.event as StreamAlertEventName)
      : undefined;
  if (trigger.type === 'event' && !event) return { ok: false, error: 'Pick an event first.' };
  const parsed = streamAlertDesignSchema.safeParse(design ?? {});
  if (!parsed.success) {
    return { ok: false, error: firstProblem(parsed.error, 'Check the alert’s settings.') };
  }
  const alertId =
    typeof options.alertId === 'string' && STREAM_ALERT_ID.test(options.alertId)
      ? options.alertId
      : 'test';
  const vars = streamAlertVars({
    ...sampleVars({ type: trigger.type, event }),
    ...(options.vars && typeof options.vars === 'object' ? options.vars : {}),
  });
  const body: StreamAlertEventBody = {
    type: 'alert',
    id: `test-${randomUUID()}`,
    source: 'test',
    alertId,
    trigger: trigger.type,
    ...(event ? { event } : {}),
    priority: streamAlertPriority(trigger.type, event),
    vars,
    design: parsed.data,
  };
  try {
    if (!(await takeThrottle(guildId))) return { ok: false, error: BUSY };
    await pushStreamAlertEvent(getRedis(), guildId, body);
  } catch {
    return { ok: false, error: SEND_FAILED };
  }
  return sentResult(guildId);
}

/** Send a test party (the party as edited, saved or not) with a sample raider. */
export async function raidPartyTest(
  guildId: string,
  party: unknown,
): Promise<StreamAlertActionResult> {
  await guard(guildId);
  const parsed = raidPartySchema.safeParse(party ?? {});
  if (!parsed.success) {
    return { ok: false, error: firstProblem(parsed.error, 'Check the party’s settings.') };
  }
  const id = `test-${randomUUID()}`;
  const body: StreamAlertEventBody = {
    type: 'party',
    id,
    source: 'test',
    raider: { ...TEST_RAIDER },
    viewers: TEST_VIEWERS,
    party: parsed.data,
  };
  const redis = getRedis();
  try {
    if (!(await takeThrottle(guildId))) return { ok: false, error: BUSY };
    await pushStreamAlertEvent(redis, guildId, body);
    await redis.set(raidPartyRunningKey(guildId), id, 'EX', raidPartyRunningSeconds(parsed.data));
  } catch {
    return { ok: false, error: SEND_FAILED };
  }
  return sentResult(guildId);
}

/** The raider as Twitch knows them (name and picture), or just the typed name. */
async function lookUpRaider(
  typed: string,
): Promise<{ name: string; login: string; avatar: string | null }> {
  const name = (streamAlertVar('raider', typed) as string | null) ?? '';
  if (!name || !LOGIN.test(name)) return { name, login: '', avatar: null };
  const answer = await twitchAppGet<{
    data?: { login?: unknown; display_name?: unknown; profile_image_url?: unknown }[];
  }>('/users', { login: name.toLowerCase() }).catch(() => null);
  const user = answer?.data?.[0];
  if (!user) return { name, login: name.toLowerCase(), avatar: null };
  const display = streamAlertVar('raider', user.display_name);
  return {
    name: typeof display === 'string' ? display : name,
    login: typeof user.login === 'string' && LOGIN.test(user.login) ? user.login.toLowerCase() : '',
    avatar: streamAlertAvatar(user.profile_image_url),
  };
}

/**
 * Start the saved raid party now, without a raid: for a raid the bot missed,
 * or a party on demand. Ignores the cooldown and the minimum viewers. The
 * raider's name and viewer count are optional.
 */
export async function raidPartyStart(
  guildId: string,
  input: { raider?: string; viewers?: number } = {},
): Promise<StreamAlertActionResult> {
  const { userId } = await guard(guildId);
  const viewersIn = input?.viewers;
  if (
    viewersIn !== undefined &&
    (typeof viewersIn !== 'number' ||
      !Number.isInteger(viewersIn) ||
      viewersIn < 0 ||
      viewersIn > 10_000_000)
  ) {
    return { ok: false, error: 'Viewers: use a whole number from 0.' };
  }
  const loaded = await loadSection(guildId);
  if (!loaded) return { ok: false, error: LOAD_FAILED };
  const party = loaded.section.raidParty;
  const redis = getRedis();
  try {
    if (!(await takeThrottle(guildId))) return { ok: false, error: BUSY };
  } catch {
    return { ok: false, error: SEND_FAILED };
  }
  const raider = await lookUpRaider(typeof input?.raider === 'string' ? input.raider : '');
  const viewers = viewersIn ?? 0;
  const id = `manual-${randomUUID()}`;
  const body: StreamAlertEventBody = {
    type: 'party',
    id,
    source: 'manual',
    raider: { name: raider.name || 'Someone', login: raider.login, avatar: raider.avatar },
    viewers,
  };
  try {
    await pushStreamAlertEvent(redis, guildId, body);
    await redis.set(raidPartyRunningKey(guildId), id, 'EX', raidPartyRunningSeconds(party));
  } catch {
    return { ok: false, error: SEND_FAILED };
  }
  await writeAuditLog({
    guildId,
    userId,
    action: 'twitch.raid_party.start',
    module: 'TWITCH_CHAT',
    after: { raider: body.raider.name, viewers },
  }).catch(() => undefined);
  return sentResult(guildId);
}

/** Stop the party on screen: it goes to its outro (music fades, lights fade). */
export async function raidPartyStop(guildId: string): Promise<StreamAlertActionResult> {
  const { userId } = await guard(guildId);
  const redis = getRedis();
  try {
    if (!(await takeThrottle(guildId))) return { ok: false, error: BUSY };
    await pushStreamAlertEvent(redis, guildId, {
      type: 'control',
      id: `stop-${randomUUID()}`,
      action: 'stop-party',
    });
    await redis.del(raidPartyRunningKey(guildId));
  } catch {
    return { ok: false, error: SEND_FAILED };
  }
  await writeAuditLog({
    guildId,
    userId,
    action: 'twitch.raid_party.stop',
    module: 'TWITCH_CHAT',
  }).catch(() => undefined);
  return sentResult(guildId);
}

/** Skip the alert on screen, or clear the alerts waiting. */
export async function streamAlertsControl(
  guildId: string,
  action: 'skip' | 'clear',
): Promise<StreamAlertActionResult> {
  await guard(guildId);
  if (action !== 'skip' && action !== 'clear') return { ok: false, error: 'Unknown action.' };
  try {
    // The second tap of a double tap would skip the next alert too.
    if (action === 'skip' && !(await takeSkip(guildId))) return sentResult(guildId);
    await pushStreamAlertEvent(getRedis(), guildId, {
      type: 'control',
      id: `${action}-${randomUUID()}`,
      action,
    });
  } catch {
    return { ok: false, error: SEND_FAILED };
  }
  return sentResult(guildId);
}

/** Keys per DEL, so a long-running goal's marks never make one huge command. */
const DEL_CHUNK = 500;

/**
 * Start a "Since" goal's progress again: zero its count (unless another goal
 * counts the same thing from the same moment) and forget which milestones it
 * already played, so they play again as the count climbs back. Only "Since"
 * goals can be reset: a "This stream" count starts again every stream, and
 * an "All time" count is Twitch's own number, so forgetting their milestones
 * wouldn't make anything play again.
 */
export async function resetGoalProgress(
  guildId: string,
  alertId: string,
): Promise<StreamAlertActionResult> {
  const { userId } = await guard(guildId);
  if (typeof alertId !== 'string' || !STREAM_ALERT_ID.test(alertId)) {
    return { ok: false, error: 'Unknown goal.' };
  }
  const loaded = await loadSection(guildId);
  if (!loaded) return { ok: false, error: LOAD_FAILED };
  const alert = loaded.section.alerts.find((entry) => entry.id === alertId);
  if (!alert || alert.trigger.type !== 'goal') {
    return { ok: false, error: 'Save this goal first, then reset it.' };
  }
  const trigger = alert.trigger;
  if (trigger.scope !== 'since') {
    return { ok: false, error: 'Only “Since” goals can be reset.' };
  }
  const redis = getRedis();
  try {
    if (!(await takeThrottle(guildId))) {
      return { ok: false, error: 'Wait a moment, then try again.' };
    }
    const setKey = streamAlertFiredSetKey(guildId, alertId);
    const keys = [...(await redis.smembers(setKey)), setKey];
    const window = streamGoalWindow(trigger, null);
    const counter = window ? streamGoalCounterKey(guildId, trigger, window) : null;
    const shared = loaded.section.alerts.some((other) => {
      if (other.id === alertId || other.trigger.type !== 'goal') return false;
      const otherWindow = streamGoalWindow(other.trigger, null);
      return (
        otherWindow !== null &&
        streamGoalCounterKey(guildId, other.trigger, otherWindow) === counter
      );
    });
    if (counter && !shared) keys.push(counter);
    for (let i = 0; i < keys.length; i += DEL_CHUNK) {
      await redis.del(...keys.slice(i, i + DEL_CHUNK));
    }
  } catch {
    return { ok: false, error: 'Couldn’t reset it. Try again in a moment.' };
  }
  await writeAuditLog({
    guildId,
    userId,
    action: 'twitch.stream_alerts.reset_goal',
    module: 'TWITCH_CHAT',
    before: { alertId, name: alert.name },
  }).catch(() => undefined);
  return { ok: true };
}

/** The id of the stream on now, as the stream history has it; undefined when offline. */
async function liveStreamId(guildId: string): Promise<string | null | undefined> {
  const row = await prisma.twitchStream
    .findFirst({
      where: { guildId, endedAt: null },
      orderBy: { startedAt: 'desc' },
      select: { streamId: true },
    })
    .catch(() => null);
  return row ? row.streamId : undefined;
}

function count(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? Math.trunc(n) : null;
}

/**
 * The overlay's live status for the page: open in OBS or not, whether a
 * party is running, and each goal's count. Read-only, and never fails: a
 * Redis hiccup shows as "not open" with no counts.
 */
export async function streamAlertsStatus(guildId: string): Promise<StreamAlertsStatusResult> {
  await guard(guildId);
  const [loaded, streamId] = await Promise.all([loadSection(guildId), liveStreamId(guildId)]);
  const goals = (loaded?.section.alerts ?? []).flatMap((alert) =>
    alert.trigger.type === 'goal'
      ? [
          {
            alertId: alert.id,
            trigger: alert.trigger,
            window: streamGoalWindow(alert.trigger, streamId ?? null),
          },
        ]
      : [],
  );
  const goalKeys = goals.map((goal) =>
    goal.window === null ? null : streamGoalCounterKey(guildId, goal.trigger, goal.window),
  );
  const keys = [
    streamAlertsOverlayKey(guildId),
    raidPartyRunningKey(guildId),
    ...goalKeys.filter((key): key is string => key !== null),
  ];
  const values = await getRedis()
    .mget(...keys)
    .catch(() => null);
  const byKey = new Map<string, string | null>();
  if (values) keys.forEach((key, index) => byKey.set(key, values[index] ?? null));
  return {
    overlayOpen: Boolean(byKey.get(keys[0] as string)),
    partyRunning: Boolean(byKey.get(keys[1] as string)),
    live: streamId !== undefined,
    goals: goals.map((goal, index) => {
      const key = goalKeys[index];
      return {
        alertId: goal.alertId,
        window: goal.window,
        count: key ? count(byKey.get(key)) : null,
      };
    }),
  };
}
