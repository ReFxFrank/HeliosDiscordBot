/**
 * The frog box's overlay events. The bot saves a box in Postgres first, then
 * pushes what was in it here; the OBS overlay (/overlay/frogs/<key>) polls,
 * plays one thing at a time, and reports how far it got so chat can wait with
 * the frog's name until it has been seen.
 *
 * Redis only holds what's on its way to the screen. Losing it loses an
 * animation, never a frog. This file is the contract between bot, dashboard
 * and overlay: keys, shapes, and the checks on the way in and out.
 */
import { FROG_RARITIES, type FrogRarity } from './frogs';
import { REWARD_ALERT_NAME_MAX, rewardAlertText } from './twitchRewardAlerts';
import type { BonkRedis } from './twitchBonk';

// ── What is shown ───────────────────────────────────────────────────────────

/** Where on the screen boxes play, and how large (percent of the full canvas). */
export const FROG_POSITIONS = ['left', 'center', 'right'] as const;
export type FrogPosition = (typeof FROG_POSITIONS)[number];
export const FROG_SIZE_MIN = 50;
export const FROG_SIZE_MAX = 100;
export const FROG_SIZE_DEFAULT = 70;
export const FROG_VOLUME_DEFAULT = 60;

export interface FrogOverlaySettings {
  /** 0 to 100. */
  volume: number;
  position: FrogPosition;
  /** FROG_SIZE_MIN to FROG_SIZE_MAX. */
  size: number;
}

/** Overlay settings kept in range whatever they were. */
export function frogOverlaySettings(value: unknown): FrogOverlaySettings {
  const raw = value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
  const number = (input: unknown, min: number, max: number, fallback: number) =>
    typeof input === 'number' && Number.isFinite(input)
      ? Math.min(max, Math.max(min, Math.round(input)))
      : fallback;
  return {
    volume: number(raw.volume, 0, 100, FROG_VOLUME_DEFAULT),
    position: FROG_POSITIONS.includes(raw.position as FrogPosition)
      ? (raw.position as FrogPosition)
      : 'right',
    size: number(raw.size, FROG_SIZE_MIN, FROG_SIZE_MAX, FROG_SIZE_DEFAULT),
  };
}

export interface FrogOnScreen {
  id: number;
  name: string;
  rarity: FrogRarity;
}

export interface FrogBoxEvent {
  type: 'box';
  /** The history row's id (a test gets a made-up one); the overlay skips repeats. */
  id: string;
  /** 'test': the dashboard's button. Never in a collection, never in chat. */
  source: 'chat' | 'test';
  viewer: string;
  frog: FrogOnScreen;
  isNew: boolean;
  /** What they hold after this box. */
  copies: number;
  shinies: number;
  /** It was the fifth copy: five became a Shiny. */
  merged: boolean;
  owned: number;
  total: number;
  /** Tests only: the settings being edited, used for this one box. */
  settings?: FrogOverlaySettings;
}
export interface FrogCollectionEvent {
  type: 'collection';
  id: string;
  viewer: string;
  /** Every frog on the card, in id order: owned or not. */
  frogs: { id: number; rarity: FrogRarity; copies: number; shinies: number }[];
}
export interface FrogShowEvent {
  type: 'show';
  id: string;
  viewer: string;
  frog: FrogOnScreen;
  copies: number;
  shinies: number;
}
export type FrogEventBody = FrogBoxEvent | FrogCollectionEvent | FrogShowEvent;
export type FrogEvent = FrogEventBody & {
  /** Increasing per channel. */
  seq: number;
  /** When it was pushed (ms). */
  at: number;
};

// ── Reading them back ───────────────────────────────────────────────────────

/** Most frogs one collection card carries (the catalogue has 24). */
export const FROG_CARD_MAX = 60;
const FROG_NAME_MAX = 30;

const isRarity = (value: unknown): value is FrogRarity =>
  FROG_RARITIES.includes(value as FrogRarity);
