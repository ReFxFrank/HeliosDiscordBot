import {
  STREAM_ALERTS_POLL_BODY_MAX,
  STREAM_ALERTS_POLL_MS,
  STREAM_ALERT_PARTY_PRIORITY,
  readStreamAlertEvents,
  streamAlertsOverlayState,
  twitchStreamAlertsSchema,
  type RaidPartyConfig,
  type StreamAlertDesign,
  type StreamAlertEvent,
  type StreamAlertEventName,
  type StreamAlertPriority,
  type StreamAlertRaider,
  type StreamAlertSource,
  type StreamAlertTriggerType,
  type StreamAlertVars,
  type StreamAlertsOverlaySettings,
  type TwitchStreamAlerts,
} from '@refx/shared';

/**
 * Stream Alerts on the web side: the overlay API's request and reply, and the
 * overlay player's queue (two lanes: alerts one at a time, and the raid
 * party). Pure (no database, Redis or browser APIs), so the route, the
 * overlay and the dashboard previews can all use it.
 */

/** How often the overlay asks for new events. */
export { STREAM_ALERTS_POLL_MS };
/** Biggest request body the overlay API reads. */
export const STREAM_ALERTS_MAX_BODY_BYTES = STREAM_ALERTS_POLL_BODY_MAX;
/** Alerts waiting their turn at most (past it, the oldest of the least important goes). */
export const STREAM_ALERTS_QUEUE_MAX = 30;
/** Event ids remembered so nothing is played twice. */
export const STREAM_ALERTS_SEEN_MAX = 200;

/** A settings version as the API hands it out (cyrb53 in base 36). */
const VERSION = /^[0-9a-z]{1,32}$/;

// ── The poll ────────────────────────────────────────────────────────────────

export interface StreamAlertsPoll {
  /** The newest event seen, or null when just opened (no history is replayed). */
  after: number | null;
  /** The settings version the overlay has, or null when it has none yet. */
  version: string | null;
}

export interface StreamAlertsPollResponse {
  /** The newest sequence number; send it back as `after`. */
  seq: number;
  /** Fresh events after `after`, oldest first, already filtered for what's switched on. */
  alerts: StreamAlertEvent[];
  /** The current settings version; send it back as `version`. */
  version: string;
  /** Only when `version` differs from the one the overlay sent. */
  settings?: StreamAlertsOverlaySettings;
}

/**
 * The overlay's poll: {after: number | null, version: string | null}. Null
 * when the body isn't an object or `after` isn't a whole number from 0 up. A
 * version that doesn't look like one is read as "none" (settings are sent).
 */
export function parseStreamAlertsPoll(body: unknown): StreamAlertsPoll | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const raw = body as { after?: unknown; version?: unknown };
  let after: number | null = null;
  if (raw.after !== null && raw.after !== undefined) {
    if (typeof raw.after !== 'number' || !Number.isSafeInteger(raw.after) || raw.after < 0) {
      return null;
    }
    after = raw.after;
  }
  const version = typeof raw.version === 'string' && VERSION.test(raw.version) ? raw.version : null;
  return { after, version };
}

/** The section the settings come from when there's nothing usable saved. */
export function defaultStreamAlertsSection(): TwitchStreamAlerts {
  return twitchStreamAlertsSchema.parse({});
}

/**
 * Whether a live (bot) event may play with these settings. Tests, manual
 * parties and controls always may: they come from the dashboard. Live alerts
 * need the feature on and their alert still switched on; live parties also
 * need the Raid Party on.
 */
export function streamAlertEventAllowed(
  event: StreamAlertEvent,
  settings: Pick<StreamAlertsOverlaySettings, 'enabled' | 'alerts' | 'raidParty'>,
): boolean {
  if (event.type === 'control' || event.source !== 'live') return true;
  if (!settings.enabled) return false;
  if (event.type === 'party') return settings.raidParty.enabled;
  return settings.alerts.some((alert) => alert.id === event.alertId);
}

/**
 * The overlay API's reply, from what Redis and the database gave. `after:
 * null` gets no events, only the newest number. Settings go along only when
 * the overlay's version is out of date.
 */
