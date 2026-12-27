import {
  frogOverlaySettings,
  readFrogEvent,
  type FrogEvent,
  type FrogOverlaySettings,
  type FrogPoll,
} from '@refx/shared';
import { FROG_QUICK_ABOVE, frogBoxTiming, frogCardMs } from './frog-box';

/**
 * The frog box overlay's rules: what it asks the server, what plays next, and
 * how far it has got ("played"), which is what lets chat name a frog. Pure:
 * every function takes the time, so there's no timer, React or browser in
 * here. The player (components/twitch/frogs/overlay.tsx) only draws what this
 * says and calls back at `frogLineWakeAt`.
 */

/** How often the overlay asks for new events. */
export const FROG_POLL_MS = 1_000;
/** A poll that takes longer is dropped: one slow answer must not look like a closed overlay. */
export const FROG_POLL_TIMEOUT_MS = 3_000;
/** Biggest request body the overlay API reads. */
export const FROG_POLL_MAX_BODY_BYTES = 1_024;
/** Ids remembered, so an event that comes twice plays once. */
export const FROG_SEEN_MAX = 200;
/** Past this many boxes waiting, the oldest are skipped and chat names them. */
export const FROG_BOXES_WAITING_MAX = 40;
/** Past this many cards waiting, new ones are dropped: chat has answered them already. */
export const FROG_CARDS_WAITING_MAX = 3;
/** The pause between two scenes. */
export const FROG_GAP_MS = 150;

// ── The API ─────────────────────────────────────────────────────────────────

export interface FrogOverlayPoll extends FrogPoll {
  /** The highest event number this copy has had; null when it just opened. */
  after: number | null;
}

/** What the overlay gets on every poll. */
export interface FrogOverlayReply {
  /** The latest number, or null while there is none (keep your place). */
  seq: number | null;
  /** Remove everything up to this number, on screen or waiting. */
  cleared: number | null;
  events: FrogEvent[];
  settings: FrogOverlaySettings;
}

const isPlace = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/** The overlay's poll, checked, or null when it isn't one. */
export function parseFrogPoll(body: unknown): FrogOverlayPoll | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  const { played, instance, obs, after } = body as Record<string, unknown>;
  if (!isPlace(played) || (after !== null && !isPlace(after))) return null;
  if (typeof instance !== 'string' || !/^[\w-]{1,40}$/.test(instance)) return null;
  if (typeof obs !== 'boolean') return null;
  return { played, instance, obs, after };
}

// ── The line ────────────────────────────────────────────────────────────────

export interface FrogPlaying {
  event: FrogEvent;
  /** The short version, because more are waiting. */
  quick: boolean;
  /** As they were when it started; a test box brings its own. */
  settings: FrogOverlaySettings;
  /** From here it has been seen. */
  revealAt: number;
  /** When it makes room for the next one, whatever its drawing did. */
  until: number;
}

export interface FrogLine {
  /** The highest event number received; null until the first answer. */
  after: number | null;
  playing: FrogPlaying | null;
  /** Oldest first. */
  waiting: readonly FrogEvent[];
  /** The last FROG_SEEN_MAX ids, oldest first. */
  seen: readonly string[];
  settings: FrogOverlaySettings;
}

export const EMPTY_FROG_LINE: FrogLine = {
  after: null,
  playing: null,
  waiting: [],
  seen: [],
  settings: frogOverlaySettings(null),
};

function play(event: FrogEvent, quick: boolean, saved: FrogOverlaySettings, now: number) {
  if (event.type !== 'box') {
    // A card gives nothing away: it counts as seen as soon as it's up.
    const until = now + frogCardMs(event.type, quick) + FROG_GAP_MS;
    return { event, quick, settings: saved, revealAt: now, until };
  }
  const t = frogBoxTiming({ quick, merged: event.merged, rarity: event.frog.rarity });
  return {
    event,
    quick,
    settings: event.settings ?? saved,
    revealAt: now + t.revealAt,
    until: now + t.endAt + FROG_GAP_MS,
  };
}