const count = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : 0;
const isId = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value > 0;

function readFrog(value: unknown): FrogOnScreen | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  if (!isId(raw.id) || !isRarity(raw.rarity)) return null;
  return {
    id: raw.id,
    name: rewardAlertText(raw.name, FROG_NAME_MAX) || `Frog ${raw.id}`,
    rarity: raw.rarity,
  };
}

/** An event read back from Redis, checked again so the overlay can draw it as is. */
export function readFrogEvent(value: unknown): FrogEvent | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.seq !== 'number' || typeof raw.at !== 'number') return null;
  if (typeof raw.id !== 'string' || !raw.id || raw.id.length > 80) return null;
  const base = {
    id: raw.id,
    viewer: rewardAlertText(raw.viewer, REWARD_ALERT_NAME_MAX) || 'Someone',
    seq: raw.seq,
    at: raw.at,
  };
  if (raw.type === 'collection') {
    if (!Array.isArray(raw.frogs)) return null;
    const frogs = raw.frogs.slice(0, FROG_CARD_MAX).flatMap((entry: unknown) => {
      const frog = (entry ?? {}) as Record<string, unknown>;
      return isId(frog.id) && isRarity(frog.rarity)
        ? [
            {
              id: frog.id,
              rarity: frog.rarity,
              copies: count(frog.copies),
              shinies: count(frog.shinies),
            },
          ]
        : [];
    });
    return frogs.length > 0 ? { ...base, type: 'collection', frogs } : null;
  }
  const frog = readFrog(raw.frog);
  if (!frog) return null;
  const held = { copies: count(raw.copies), shinies: count(raw.shinies) };
  if (raw.type === 'show') return { ...base, type: 'show', frog, ...held };
  if (raw.type !== 'box') return null;
  const source = raw.source === 'test' ? 'test' : 'chat';
  return {
    ...base,
    type: 'box',
    source,
    frog,
    ...held,
    isNew: raw.isNew === true,
    merged: raw.merged === true,
    owned: count(raw.owned),
    total: count(raw.total),
    ...(source === 'test' && raw.settings ? { settings: frogOverlaySettings(raw.settings) } : {}),
  };
}

/** The events after `after` that are still fresh, oldest first. */
export function frogEventsAfter(
  raw: readonly string[],
  after: number,
  now = Date.now(),
): FrogEvent[] {
  const events: FrogEvent[] = [];
  for (const line of raw) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      continue;
    }
    const event = readFrogEvent(parsed);
    if (!event || event.seq <= after || now - event.at > FROG_EVENT_MAX_AGE_MS) continue;
    events.push(event);
  }
  return events.sort((a, b) => a.seq - b.seq);
}

// ── Redis ───────────────────────────────────────────────────────────────────

/** Events nobody picked up for this long are skipped (the overlay was closed). */
export const FROG_EVENT_MAX_AGE_MS = 60_000;
export const FROG_EVENTS_KEPT = 50;
/** How long the overlay counts as open after its last poll. */
export const FROG_OVERLAY_TTL_SECONDS = 20;
/** How long the copy that reports progress keeps its turn without polling. */
export const FROG_PLAYER_TTL_SECONDS = 10;
/** Most a Redis call may take: while Redis is down, calls hang instead of failing. */
export const FROG_REDIS_TIMEOUT_MS = 1_500;

export const frogEventsKey = (guildId: string) => `twitchfrogs:events:${guildId}`;
export const frogSeqKey = (guildId: string) => `twitchfrogs:seq:${guildId}`;
export const frogOverlayKey = (guildId: string) => `twitchfrogs:overlay:${guildId}`;
export const frogPlayerKey = (guildId: string) => `twitchfrogs:player:${guildId}`;
export const frogPlayedKey = (guildId: string) => `twitchfrogs:played:${guildId}`;
export const frogClearedKey = (guildId: string) => `twitchfrogs:cleared:${guildId}`;
/** Every open copy and when it last polled, so the dashboard can warn about two. */
export const frogCopiesKey = (guildId: string) => `twitchfrogs:copies:${guildId}`;

