import {
  BONK_OVERLAY_TTL_SECONDS,
  BONK_VTS_STATES,
  DECK_PRESS_ID,
  bonkBitGems,
  bonkImagePath,
  bonkSoundPath,
  parseBonkHotkeyList,
  parseDeckObsStatus,
  type TwitchBonkCalibrationStep,
  type TwitchBonkConfig,
  type TwitchBonkOverlayStatus,
  type TwitchBonkThrow,
  type TwitchBonkVtsState,
} from '@refx/shared';
import type {
  BonkCalibrationData,
  BonkOverlayItem,
  BonkOverlayReport,
  BonkOverlayRequest,
  BonkOverlaySettings,
  BonkOverlaySound,
} from './twitch-bonk-types';

/**
 * Bonk helpers for the overlay API (/api/bonk/<key>) and the dashboard's
 * actions: reading what the overlay sends, building the settings it gets,
 * the test throws and the raider emote cache. Pure (no database, Redis, Node
 * or Twitch imports): the callers pass in what they read, so all of this can
 * be unit tested and even imported by client components.
 */

// ── Reading the overlay's requests ──────────────────────────────────────────

/** VTube Studio model ids (32 hex characters in practice). */
export const BONK_MODEL_ID = /^[A-Za-z0-9_-]{1,64}$/;
/** Longest model name stored. */
export const BONK_MODEL_NAME_MAX = 100;
/** Calibration offsets further than this from the model are a broken sample. */
export const BONK_CALIBRATION_LIMIT = 10;
/** Most calibrated models kept per channel (the oldest goes first). */
export const BONK_MAX_CALIBRATIONS = 50;
/**
 * Biggest request body the overlay API reads. Room for a poll carrying the
 * model's hotkey list (the overlay keeps that under 24 KB) and what it sees
 * of OBS for the Frog Deck (under 16 KB).
 */
export const BONK_MAX_BODY_BYTES = 65_536;
/** An overlay copy's id (a random UUID per page load). */
export const BONK_INSTANCE_ID = /^[A-Za-z0-9_-]{1,64}$/;

const CALIBRATION_STEPS: readonly TwitchBonkCalibrationStep[] = [
  'idle',
  'step1',
  'step2',
  'saving',
  'done',
  'failed',
];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** A model id, or null when it isn't one. */
export function bonkModelId(value: unknown): string | null {
  return typeof value === 'string' && BONK_MODEL_ID.test(value) ? value : null;
}

/** A model name, trimmed; null when it's missing, empty or too long. */
export function bonkModelName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const name = value.trim();
  return name.length > 0 && name.length <= BONK_MODEL_NAME_MAX ? name : null;
}

function calibrationPoint(value: unknown): { x: number; y: number } | null {
  if (!isRecord(value)) return null;
  const { x, y } = value;
  if (typeof x !== 'number' || typeof y !== 'number') return null;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  if (Math.abs(x) > BONK_CALIBRATION_LIMIT || Math.abs(y) > BONK_CALIBRATION_LIMIT) return null;
  return { x, y };
}

/**
 * A model's calibration (sent by the overlay, or read back from the database),
 * or null when it isn't one: both samples must be finite numbers within
 * ±BONK_CALIBRATION_LIMIT.
 */
export function parseBonkCalibrationData(value: unknown): BonkCalibrationData | null {
  if (!isRecord(value)) return null;
  const min = calibrationPoint(value.min);
  const max = calibrationPoint(value.max);
  return min && max ? { min, max } : null;
}

/** An overlay copy's id, or null when it isn't one. */
export function bonkInstanceId(value: unknown): string | null {
  return typeof value === 'string' && BONK_INSTANCE_ID.test(value) ? value : null;
}

/**
 * The status part of a poll. The VTube Studio state must be a known one; the
 * rest is forgiving (a missing or odd model reads as "no model", an unknown
 * calibration step as idle, a bad calibration rev or instance id is left
 * out), so a slightly different overlay version still keeps its heartbeat
 * going.
 */