/** Start the next one if nothing is on screen, or its time is up. */
export function advanceFrogLine(line: FrogLine, now: number): FrogLine {
  if (line.playing && now < line.playing.until) return line;
  const [next, ...waiting] = line.waiting;
  if (!next) return line.playing ? { ...line, playing: null } : line;
  const quick = waiting.length > FROG_QUICK_ABOVE;
  return { ...line, waiting, playing: play(next, quick, line.settings, now) };
}

/** When advanceFrogLine has something to do, or null while the screen is empty. */
export const frogLineWakeAt = (line: FrogLine): number | null => line.playing?.until ?? null;

/** Leave out the one on screen (its drawing crashed) and go on with the next. */
export function skipFrogPlaying(line: FrogLine, id: string, now: number): FrogLine {
  return line.playing?.event.id === id ? advanceFrogLine({ ...line, playing: null }, now) : line;
}

/** The oldest boxes and the newest cards go when too many wait. */
function limitWaiting(waiting: readonly FrogEvent[]): readonly FrogEvent[] {
  let tooMany = waiting.filter((event) => event.type === 'box').length - FROG_BOXES_WAITING_MAX;
  let cards = 0;
  return waiting.filter((event) =>
    event.type === 'box' ? tooMany-- <= 0 : ++cards <= FROG_CARDS_WAITING_MAX,
  );
}

/**
 * Take in one answer from the server. Anything that isn't one changes nothing.
 *
 * The first answer after the page opens only gives the place to start from.
 * Nothing before it plays, and all of it counts as played. After a refresh in
 * the middle of a rush the page can't tell which of the last minute's boxes
 * were already seen, and a box can't be played twice without spoiling the
 * surprise of chat's message. Those boxes will never be shown here, so chat
 * has to hear at once that it need not wait for them.
 */
export function receiveFrogReply(line: FrogLine, reply: unknown, now: number): FrogLine {
  if (!reply || typeof reply !== 'object' || Array.isArray(reply)) return line;
  const raw = reply as Record<string, unknown>;
  const settings = frogOverlaySettings(raw.settings);
  // Checked again: a page left open across an update may meet newer answers.
  const events = (Array.isArray(raw.events) ? raw.events : []).flatMap(
    (event: unknown) => readFrogEvent(event) ?? [],
  );
  // No number means the counter expired: keep the place. Going back to 0 would
  // be wrong, but a smaller number is followed. Redis lost its last moments
  // and hands those numbers out again, to boxes nobody has seen.
  const latest = isPlace(raw.seq) ? raw.seq : (line.after ?? 0);
  const after = Math.max(latest, ...events.map((event) => event.seq));
  if (line.after === null) return { ...line, settings, after };

  const cleared = isPlace(raw.cleared) ? raw.cleared : 0;
  const seen = new Set(line.seen);
  const fresh = events.filter((event) => {
    if (seen.has(event.id)) return false;
    seen.add(event.id);
    return true;
  });
  const next = advanceFrogLine(
    {
      after,
      settings,
      seen: [...seen].slice(-FROG_SEEN_MAX),
      playing: line.playing && line.playing.event.seq <= cleared ? null : line.playing,
      waiting: [...line.waiting, ...fresh].filter((event) => event.seq > cleared),
    },
    now,
  );
  return { ...next, waiting: limitWaiting(next.waiting) };
}

/**
 * How far this copy has got: everything up to this number was seen, skipped,
 * dropped or cleared. So it stops right before the first one that is still
 * waiting or not yet revealed, and otherwise covers all that was received.
 */
export function frogPlayed(line: FrogLine, now: number): number {
  const unseen = line.waiting.map((event) => event.seq);
  if (line.playing && now < line.playing.revealAt) unseen.push(line.playing.event.seq);
  return Math.max(0, Math.min(line.after ?? 0, ...unseen.map((seq) => seq - 1)));
}