const NUMBERS_TTL_SECONDS = 600;

/**
 * Number and append an event in one step. A counter that expired (or a wiped
 * Redis) starts again from the time in ms, which is above every number used
 * before it, so numbers never go backwards for an overlay left open.
 * KEYS: events, seq. ARGV: event JSON object (no seq), kept, ttl, now.
 */
const FROG_PUSH_LUA = `
if redis.call('EXISTS', KEYS[2]) == 0 then redis.call('SET', KEYS[2], ARGV[4]) end
redis.call('INCR', KEYS[2])
local seq = redis.call('GET', KEYS[2])
redis.call('RPUSH', KEYS[1], '{"seq":' .. seq .. ',' .. string.sub(ARGV[1], 2))
redis.call('LTRIM', KEYS[1], -tonumber(ARGV[2]), -1)
redis.call('EXPIRE', KEYS[1], tonumber(ARGV[3]))
redis.call('EXPIRE', KEYS[2], 7 * 86400)
return seq
`;

/**
 * One poll: mark the overlay open, let one copy report, and return what's new.
 * Only one open copy reports (one in OBS takes over from a browser tab), or a
 * forgotten tab would play a box first and chat would give it away.
 * KEYS: events, seq, overlay, player, played, cleared, copies.
 * ARGV: played, instance, obs (1/0), now, overlay ttl, player ttl, numbers ttl.
 * Returns: [seq or "", cleared or "", open copies, ...events].
 */
const FROG_POLL_LUA = `
local mine = ARGV[3] .. ':' .. ARGV[2]
local holder = redis.call('GET', KEYS[4])
if (not holder) or holder == mine or (ARGV[3] == '1' and string.sub(holder, 1, 1) == '0') then
  redis.call('SET', KEYS[4], mine, 'EX', tonumber(ARGV[6]))
  local seq = tonumber(redis.call('GET', KEYS[2]) or '')
  local played = tonumber(ARGV[1])
  local known = tonumber(redis.call('GET', KEYS[5]) or '0')
  if seq and played and played <= seq and played > known then
    redis.call('SET', KEYS[5], ARGV[1], 'EX', tonumber(ARGV[7]))
  elseif known > 0 then
    redis.call('EXPIRE', KEYS[5], tonumber(ARGV[7]))
  end
end
redis.call('SET', KEYS[3], '1', 'EX', tonumber(ARGV[5]))
redis.call('ZADD', KEYS[7], ARGV[4], ARGV[2])
redis.call('ZREMRANGEBYSCORE', KEYS[7], '-inf', tonumber(ARGV[4]) - 10000)
redis.call('EXPIRE', KEYS[7], 20)
local out = { redis.call('GET', KEYS[2]) or '', redis.call('GET', KEYS[6]) or '', redis.call('ZCARD', KEYS[7]) }
for _, event in ipairs(redis.call('LRANGE', KEYS[1], 0, -1)) do out[#out + 1] = event end
return out
`;

/**
 * Clear the screen and the line: save "cleared up to N". A number, not an
 * event, so an overlay that lost its connection still obeys it later. The
 * cleared boxes count as played, which releases their names in chat.
 * KEYS: seq, cleared, played. ARGV: ttl. Returns N or "".
 */
const FROG_CLEAR_LUA = `
local seq = redis.call('GET', KEYS[1])
if not seq then return '' end
redis.call('SET', KEYS[2], seq, 'EX', tonumber(ARGV[1]))
redis.call('SET', KEYS[3], seq, 'EX', tonumber(ARGV[1]))
return seq
`;

/** The part of a Redis client this needs (ioredis fits). */
export interface FrogRedis extends BonkRedis {
  mget(...keys: string[]): Promise<(string | null)[]>;
}