export function parseBonkOverlayReport(value: unknown): BonkOverlayReport | null {
  if (!isRecord(value)) return null;
  const vts = value.vts;
  if (typeof vts !== 'string' || !(BONK_VTS_STATES as readonly string[]).includes(vts)) return null;
  let model: BonkOverlayReport['model'] = null;
  if (isRecord(value.model)) {
    const id = bonkModelId(value.model.id);
    const name =
      typeof value.model.name === 'string'
        ? value.model.name.trim().slice(0, BONK_MODEL_NAME_MAX)
        : '';
    if (id) model = { id, name: name || id };
  }
  const calibration = isRecord(value.calibration) ? value.calibration : {};
  const step = calibration.step;
  const message = calibration.message;
  const rev = calibration.rev;
  const instance = bonkInstanceId(value.instance);
  const hotkeys = parseBonkHotkeyList(value.hotkeys);
  const obs = parseDeckObsStatus(value.obs);
  const queued =
    typeof value.queued === 'number' && Number.isFinite(value.queued)
      ? Math.min(Math.max(Math.floor(value.queued), 0), 1000)
      : null;
  return {
    vts: vts as TwitchBonkVtsState,
    model,
    calibrated: value.calibrated === true,
    calibration: {
      step:
        typeof step === 'string' && (CALIBRATION_STEPS as readonly string[]).includes(step)
          ? (step as TwitchBonkCalibrationStep)
          : 'idle',
      message: typeof message === 'string' && message.trim() ? message.trim().slice(0, 300) : null,
      ...(typeof rev === 'number' && Number.isSafeInteger(rev) && rev >= 0 ? { rev } : {}),
    },
    ...(instance ? { instance } : {}),
    // Only alongside a model (a goodbye or a lost connection has none to list).
    ...(hotkeys && model ? { hotkeys } : {}),
    ...(hotkeys && model && value.hotkeysTruncated === true
      ? { hotkeysTruncated: true as const }
      : {}),
    ...(queued !== null ? { queued } : {}),
    ...(obs ? { obs } : {}),
  };
}

/**
 * The overlay API's JSON body, or null when it isn't one of the known calls
 * (the route answers 400).
 */
export function parseBonkOverlayRequest(body: unknown): BonkOverlayRequest | null {
  if (!isRecord(body)) return null;
  const { action } = body;
  if (action === 'settings') return { action };
  if (action === 'poll') {
    const after = body.after;
    if (after !== null && after !== undefined) {
      if (typeof after !== 'number' || !Number.isSafeInteger(after) || after < 0) return null;
    }
    const report = parseBonkOverlayReport(body.status);
    if (!report) return null;
    // The instance id may come inside the status or next to it (the goodbye
    // beacon sends it next to it).
    const instance = report.instance ?? bonkInstanceId(body.instance);
    const status = instance ? { ...report, instance } : report;
    return { action, after: typeof after === 'number' ? after : null, status };
  }
  if (action === 'calibration') {
    const modelId = bonkModelId(body.modelId);
    const modelName = bonkModelName(body.modelName);
    const data = parseBonkCalibrationData(body.data);
    if (!modelId || !modelName || !data) return null;
    return { action, modelId, modelName, data };
  }
  if (action === 'deck-claim') {
    const { id } = body;
    if (typeof id !== 'string' || !DECK_PRESS_ID.test(id)) return null;
    return { action, id };
  }
  return null;
}

/** What goes into Redis as the overlay's heartbeat. */
export function bonkOverlayStatusFrom(
  report: BonkOverlayReport,
  now: number = Date.now(),
): TwitchBonkOverlayStatus {
  return { at: now, ...report };
}

/**
 * The overlay's heartbeat when it's recent enough to count (the Redis key
 * expires on its own, but a clock jump or a stale copy shouldn't show as
 * connected).
 */
export function freshBonkOverlayStatus(
  status: TwitchBonkOverlayStatus | null,
  now: number = Date.now(),
): TwitchBonkOverlayStatus | null {
  if (!status) return null;
  return now - status.at <= BONK_OVERLAY_TTL_SECONDS * 1000 ? status : null;
}

// ── One heartbeat, several open copies ──────────────────────────────────────

/**
 * How useful a report is, so a second copy of the overlay (a browser tab that
 * can't reach VTube Studio, say) can't replace the OBS copy's heartbeat:
 * 4 connected with a model and calibrating, 3 connected with a model,
 * 2 connected, 1 waiting for Allow or denied, 0 connecting or offline. Half a
 * point more for a copy connected to OBS, so with VTube Studio alike the copy
 * that can carry out the Frog Deck's OBS buttons holds the heartbeat.
 */