export function streamAlertsReply(input: {
  poll: StreamAlertsPoll;
  rawSeq: unknown;
  lines: readonly string[];
  section: TwitchStreamAlerts;
  moduleEnabled: boolean;
  now?: number;
}): StreamAlertsPollResponse {
  const { settings, version } = streamAlertsOverlayState(input.section, input.moduleEnabled);
  const rawSeq = Number(input.rawSeq ?? 0);
  const events =
    input.poll.after === null
      ? []
      : readStreamAlertEvents(input.lines, input.poll.after, input.now);
  const seq = Math.max(
    Number.isSafeInteger(rawSeq) && rawSeq > 0 ? rawSeq : 0,
    ...events.map((event) => event.seq),
  );
  const reply: StreamAlertsPollResponse = {
    seq,
    alerts: events.filter((event) => streamAlertEventAllowed(event, settings)),
    version,
  };
  if (input.poll.version !== version) reply.settings = settings;
  return reply;
}

/** What the overlay keeps between polls. */
export interface StreamAlertsPollState {
  after: number | null;
  version: string | null;
  settings: StreamAlertsOverlaySettings | null;
}

export const INITIAL_STREAM_ALERTS_POLL: StreamAlertsPollState = {
  after: null,
  version: null,
  settings: null,
};

/**
 * The overlay's state after a reply. The reply's number always wins, even a
 * smaller one: that means the list started again (Redis was emptied), and
 * holding on to ours would skip every new event. A reply without settings
 * keeps the ones the overlay has.
 */
export function nextStreamAlertsPoll(
  state: StreamAlertsPollState,
  reply: unknown,
): StreamAlertsPollState {
  if (!reply || typeof reply !== 'object') return state;
  const raw = reply as Partial<StreamAlertsPollResponse>;
  const after =
    typeof raw.seq === 'number' && Number.isSafeInteger(raw.seq) && raw.seq >= 0
      ? raw.seq
      : state.after;
  if (raw.settings && typeof raw.settings === 'object' && typeof raw.version === 'string') {
    return { after, version: raw.version, settings: raw.settings };
  }
  // No settings yet means the version must be asked for again.
  return { after, version: state.settings ? state.version : null, settings: state.settings };
}

/** The events of a reply, or none when it isn't one. */
export function streamAlertsReplyEvents(reply: unknown): StreamAlertEvent[] {
  if (!reply || typeof reply !== 'object') return [];
  const alerts = (reply as { alerts?: unknown }).alerts;
  return Array.isArray(alerts) ? (alerts as StreamAlertEvent[]) : [];
}

// ── The player's lanes ──────────────────────────────────────────────────────

/** An alert ready to play: its design and text are settled when it arrives. */
export interface PlayableStreamAlert {
  kind: 'alert';
  id: string;
  seq: number;
  source: StreamAlertSource;
  priority: StreamAlertPriority;
  alertId: string;
  trigger: StreamAlertTriggerType;
  event?: StreamAlertEventName;
  design: StreamAlertDesign;
  vars: StreamAlertVars;
  /** A test brought its own design (the editor's, saved or not). */
  inline: boolean;
}

/** A raid party ready to play. */
export interface PlayableRaidParty {
  kind: 'party';
  id: string;
  seq: number;
  source: StreamAlertSource;
  priority: typeof STREAM_ALERT_PARTY_PRIORITY;
  raider: StreamAlertRaider;
  viewers: number;
  party: RaidPartyConfig;
  /** A test brought its own party (the editor's, saved or not). */
  inline: boolean;
}

export type PlayableStreamAlertItem = PlayableStreamAlert | PlayableRaidParty;

/**
 * An event as the player plays it, or null when it can't be: a live alert
 * whose alert was deleted or switched off, a live party while the Raid Party
 * is off, or anything live while the feature is off. Controls aren't played
 * (see receiveStreamAlertEvents).
 */
export function resolveStreamAlertEvent(
  event: StreamAlertEvent,
  settings: Pick<StreamAlertsOverlaySettings, 'enabled' | 'alerts' | 'raidParty'>,
): PlayableStreamAlertItem | null {
  if (event.type === 'control') return null;
  if (!streamAlertEventAllowed(event, settings)) return null;
  if (event.type === 'party') {
    return {
      kind: 'party',
      id: event.id,
      seq: event.seq,
      source: event.source,
      priority: STREAM_ALERT_PARTY_PRIORITY,
      raider: event.raider,
      viewers: event.viewers,
      party: event.party ?? settings.raidParty,
      inline: Boolean(event.party),
    };
  }
  const design =
    event.design ?? settings.alerts.find((alert) => alert.id === event.alertId)?.design;
  if (!design) return null;
  return {
    kind: 'alert',
    id: event.id,
    seq: event.seq,
    source: event.source,
    priority: event.priority,
    alertId: event.alertId,
    trigger: event.trigger,
    ...(event.event ? { event: event.event } : {}),
    design,
    vars: event.vars,
    inline: Boolean(event.design),
  };
}