/** Give up on a Redis call that hangs. The call itself may still land later; that's harmless here. */
export async function frogRedisCall<T>(call: Promise<T>, ms = FROG_REDIS_TIMEOUT_MS): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      call,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Redis did not answer in time')), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

const seqOf = (value: unknown): number | null => {
  const seq = typeof value === 'string' && value !== '' ? Number(value) : Number.NaN;
  return Number.isSafeInteger(seq) && seq > 0 ? seq : null;
};

/** Push an event for the overlay. Returns its number. Throws when Redis fails or hangs. */
export async function pushFrogEvent(
  redis: BonkRedis,
  guildId: string,
  event: FrogEventBody,
  now = Date.now(),
): Promise<number> {
  const seq = seqOf(
    await frogRedisCall(
      redis.eval(
        FROG_PUSH_LUA,
        2,
        frogEventsKey(guildId),
        frogSeqKey(guildId),
        JSON.stringify({ at: now, ...event }),
        FROG_EVENTS_KEPT,
        NUMBERS_TTL_SECONDS,
        now,
      ),
    ),
  );
  if (seq === null) throw new Error('Redis returned no event number');
  return seq;
}

export interface FrogPoll {
  /** Everything up to this number was revealed, skipped or cleared in this copy. */
  played: number;
  /** A random id per opened page. */
  instance: string;
  /** Running inside OBS (window.obsstudio). */
  obs: boolean;
}
export interface FrogPollResult {
  /** The latest number, or null while there is none (keep your place). */
  seq: number | null;
  /** Remove everything up to this number, on screen or waiting. */
  cleared: number | null;
  /** Raw events; read them with frogEventsAfter. */
  events: string[];
}

/** One poll from an open overlay. Throws when Redis fails or hangs. */
export async function pollFrogEvents(
  redis: BonkRedis,
  guildId: string,
  poll: FrogPoll,
  now = Date.now(),
): Promise<FrogPollResult> {
  const reply = await frogRedisCall(
    redis.eval(
      FROG_POLL_LUA,
      7,
      frogEventsKey(guildId),
      frogSeqKey(guildId),
      frogOverlayKey(guildId),
      frogPlayerKey(guildId),
      frogPlayedKey(guildId),
      frogClearedKey(guildId),
      frogCopiesKey(guildId),
      Math.max(0, Math.trunc(poll.played) || 0),
      poll.instance,
      poll.obs ? 1 : 0,
      now,
      FROG_OVERLAY_TTL_SECONDS,
      FROG_PLAYER_TTL_SECONDS,
      NUMBERS_TTL_SECONDS,
    ),
  );
  const [seq, cleared, , ...events] = Array.isArray(reply) ? (reply as unknown[]) : [];
  return {
    seq: seqOf(seq),
    cleared: seqOf(cleared),
    events: events.filter((line): line is string => typeof line === 'string'),
  };
}

/** Clear the screen and the line. Returns the number cleared up to, or null when there was nothing. */
export async function clearFrogEvents(redis: BonkRedis, guildId: string): Promise<number | null> {
  return seqOf(
    await frogRedisCall(
      redis.eval(
        FROG_CLEAR_LUA,
        3,
        frogSeqKey(guildId),
        frogClearedKey(guildId),
        frogPlayedKey(guildId),
        NUMBERS_TTL_SECONDS,
      ),
    ),
  );
}

/** Whether an overlay is open, and how far it has played. Throws when Redis fails or hangs. */
export async function readFrogProgress(
  redis: Pick<FrogRedis, 'mget'>,
  guildId: string,
): Promise<{ open: boolean; played: number }> {
  const [open, played] = await frogRedisCall(
    redis.mget(frogOverlayKey(guildId), frogPlayedKey(guildId)),
  );
  return { open: open != null, played: seqOf(played) ?? 0 };
}