export function bonkOverlayRank(report: BonkOverlayReport): number {
  const obs = report.obs?.state === 'connected' ? 0.5 : 0;
  if (report.vts === 'connected') {
    if (!report.model) return 2 + obs;
    const step = report.calibration.step;
    return (step === 'step1' || step === 'step2' || step === 'saving' ? 4 : 3) + obs;
  }
  if (report.vts === 'authorizing' || report.vts === 'denied') return 1 + obs;
  return obs;
}

/**
 * A stored heartbeat older than this is replaced by any copy's report: the copy
 * that wrote it has closed or stalled (copies poll every second).
 */
export const BONK_HEARTBEAT_STALE_MS = 3_000;

/**
 * Write the heartbeat unless a different copy of the overlay holds a fresh one
 * that's at least as useful: there's no heartbeat, it's this copy's own (so a
 * copy always updates its own, its offline goodbye included), it's stale, or
 * this report ranks higher. Ties stay with the copy that holds the heartbeat,
 * so two connected copies don't take turns. `rank` is stored in the JSON (the
 * readers ignore it). Kept in step with bonkHeartbeatReplaces.
 * KEYS: overlay key. ARGV: status JSON, instance id ('' if none), rank, now
 * (ms), stale ms, ttl seconds. Returns 1 when written, 0 when kept.
 */
export const BONK_HEARTBEAT_LUA = `
local current = redis.call('GET', KEYS[1])
if current then
  local ok, stored = pcall(cjson.decode, current)
  if ok and type(stored) == 'table' then
    local instance = stored.instance
    if type(instance) ~= 'string' then instance = '' end
    local at = tonumber(stored.at) or 0
    local rank = tonumber(stored.rank) or 0
    if instance ~= ARGV[2] and at >= tonumber(ARGV[4]) - tonumber(ARGV[5]) and tonumber(ARGV[3]) <= rank then
      return 0
    end
  end
end
redis.call('SET', KEYS[1], ARGV[1], 'EX', tonumber(ARGV[6]))
return 1
`;

/** The heartbeat as stored: the status plus its rank (for BONK_HEARTBEAT_LUA). */
export function bonkHeartbeatJson(status: TwitchBonkOverlayStatus): string {
  return JSON.stringify({ ...status, rank: bonkOverlayRank(status) });
}

/** BONK_HEARTBEAT_LUA's arguments after the key. */
export function bonkHeartbeatArgs(
  status: TwitchBonkOverlayStatus,
  now: number = status.at,
): (string | number)[] {
  return [
    bonkHeartbeatJson(status),
    status.instance ?? '',
    bonkOverlayRank(status),
    now,
    BONK_HEARTBEAT_STALE_MS,
    BONK_OVERLAY_TTL_SECONDS,
  ];
}

/**
 * Whether BONK_HEARTBEAT_LUA writes `next` over the stored heartbeat `current`
 * (its raw JSON, null when there's none). The same rule in TypeScript, for
 * the tests.
 */
export function bonkHeartbeatReplaces(
  current: string | null,
  next: TwitchBonkOverlayStatus,
  now: number = next.at,
): boolean {
  if (current === null) return true;
  let stored: unknown;
  try {
    stored = JSON.parse(current);
  } catch {
    return true;
  }
  if (!isRecord(stored)) return true;
  const instance = typeof stored.instance === 'string' ? stored.instance : '';
  const at = typeof stored.at === 'number' ? stored.at : 0;
  const rank = typeof stored.rank === 'number' ? stored.rank : 0;
  const keep =
    instance !== (next.instance ?? '') &&
    at >= now - BONK_HEARTBEAT_STALE_MS &&
    bonkOverlayRank(next) <= rank;
  return !keep;
}

// ── Settings ────────────────────────────────────────────────────────────────

export interface BonkSettingsInput {
  /** The Twitch Chat module and Bonk are both on. */
  on: boolean;
  bonk: TwitchBonkConfig;
  /** The Twitch channel (login), whose emotes are mixed in when that's on. */
  channel: string | null;
  /** The channel's calibration rows, as stored (checked here). */
  calibrations: readonly { modelId: string; data: unknown }[];
  /**
   * bonkEmoteStamp of the channel's cached emote list (only counted while
   * emotes are on), so the version changes once a slow or failed emote lookup
   * finishes, or the channel's emotes change.
   */
  emoteStamp?: string | null;
}