/** What's on screen and what's waiting. */
export interface StreamAlertsLanes {
  /** The alert on screen. */
  alert: PlayableStreamAlert | null;
  /** Alerts waiting, in the order they'll play. */
  queue: PlayableStreamAlert[];
  /** The party on screen (intro, main or outro). */
  party: PlayableRaidParty | null;
  /** One more party may wait for the running one. */
  partyNext: PlayableRaidParty | null;
}

export const EMPTY_STREAM_ALERTS_LANES: StreamAlertsLanes = {
  alert: null,
  queue: [],
  party: null,
  partyNext: null,
};

/** What the player has to do now, besides starting what nextStreamAlertsPlay gives it. */
export interface StreamAlertsSignals {
  /** End the alert on screen now (Skip): play its out animation, then move on. */
  skipAlert: boolean;
  /** Send the running party to its outro (Stop party). */
  stopParty: boolean;
  /**
   * Drop the running party at once, with no outro: a dashboard test or a
   * manual start replaces it, so the streamer sees her change straight away.
   */
  replaceParty: boolean;
}

const NO_SIGNALS: StreamAlertsSignals = { skipAlert: false, stopParty: false, replaceParty: false };

/** a before b in play order: more important first, then older first. */
function playsBefore(a: PlayableStreamAlert, b: PlayableStreamAlert): boolean {
  return a.priority !== b.priority ? a.priority > b.priority : a.seq < b.seq;
}

/**
 * Put an alert in the queue by priority (party 3 > goals 2 > subs, gifts,
 * bits and raids 1 > follows 0; ties by arrival). Past `max`, the oldest of
 * the least important goes, so a follow flood can't push out a goal alert.
 */
export function enqueueStreamAlert(
  queue: readonly PlayableStreamAlert[],
  alert: PlayableStreamAlert,
  max = STREAM_ALERTS_QUEUE_MAX,
): PlayableStreamAlert[] {
  if (queue.some((queued) => queued.id === alert.id)) return [...queue];
  const next = [...queue];
  const at = next.findIndex((queued) => playsBefore(alert, queued));
  if (at === -1) next.push(alert);
  else next.splice(at, 0, alert);
  while (next.length > Math.max(0, max)) {
    let drop = 0;
    for (let i = 1; i < next.length; i += 1) {
      const candidate = next[i] as PlayableStreamAlert;
      const current = next[drop] as PlayableStreamAlert;
      if (
        candidate.priority < current.priority ||
        (candidate.priority === current.priority && candidate.seq < current.seq)
      ) {
        drop = i;
      }
    }
    next.splice(drop, 1);
  }
  return next;
}

/** Remember an id as handled, keeping the newest `max`. */
export function rememberStreamAlert(
  seen: Set<string>,
  id: string,
  max = STREAM_ALERTS_SEEN_MAX,
): void {
  seen.delete(id);
  seen.add(id);
  while (seen.size > max) {
    const oldest = seen.values().next().value;
    if (oldest === undefined) break;
    seen.delete(oldest);
  }
}

/**
 * Take in polled events, oldest first. Each id is handled once (`seen` is
 * updated). Alerts join the queue; a party starts when the lane is free, or
 * waits (one at most; a newer live party doesn't push out a waiting one, but
 * a test or manual one replaces both the waiting and the running party).
 * Controls: `skip` ends the alert on screen, `clear` empties the queue, and
 * `stop-party` sends the running party to its outro and drops a waiting one.
 */