/**
 * How the dashboard lists the calibrated models (the page and its live
 * refresh alike, so the list doesn't reorder): by name, then id.
 */
export const BONK_CALIBRATED_MODELS_ORDER: ({ modelName: 'asc' } | { modelId: 'asc' })[] = [
  { modelName: 'asc' },
  { modelId: 'asc' },
];

/** Settings minus the version and the emote list (which only `settings` fetches). */
type BonkSettingsCore = Omit<BonkOverlaySettings, 'version' | 'emotes'>;

/**
 * The uploaded hit sounds the overlay may play: ones with an upload address on
 * this dashboard, as same-origin paths (anything else would be blocked by the
 * overlay's Content-Security-Policy). Items and the default sound keep their
 * "custom:<id>" choices as they are even when the sound is left out here, or
 * was deleted: the overlay falls back to the default sound, then to "bonk".
 */
export function bonkOverlaySounds(sounds: TwitchBonkConfig['sounds']): BonkOverlaySound[] {
  const out: BonkOverlaySound[] = [];
  const seen = new Set<string>();
  for (const sound of sounds) {
    const url = bonkSoundPath(sound.url);
    if (!url || seen.has(sound.id)) continue;
    seen.add(sound.id);
    const volume = Number.isFinite(sound.volume)
      ? Math.min(100, Math.max(0, Math.round(sound.volume)))
      : 100;
    out.push({ id: sound.id, url, volume });
  }
  return out;
}

/** The items the overlay may throw: enabled ones with an image it's allowed to load. */
export function bonkOverlayItems(items: TwitchBonkConfig['items']): BonkOverlayItem[] {
  const out: BonkOverlayItem[] = [];
  for (const item of items) {
    if (!item.enabled) continue;
    const url = bonkImagePath(item.image);
    if (!url) continue;
    out.push({
      id: item.id,
      name: item.name,
      url,
      weight: item.weight,
      scale: item.scale,
      sound: item.sound,
    });
  }
  return out;
}

/** Calibrations by model id, leaving out rows that don't check out (sorted, so the version is stable). */
export function bonkCalibrationMap(
  rows: readonly { modelId: string; data: unknown }[],
): Record<string, BonkCalibrationData> {
  const map: Record<string, BonkCalibrationData> = {};
  const sorted = [...rows].sort((a, b) =>
    a.modelId < b.modelId ? -1 : a.modelId > b.modelId ? 1 : 0,
  );
  for (const row of sorted) {
    const id = bonkModelId(row.modelId);
    const data = parseBonkCalibrationData(row.data);
    if (id && data) map[id] = data;
  }
  return map;
}

function settingsCore(input: BonkSettingsInput): BonkSettingsCore {
  const { bonk } = input;
  return {
    on: input.on,
    vtsPort: bonk.vtsPort,
    volume: bonk.volume,
    itemSize: bonk.itemSize,
    throwMs: bonk.throwMs,
    arc: bonk.arc,
    side: bonk.side,
    barrageGapMs: bonk.barrageGapMs,
    maxOnScreen: bonk.maxOnScreen,
    flinch: bonk.flinch,
    recoverMs: bonk.recoverMs,
    closeEyes: bonk.closeEyes,
    // Stored as % of the screen; the overlay works in fractions.
    aim: { x: bonk.aim.x / 100, y: bonk.aim.y / 100 },
    items: bonkOverlayItems(bonk.items),
    sounds: bonkOverlaySounds(bonk.sounds),
    defaultSound: bonk.defaultSound,
    varyPitch: bonk.varyPitch,
    calibrations: bonkCalibrationMap(input.calibrations),
  };
}

/**
 * A short, stable hash of a string (cyrb53: 53 bits, as base-36). Not for
 * security, only to notice that something changed.
 */
export function bonkHash(text: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

/**
 * The settings version the overlay compares on every poll. Built from the same
 * settings the `settings` call returns, except that the emotes count by their
 * on/off switch, weight, channel and a stamp of the cached list (the poll only
 * peeks at the in-memory cache, never waiting on Twitch). When a cold or
 * failed lookup finishes in the background, or the channel's emotes change,
 * the stamp and so the version change and the overlay fetches the settings
 * again.
 */
export function bonkSettingsVersion(input: BonkSettingsInput): string {
  const { emotes } = input.bonk;
  const emoteKey = emotes.enabled
    ? {
        weight: emotes.weight,
        channel: input.channel?.toLowerCase() ?? null,
        stamp: input.emoteStamp ?? null,
      }
    : null;
  return bonkHash(JSON.stringify({ ...settingsCore(input), emotes: emoteKey }));
}

/**
 * A short stamp of the emote list the overlay would get from these groups
 * ('none' when nothing is cached yet).
 */
export function bonkEmoteStamp(
  groups: readonly { emotes: readonly { url: string }[] }[] | null,
): string {
  if (!groups) return 'none';
  const urls = bonkEmoteUrls(groups);
  return `${urls.length}:${bonkHash(urls.join('\n'))}`;
}

/**
 * Everything the overlay needs to throw things. `emoteUrls` is the channel's
 * emote list (only read when emotes are on).
 */
export function buildBonkSettings(
  input: BonkSettingsInput,
  emoteUrls: readonly string[] | null,
): BonkOverlaySettings {
  const { emotes } = input.bonk;
  return {
    version: bonkSettingsVersion(input),
    ...settingsCore(input),
    emotes: emotes.enabled ? { urls: [...(emoteUrls ?? [])], weight: emotes.weight } : null,
  };
}

/** Most of the channel's emotes mixed in with the items. */
export const BONK_MAX_CHANNEL_EMOTES = 100;

/** The emote picture addresses from the emotes page's groups, without repeats. */
export function bonkEmoteUrls(
  groups: readonly { emotes: readonly { url: string }[] }[],
  max: number = BONK_MAX_CHANNEL_EMOTES,
): string[] {
  const urls = new Set<string>();
  for (const group of groups) {
    for (const emote of group.emotes) {
      if (urls.size >= max) return [...urls];
      if (emote.url.startsWith('https://')) urls.add(emote.url);
    }
  }
  return [...urls];
}

// ── Raider emotes ───────────────────────────────────────────────────────────

/** Most of a raider's emotes sent with a raid. */
export const BONK_MAX_RAIDER_EMOTES = 50;
/** How long a raider's emotes are reused. */
export const BONK_RAIDER_TTL_MS = 10 * 60_000;
/** After Twitch couldn't be asked, how long until it's asked again for that raider. */
export const BONK_RAIDER_RETRY_MS = 60_000;
const MAX_RAIDERS = 200;
const EMOTE_ID = /^[A-Za-z0-9_-]{1,64}$/;
export const TWITCH_USER_ID = /^\d{1,20}$/;

/** One emote from Helix GET /chat/emotes. */
export interface HelixChannelEmote {
  id?: unknown;
  format?: unknown;
}

/** A channel's Twitch emote pictures (animated where Twitch has them), at most `max`. */
export function raiderEmoteUrls(
  data: readonly HelixChannelEmote[],
  max: number = BONK_MAX_RAIDER_EMOTES,
): string[] {
  const urls: string[] = [];
  const seen = new Set<string>();
  for (const emote of data) {
    if (urls.length >= max) break;
    if (typeof emote?.id !== 'string' || !EMOTE_ID.test(emote.id) || seen.has(emote.id)) continue;
    seen.add(emote.id);
    const animated = Array.isArray(emote.format) && emote.format.includes('animated');
    urls.push(
      `https://static-cdn.jtvnw.net/emoticons/v2/${emote.id}/${animated ? 'animated' : 'static'}/dark/2.0`,
    );
  }
  return urls;
}

/**
 * Asks Twitch for a channel's emotes: the Helix answer's `data`, or null when
 * Twitch couldn't be asked.
 */
export type RaiderEmoteFetcher = (broadcasterId: string) => Promise<HelixChannelEmote[] | null>;

export interface RaiderEmoteCache {
  /** The raider's emote pictures ([] when they have none or Twitch can't be asked). Never throws. */
  get(broadcasterId: string, now?: number): Promise<string[]>;
  clear(): void;
}

/**
 * Raiders' emotes, cached in memory for BONK_RAIDER_TTL_MS so an overlay
 * polling every second (or several open overlays) asks Twitch once per raid.
 * A failed lookup keeps what was there before and is retried after a minute;
 * concurrent lookups for the same raider share one request.
 */
export function createRaiderEmoteCache(fetcher: RaiderEmoteFetcher): RaiderEmoteCache {
  const cache = new Map<string, { urls: string[]; freshUntil: number }>();
  const inflight = new Map<string, Promise<string[]>>();

  async function load(id: string, now: number): Promise<string[]> {
    const previous = cache.get(id);
    let data: HelixChannelEmote[] | null = null;
    try {
      data = await fetcher(id);
    } catch {
      data = null;
    }
    const urls = data ? raiderEmoteUrls(data) : (previous?.urls ?? []);
    cache.delete(id);
    cache.set(id, { urls, freshUntil: now + (data ? BONK_RAIDER_TTL_MS : BONK_RAIDER_RETRY_MS) });
    while (cache.size > MAX_RAIDERS) {
      const oldest = cache.keys().next().value;
      if (oldest === undefined) break;
      cache.delete(oldest);
    }
    return urls;
  }

  return {
    async get(broadcasterId, now = Date.now()) {
      if (!TWITCH_USER_ID.test(broadcasterId)) return [];
      const entry = cache.get(broadcasterId);
      if (entry && entry.freshUntil > now) return entry.urls;
      let run = inflight.get(broadcasterId);
      if (!run) {
        run = load(broadcasterId, now)
          .catch(() => [] as string[])
          .finally(() => inflight.delete(broadcasterId));
        inflight.set(broadcasterId, run);
      }
      return run;
    },
    clear() {
      cache.clear();
      inflight.clear();
    },
  };
}

// ── Dashboard test throws ───────────────────────────────────────────────────

export const BONK_TESTS = ['single', 'barrage', 'bits', 'raid'] as const;
export type BonkTest = (typeof BONK_TESTS)[number];

export const isBonkTest = (value: unknown): value is BonkTest =>
  typeof value === 'string' && (BONK_TESTS as readonly string[]).includes(value);

/** Bits a test cheer is worth (a 1,000 gem and two 100s with the default gem size). */
export const BONK_TEST_BITS = 1250;
/** Viewers in a test raid. */
export const BONK_TEST_RAIDERS = 10;

/**
 * The throw a dashboard test button pushes. A raid test throws the channel's
 * own emotes when its Twitch user id is known, else it's a plain barrage.
 */
export function bonkTestThrow(
  what: BonkTest,
  bonk: TwitchBonkConfig,
  broadcasterId: string | null,
): TwitchBonkThrow {
  const base = { type: 'bonk', source: 'test', by: 'Dashboard test' } as const;
  if (what === 'single') return { ...base, kind: 'single', count: 1 };
  if (what === 'bits') {
    const gems = bonkBitGems(BONK_TEST_BITS, bonk.bits.perItem, bonk.bits.max);
    return { ...base, kind: gems.length > 1 ? 'barrage' : 'single', count: gems.length, gems };
  }
  if (what === 'raid' && broadcasterId && TWITCH_USER_ID.test(broadcasterId)) {
    return { ...base, kind: 'barrage', count: BONK_TEST_RAIDERS, raiderId: broadcasterId };
  }
  return { ...base, kind: 'barrage', count: bonk.barrageCommand.count };
}

/**
 * Why a calibration can't start, in plain words, or null when it can: the
 * overlay must be open, connected to VTube Studio and have a model loaded.
 */
export function bonkCalibrationProblem(status: TwitchBonkOverlayStatus | null): string | null {
  if (!status) return 'Open the Bonk overlay in OBS first.';
  if (status.vts === 'authorizing') {
    return 'Click Allow on the ‘Bonk Overlay’ popup in VTube Studio first.';
  }
  if (status.vts === 'denied') {
    return 'VTube Studio denied the overlay. Refresh the browser source in OBS and click Allow.';
  }
  if (status.vts !== 'connected') {
    return 'The overlay can’t reach VTube Studio. Check that VTube Studio is running with its API turned on.';
  }
  if (!status.model) return 'Load a model in VTube Studio first.';
  return null;
}