export function receiveStreamAlertEvents(
  lanes: StreamAlertsLanes,
  events: readonly StreamAlertEvent[],
  settings: Pick<StreamAlertsOverlaySettings, 'enabled' | 'alerts' | 'raidParty'>,
  seen: Set<string>,
): { lanes: StreamAlertsLanes; signals: StreamAlertsSignals } {
  let next: StreamAlertsLanes = { ...lanes, queue: [...lanes.queue] };
  const signals: StreamAlertsSignals = { ...NO_SIGNALS };
  const ordered = [...events].sort((a, b) => a.seq - b.seq);
  for (const event of ordered) {
    if (seen.has(event.id)) continue;
    rememberStreamAlert(seen, event.id);
    if (event.type === 'control') {
      if (event.action === 'skip') {
        if (next.alert) signals.skipAlert = true;
      } else if (event.action === 'clear') {
        next.queue = [];
      } else {
        if (next.party) signals.stopParty = true;
        next.partyNext = null;
      }
      continue;
    }
    const item = resolveStreamAlertEvent(event, settings);
    if (!item) continue;
    if (item.kind === 'alert') {
      next.queue = enqueueStreamAlert(next.queue, item);
      continue;
    }
    if (item.source !== 'live') {
      // The dashboard's own party: show it now.
      if (next.party) signals.replaceParty = true;
      next.partyNext = item;
      // A stop sent before this party must not end it.
      signals.stopParty = false;
    } else if (!next.partyNext || next.partyNext.source === 'test') {
      next.partyNext = item;
    }
  }
  if (signals.replaceParty) next = { ...next, party: null };
  return { lanes: next, signals };
}

/**
 * Bring what's waiting up to date with new settings: live alerts get their
 * alert's new design, or leave the queue when it was deleted or switched off;
 * a waiting live party gets the new party, or goes when the Raid Party was
 * switched off. Tests and manual starts keep what they came with (a manual
 * party without its own takes the new saved one).
 */
export function refreshStreamAlertsLanes(
  lanes: StreamAlertsLanes,
  settings: Pick<StreamAlertsOverlaySettings, 'enabled' | 'alerts' | 'raidParty'>,
): StreamAlertsLanes {
  const queue: PlayableStreamAlert[] = [];
  for (const alert of lanes.queue) {
    if (alert.inline) {
      queue.push(alert);
      continue;
    }
    if (alert.source === 'live' && !settings.enabled) continue;
    const saved = settings.alerts.find((entry) => entry.id === alert.alertId);
    if (saved) queue.push({ ...alert, design: saved.design });
    else if (alert.source !== 'live') queue.push(alert);
  }
  let partyNext = lanes.partyNext;
  if (partyNext && !partyNext.inline) {
    if (partyNext.source === 'live' && (!settings.enabled || !settings.raidParty.enabled)) {
      partyNext = null;
    } else {
      partyNext = { ...partyNext, party: settings.raidParty };
    }
  }
  return { ...lanes, queue, partyNext };
}

/**
 * What starts now, and the lanes with it on screen. A waiting party starts
 * as soon as the party lane is free. The next alert starts when the alert
 * lane is free, unless a party is running whose alerts wait ("wait": they
 * play after it, still in order). The pause between alerts (gapMs) is the
 * player's to keep before asking.
 */
export function nextStreamAlertsPlay(lanes: StreamAlertsLanes): {
  lanes: StreamAlertsLanes;
  alert: PlayableStreamAlert | null;
  party: PlayableRaidParty | null;
} {
  let next = lanes;
  let party: PlayableRaidParty | null = null;
  let alert: PlayableStreamAlert | null = null;
  if (!next.party && next.partyNext) {
    party = next.partyNext;
    next = { ...next, party, partyNext: null };
  }
  const held = next.party !== null && next.party.party.alertsDuringParty === 'wait';
  if (!next.alert && !held && next.queue.length > 0) {
    const [first, ...rest] = next.queue;
    alert = first ?? null;
    next = { ...next, alert, queue: rest };
  }
  return { lanes: next, alert, party };
}

/** The alert on screen has finished (its out animation is done). */
export function finishStreamAlert(lanes: StreamAlertsLanes, id?: string): StreamAlertsLanes {
  if (!lanes.alert || (id !== undefined && lanes.alert.id !== id)) return lanes;
  return { ...lanes, alert: null };
}

/** The party on screen has finished (its outro is done). */
export function finishRaidParty(lanes: StreamAlertsLanes, id?: string): StreamAlertsLanes {
  if (!lanes.party || (id !== undefined && lanes.party.id !== id)) return lanes;
  return { ...lanes, party: null };
}

/**
 * Whether the party's music should drop to RAID_PARTY.duckLevel now: an
 * alert is on screen on top of a party that ducks its music.
 */
export function raidPartyDucked(lanes: StreamAlertsLanes): boolean {
  return Boolean(lanes.party && lanes.alert && lanes.party.party.duckMusic);
}
