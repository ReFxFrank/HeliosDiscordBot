import {
  BONK_ACTION_QUEUE_MAX,
  BONK_HOTKEY_NAME_MAX,
  BONK_HOTKEYS_MAX,
  TWITCH_MODEL_ACTION_KINDS,
  TWITCH_MODEL_ACTION_SOURCES,
  TWITCH_MODEL_EXPRESSION_MODES,
  TWITCH_MODEL_EXPRESSION_SECONDS,
  findBonkHotkey,
  modelActionDefaultsForHotkey,
  modelHotkeyLength,
  parseBonkHotkeyList,
  type TwitchBonkModelHotkey,
  type TwitchModelActionKind,
  type TwitchModelActionSource,
  type TwitchModelExpressionMode,
  type TwitchModelHotkeyRef,
} from '@refx/shared';

/**
 * Model actions on the Bonk overlay: pressing the streamer's VTube Studio
 * hotkeys (an animation, an expression…) when the bot or the dashboard asks.
 * The pure part lives here, so it can be tested without a browser: reading
 * VTube Studio's hotkey list, reading a hotkey event defensively, deciding
 * what to send, and the runner that plays one action at a time and switches
 * timed expressions back off. The keybinds set in VTube Studio don't matter:
 * the hotkey is pressed through the API by its id.
 */

/**
 * How long a quick action (an expression switched on or off, a timed one
 * that stays on for a while, any other hotkey) holds the queue: the next one
 * starts this much later and the two run alongside.
 */
export const BONK_ACTION_SHORT_MS = 750;
/** A breather after an animation (or a short timed expression), so VTube Studio fades back cleanly. */
export const BONK_ACTION_GAP_MS = 300;
/**
 * A timed expression of at most this many seconds plays like an animation:
 * nothing else starts until it has switched back off. Longer ones (Hair off,
 * 15 s by default) run alongside what comes next. This was 15 while the
 * default was 30 s; it came down to 10 with the default, so Hair off still
 * doesn't hold the queue. A timed action set to 11–15 s now runs alongside
 * the next one too.
 */
export const BONK_TIMED_BLOCKING_MAX_SECONDS = 10;
/** Most actions waiting behind the one playing; more are dropped (shared with the bot). */
export const BONK_HOTKEY_QUEUE_MAX = BONK_ACTION_QUEUE_MAX;
/** A breather between two switch-offs sent back to back. */
export const BONK_HOTKEY_SPACING_MS = 80;
/** How long after a timed switch-off (by file) VTube Studio is asked whether it's really off. */
export const BONK_OFF_VERIFY_MS = 500;
/**
 * Most times a timed switch-off (by file) is sent again: when VTube Studio
 * still says it's on, or when sending it failed.
 */
export const BONK_OFF_RETRIES = 2;
/** How long after a failed switch-off (by file) it's sent again. */
export const BONK_OFF_RETRY_MS = 1_000;
/**
 * A kept timed expression that came due longer ago than this is dropped, not
 * switched off: the streamer may have switched it on again herself since.
 */
export const BONK_TIMED_KEPT_STALE_MS = 10 * 60_000;
/** Longest a kept timed expression can still have to go (the most seconds an action takes). */
const KEPT_AHEAD_MAX_MS = 600_000;
/** Most timed expressions kept in storage (one overlay rarely has more than a few). */
export const BONK_TIMED_KEPT_MAX = 50;
/**
 * Most bytes of hotkey list sent with each poll (the overlay API reads small
 * bodies only). Type-H4's 53 hotkeys take about 7 KB.
 */
export const BONK_HOTKEY_REPORT_BYTES = 24_000;

const EXPRESSION_FILE = /\.exp3\.json$/i;
const LENGTH_MIN = 0.5;
const LENGTH_MAX = 60;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/**
 * The hotkeys from VTube Studio's HotkeysInCurrentModelResponse, cleaned like
 * a heartbeat's list (see parseBonkHotkeyList).
 */
export function parseVtsHotkeys(data: Record<string, unknown>): TwitchBonkModelHotkey[] {
  const list = Array.isArray(data.availableHotkeys) ? data.availableHotkeys : [];
  return (
    parseBonkHotkeyList(
      list.map((entry) =>
        isRecord(entry)
          ? { id: entry.hotkeyID, name: entry.name, type: entry.type, file: entry.file }
          : null,
      ),
      // No cap: the overlay can still press a hotkey past what it reports.
      Infinity,
    ) ?? []
  );
}

/**
 * As much of the list as fits in BONK_HOTKEY_REPORT_BYTES (and the shared
 * BONK_HOTKEYS_MAX), in VTube Studio's order, so a model with hundreds of
 * long-named hotkeys can't make the poll too big for the overlay API.
 * `truncated` says when the list was cut, so the dashboard doesn't call a
 * hotkey missing just because it wasn't reported.
 */
export function bonkHotkeysForReport(
  hotkeys: readonly TwitchBonkModelHotkey[],
  maxBytes: number = BONK_HOTKEY_REPORT_BYTES,
  maxCount: number = BONK_HOTKEYS_MAX,
): { hotkeys: TwitchBonkModelHotkey[]; truncated: boolean } {
  const out: TwitchBonkModelHotkey[] = [];
  let bytes = 2;
  for (const hotkey of hotkeys) {
    const size = JSON.stringify(hotkey).length + 1;
    if (out.length >= maxCount || bytes + size > maxBytes) break;
    bytes += size;
    out.push(hotkey);
  }
  return { hotkeys: out, truncated: out.length < hotkeys.length };
}

/** A hotkey event as the overlay acts on it. */
export interface BonkHotkeyRequest {
  hotkey: TwitchModelHotkeyRef;
  kind: TwitchModelActionKind;
  /** Only for expressions. */
  expression: { mode: TwitchModelExpressionMode; seconds: number } | null;
  /** Seconds an animation takes (how long it holds the queue). */
  length: number;
  source: TwitchModelActionSource;
  by: string;
}

const text = (value: unknown, max: number) =>
  typeof value === 'string' ? value.trim().slice(0, max) : '';

/**
 * A hotkey event, read defensively (it came over the network): null when it
 * names no hotkey at all. Unknown kinds count as "other" (just pressed),
 * unknown expression modes as "timed" (TWITCH_MODEL_EXPRESSION_SECONDS when
 * the seconds are missing), the seconds are kept in 1–600 and the
 * length in 0.5–60 (an old event without one: the animation's known length,
 * else 5 s).
 */
export function readBonkHotkeyEvent(event: unknown): BonkHotkeyRequest | null {
  if (!isRecord(event) || !isRecord(event.hotkey)) return null;
  const id = text(event.hotkey.id, 64);
  const name = text(event.hotkey.name, BONK_HOTKEY_NAME_MAX);
  if (!id && !name) return null;
  const kind = (TWITCH_MODEL_ACTION_KINDS as readonly unknown[]).includes(event.kind)
    ? (event.kind as TwitchModelActionKind)
    : 'other';
  let expression: BonkHotkeyRequest['expression'] = null;
  if (kind === 'expression') {
    const raw = isRecord(event.expression) ? event.expression : {};
    const mode = (TWITCH_MODEL_EXPRESSION_MODES as readonly unknown[]).includes(raw.mode)
      ? (raw.mode as TwitchModelExpressionMode)
      : 'timed';
    const seconds =
      typeof raw.seconds === 'number' && Number.isFinite(raw.seconds)
        ? Math.min(Math.max(Math.round(raw.seconds), 1), 600)
        : TWITCH_MODEL_EXPRESSION_SECONDS;
    expression = { mode, seconds };
  }
  const length =
    typeof event.length === 'number' && Number.isFinite(event.length)
      ? Math.min(Math.max(event.length, LENGTH_MIN), LENGTH_MAX)
      : modelHotkeyLength(name);
  const source = (TWITCH_MODEL_ACTION_SOURCES as readonly unknown[]).includes(event.source)
    ? (event.source as TwitchModelActionSource)
    : 'command';
  return { hotkey: { id, name }, kind, expression, length, source, by: text(event.by, 40) };
}

/** What to send for one hotkey event. */
export type BonkHotkeyPlan =
  /**
   * Press the hotkey: an animation (holds the queue for `length` seconds) or
   * anything else (a quick press).
   */
  | { action: 'trigger'; hotkey: TwitchBonkModelHotkey; animation: boolean; length: number }
  /**
   * An expression with no .exp3.json file, which can only be toggled: press
   * it to switch it on (when it isn't on) or off (when it is).
   */
  | { action: 'toggle'; hotkey: TwitchBonkModelHotkey; active: boolean; flip?: boolean }
  /** Switch an expression on or off by its file. */
  | {
      action: 'expression';
      hotkey: TwitchBonkModelHotkey;
      file: string;
      active: boolean;
      /** A "toggle" action: off when it's on, on when it's off (decided by the runner). */
      flip?: boolean;
    }
  /**
   * Switch an expression on, then back off after `seconds`: by its file, or
   * (no file known) by pressing the hotkey now and again afterwards.
   */
  | { action: 'timed'; hotkey: TwitchBonkModelHotkey; file: string | null; seconds: number }
  | { action: 'skip'; reason: string };

/** A plan the runner sends something for. */
export type BonkHotkeyPlayable = Exclude<BonkHotkeyPlan, { action: 'skip' }>;

/**
 * Decide what to send: find the hotkey on the loaded model (by id, then name,
 * then name ignoring case), then press it, or for an expression switch it the
 * way the action asks. "Toggle" switches an expression on (one already on
 * stays on: actions never stack); only "off" switches it off. An expression
 * hotkey sent as an animation or "other" would be a bare toggle that stays on
 * for good, so it's switched like one added from the live list instead (on
 * for a while, then back off: 3 s for an INTERACT one).
 */
export function planBonkHotkey(
  request: BonkHotkeyRequest,
  hotkeys: readonly TwitchBonkModelHotkey[],
): BonkHotkeyPlan {
  const hotkey = findBonkHotkey(hotkeys, request.hotkey);
  if (!hotkey) {
    return {
      action: 'skip',
      reason: `The loaded model has no hotkey “${request.hotkey.name || request.hotkey.id}”.`,
    };
  }
  let expression = request.kind === 'expression' ? request.expression : null;
  if (!expression && hotkey.type === 'ToggleExpression') {
    expression = modelActionDefaultsForHotkey(hotkey).expression;
  }
  if (!expression) {
    return {
      action: 'trigger',
      hotkey,
      animation: request.kind === 'animation' || hotkey.type === 'TriggerAnimation',
      length: request.length,
    };
  }
  const file = EXPRESSION_FILE.test(hotkey.file) ? hotkey.file : null;
  const { mode, seconds } = expression;
  if (mode === 'timed') return { action: 'timed', hotkey, file, seconds };
  const active = mode !== 'off';
  const flip = mode === 'toggle' ? { flip: true } : {};
  if (!file) return { action: 'toggle', hotkey, active, ...flip };
  return { action: 'expression', hotkey, file, active, ...flip };
}

/** One line for the debug chip. */
export function describeBonkHotkeyPlan(plan: BonkHotkeyPlan): string {
  switch (plan.action) {
    case 'trigger':
      return plan.animation
        ? `played “${plan.hotkey.name}” (${plan.length}s)`
        : `pressed “${plan.hotkey.name}”`;
    case 'toggle':
      return `pressed “${plan.hotkey.name}” to switch it ${plan.active ? 'on' : 'off'}`;
    case 'expression':
      return `switched “${plan.hotkey.name}” ${plan.active ? 'on' : 'off'}`;
    case 'timed':
      return `switched “${plan.hotkey.name}” on for ${plan.seconds}s`;
    default:
      return plan.reason;
  }
}

/**
 * Whether a plan holds the queue until it's done (an animation, a short timed
 * expression) rather than for a moment.
 */
export function bonkPlanBlocks(plan: BonkHotkeyPlayable): boolean {
  if (plan.action === 'trigger') return plan.animation;
  if (plan.action === 'timed') return plan.seconds <= BONK_TIMED_BLOCKING_MAX_SECONDS;
  return false;
}

// ── Timed expressions kept in storage ───────────────────────────────────────

/**
 * A timed expression the runner switched on, kept in the overlay's storage
 * so a reload (or OBS restarting, or a crash) can still switch it back off.
 */
export interface BonkTimedExpression {
  /** The VTube Studio model it's on. */
  modelId: string;
  hotkeyId: string;
  /** For the log. */
  name: string;
  /** Null: it can only be toggled (pressing it again might switch it on). */
  file: string | null;
  /** When it's due to switch back off (epoch ms). */
  offAt: number;
}

/** Where the runner keeps its timed expressions (the overlay's localStorage, one key per overlay). */
export interface BonkTimedStorage {
  read(): string | null;
  /** Null: nothing to keep (remove the key). */
  write(value: string | null): void;
}

const keptKey = (entry: { modelId: string; hotkeyId: string }) => `${entry.modelId}\n${entry.hotkeyId}`;

/**
 * The kept timed expressions, read defensively (storage can hold anything):
 * broken entries are dropped, a hotkey listed twice keeps its last entry, and
 * at most BONK_TIMED_KEPT_MAX are kept.
 */
export function parseBonkTimedExpressions(raw: string | null | undefined): BonkTimedExpression[] {
  if (!raw) return [];
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(data)) return [];
  const byKey = new Map<string, BonkTimedExpression>();
  for (const item of data) {
    if (!isRecord(item)) continue;
    const modelId = text(item.modelId, 128);
    const hotkeyId = text(item.hotkeyId, 64);
    const name = text(item.name, BONK_HOTKEY_NAME_MAX);
    const file = typeof item.file === 'string' && EXPRESSION_FILE.test(item.file.trim()) ? item.file.trim() : null;
    const offAt = typeof item.offAt === 'number' && Number.isFinite(item.offAt) ? item.offAt : NaN;
    if (!modelId || !hotkeyId || !Number.isFinite(offAt)) continue;
    const entry = { modelId, hotkeyId, name: name || hotkeyId, file, offAt };
    byKey.delete(keptKey(entry));
    byKey.set(keptKey(entry), entry);
  }
  return [...byKey.values()].slice(-BONK_TIMED_KEPT_MAX);
}

/** What goes into storage: null when there's nothing left to keep. */
export function serializeBonkTimedExpressions(list: readonly BonkTimedExpression[]): string | null {
  if (list.length === 0) return null;
  return JSON.stringify(
    list.slice(-BONK_TIMED_KEPT_MAX).map(({ modelId, hotkeyId, name, file, offAt }) => ({
      modelId,
      hotkeyId,
      name,
      file,
      offAt,
    })),
  );
}

/**
 * Apply a change to what's kept: drop the entries `drop` picks, then put
 * each of `put` in place of any entry for the same model and hotkey. Applied
 * to what's stored right now (not a copy kept in memory), so a second copy of
 * the overlay writing the same key doesn't wipe the first one's entries.
 */
export function mergeBonkTimedExpressions(
  stored: readonly BonkTimedExpression[],
  change: { put?: readonly BonkTimedExpression[]; drop?: (entry: BonkTimedExpression) => boolean },
): BonkTimedExpression[] {
  const put = change.put ?? [];
  const replaced = new Set(put.map(keptKey));
  const kept = stored.filter((entry) => !replaced.has(keptKey(entry)) && !change.drop?.(entry));
  return [...kept, ...put].slice(-BONK_TIMED_KEPT_MAX);
}

/** The same kept entry (a newer one for the hotkey has another offAt). */
const sameKept = (a: BonkTimedExpression, b: BonkTimedExpression) =>
  a.modelId === b.modelId && a.hotkeyId === b.hotkeyId && a.offAt === b.offAt;

/**
 * The storage key for one overlay link, so two overlays on the same site
 * keep their own. A hash of the overlay's API url (which holds the link's
 * key), so the key itself isn't copied into storage.
 */
export function bonkTimedStorageKey(overlayUrl: string): string {
  // FNV-1a, 32-bit.
  let hash = 0x811c9dc5;
  for (let i = 0; i < overlayUrl.length; i += 1) {
    hash ^= overlayUrl.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `refx-bonk:timed-expressions:${hash.toString(16).padStart(8, '0')}`;
}

/** One of the loaded model's expressions, as VTube Studio's ExpressionStateResponse lists it. */
export interface BonkExpressionState {
  file: string;
  name: string;
  active: boolean;
}

const looseName = (value: string) =>
  value
    .replace(EXPRESSION_FILE, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/**
 * The expression a hotkey without a file most likely switches, by name: the
 * hotkey's name (or what follows its "EXP - " style prefix) is the
 * expression's name or file, ignoring case and punctuation. Null unless
 * exactly one expression matches, so a guess never picks between two.
 */
export function bonkExpressionForHotkey(
  hotkeyName: string,
  states: readonly BonkExpressionState[],
): BonkExpressionState | null {
  const full = looseName(hotkeyName);
  const dash = hotkeyName.indexOf(' - ');
  const names = new Set([full, dash >= 0 ? looseName(hotkeyName.slice(dash + 3)) : ''].filter(Boolean));
  if (names.size === 0) return null;
  const found = states.filter((state) => names.has(looseName(state.file)) || names.has(looseName(state.name)));
  return found.length === 1 ? (found[0] ?? null) : null;
}

// ── The runner ──────────────────────────────────────────────────────────────

/** What the runner sends through (the overlay's VTube Studio client). */
export interface BonkHotkeyDriver {
  trigger(hotkeyId: string): Promise<unknown>;
  setExpression(file: string, active: boolean): Promise<unknown>;
  /**
   * The files of the loaded model's expressions that are on (for resetModel,
   * and to check that a timed switch-off really took).
   */
  activeExpressions?(): Promise<string[]>;
  /**
   * The loaded model's expressions and whether each is on (to find, after a
   * reload, whether a kept toggle-only one is still on).
   */
  expressionStates?(): Promise<BonkExpressionState[]>;
  log?(message: string): void;
}

/** What the overlay does with the runner when VTube Studio's state changes. */
export type BonkHotkeyModelStep =
  /** Nothing to do. */
  | 'none'
  /** The connection went (or the model isn't read again yet): hold everything. */
  | 'pause'
  /** The same model is back: carry on, sending any switch-offs that came due meanwhile. */
  | 'resume'
  /** Another model, or the model was unloaded: forget the old one's timers and queue. */
  | 'reset';

/**
 * Decide what a VTube Studio change means for the runner. Only a real model
 * change resets it: a short disconnect (VTube Studio hitching, a port change,
 * the plugin revoked and allowed again) keeps the timers, because VTube Studio
 * keeps an expression the plugin switched on across a reconnect, so “Hair
 * off” must still be switched back once the same model is there again.
 * Right after a reconnect the client is connected but hasn't read the model
 * yet; while the runner is paused that still counts as waiting, not unloaded.
 */
export function bonkHotkeyModelStep(
  runner: { modelId: string | null; paused: boolean },
  vts: { connected: boolean; modelId: string | null },
): BonkHotkeyModelStep {
  if (!vts.connected) return runner.paused ? 'none' : 'pause';
  if (vts.modelId === null) {
    if (runner.paused) return 'none';
    // Unloaded in VTube Studio while connected: its expressions go with it.
    return runner.modelId === null ? 'none' : 'reset';
  }
  if (vts.modelId !== runner.modelId) return 'reset';
  return runner.paused ? 'resume' : 'none';
}

/** An action waiting its turn. */
interface Waiting {
  key: string;
  /** What it does to the hotkey, so the same thing isn't queued twice (but "off" after "on" is). */
  intent: string;
  plan: BonkHotkeyPlayable;
}

/** An expression this runner switched on. */
interface OnEntry {
  hotkeyId: string;
  name: string;
  /** Null: it can only be toggled, so switching it off is another press. */
  file: string | null;
  /** Set for a timed one: the clock that switches it back off. */
  timer?: ReturnType<typeof setTimeout>;
  /** A timed one's entry in storage (none without storage or a known model). */
  kept?: BonkTimedExpression;
  /** Called once it's off again (a short timed expression holds the queue until then). */
  waiters: (() => void)[];
}

/** A switch-off on its way to VTube Studio. */
interface OffJob {
  /**
   * Safe to send twice (by its file). Such a job that failed because the
   * connection went is tried again once it's back; a toggle press isn't, as
   * it may have got through and a second would switch it on again.
   */
  repeatable: boolean;
  label: string;
  name: string;
  /** Switched off by this file (checked afterwards), or null: pressed. */
  file: string | null;
  /** Its entry in storage, dropped once the switch-off has gone out. */
  kept: BonkTimedExpression | null;
  /** How many times it has been sent again (see BONK_OFF_RETRIES). */
  attempt: number;
  send: () => Promise<void>;
  /** Once it's been sent (or given up on, or left to a retry). */
  done: () => void;
}

/** Options for BonkHotkeyRunner (the defaults suit the overlay; tests shorten them). */
export interface BonkHotkeyRunnerOptions {
  queueMax?: number;
  shortMs?: number;
  gapMs?: number;
  spacingMs?: number;
  /** Where timed expressions are kept across a reload (none: in memory only). */
  storage?: BonkTimedStorage;
  /** How long after a timed switch-off it's checked (0: not checked). */
  verifyMs?: number;
  /** Most times such a switch-off is sent again. */
  offRetries?: number;
  /** How long after a failed switch-off (by file) it's sent again. */
  retryMs?: number;
}

const intentOf = (plan: BonkHotkeyPlayable): string => {
  switch (plan.action) {
    case 'trigger':
      return 'press';
    case 'timed':
      return 'timed';
    default:
      return plan.active ? 'on' : 'off';
  }
};

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Plays model actions one at a time, in the order they came (FIFO):
 *
 * - An animation holds the queue for its length, a timed expression of up to
 *   BONK_TIMED_BLOCKING_MAX_SECONDS until it has switched back off; then,
 *   after BONK_ACTION_GAP_MS, the next one starts.
 * - Anything else (an expression switched on or off, a longer timed one,
 *   another hotkey) holds it for BONK_ACTION_SHORT_MS only and stays on
 *   alongside what comes next.
 * - The same hotkey never stacks: a timed expression already on just has its
 *   clock restarted, switching on one already on does nothing, and an
 *   animation already playing or waiting isn't queued again.
 * - At most `queueMax` wait; more are dropped.
 *
 * Switch-offs never wait in that queue. A timed one sent by its file is
 * checked a moment later and sent again when VTube Studio still says it's on,
 * and sent again a moment later when sending it failed (each at most
 * `offRetries` times). With `storage`, each timed expression is kept there
 * until it has been switched back off, so the next page load (reset() with
 * the same model) still switches it off: at once when it's overdue, else
 * when it's due.
 * Never throws: failures are logged and the next one goes ahead.
 */
export class BonkHotkeyRunner {
  private readonly driver: BonkHotkeyDriver;
  private readonly queueMax: number;
  private readonly shortMs: number;
  private readonly gapMs: number;
  private readonly spacingMs: number;
  private readonly storage: BonkTimedStorage | null;
  private readonly verifyMs: number;
  private readonly offRetries: number;
  private readonly retryMs: number;
  /** The model the timers belong to (set by reset()); timed expressions are only kept with one. */
  private _modelId: string | null = null;
  /** Checks that a switch-off took, and switch-offs to send again, still to run. */
  private readonly checkTimers = new Set<ReturnType<typeof setTimeout>>();

  private queue: Waiting[] = [];
  /** The action playing (or holding the queue), if any. */
  private playing: { key: string; intent: string } | null = null;
  private looping = false;
  /** Ends the wait the loop is in (a pause or reset cuts it short). */
  private cancelHold: (() => void) | null = null;
  /** Switching everything off for resetModel(): the queue waits until it's done. */
  private resetting = false;

  private offs: OffJob[] = [];
  private sendingOffs = false;

  /** VTube Studio is away for now: nothing is sent, but timers keep running. */
  private _paused = false;
  /** Bumped by reset(), so a send still on its way doesn't touch the new model's state. */
  private generation = 0;
  private readonly on = new Map<string, OnEntry>();

  constructor(driver: BonkHotkeyDriver, options: BonkHotkeyRunnerOptions = {}) {
    this.driver = driver;
    this.queueMax = options.queueMax ?? BONK_HOTKEY_QUEUE_MAX;
    this.shortMs = options.shortMs ?? BONK_ACTION_SHORT_MS;
    this.gapMs = options.gapMs ?? BONK_ACTION_GAP_MS;
    this.spacingMs = options.spacingMs ?? BONK_HOTKEY_SPACING_MS;
    this.storage = options.storage ?? null;
    this.verifyMs = options.verifyMs ?? BONK_OFF_VERIFY_MS;
    this.offRetries = options.offRetries ?? BONK_OFF_RETRIES;
    this.retryMs = options.retryMs ?? BONK_OFF_RETRY_MS;
  }

  /** The model the runner's timers belong to (see reset()). */
  get modelId(): string | null {
    return this._modelId;
  }

  /** Actions waiting behind the one playing (the heartbeat reports it; the bot refuses at the cap). */
  get waiting(): number {
    return this.queue.length;
  }

  /** Whether an action is playing (or holding the queue) right now. */
  get busy(): boolean {
    return this.playing !== null;
  }

  /** Switch-offs that came due and haven't gone out yet (waiting for VTube Studio). */
  get offsWaiting(): number {
    return this.offs.length;
  }

  /** Timed expressions that will switch back off. */
  get timedCount(): number {
    let count = 0;
    for (const entry of this.on.values()) if (entry.timer !== undefined) count += 1;
    return count;
  }

  /** Waiting for VTube Studio to come back (see pause()). */
  get paused(): boolean {
    return this._paused;
  }

  private log(message: string): void {
    try {
      this.driver.log?.(message);
    } catch {
      // Logging must never break a press.
    }
  }

  /**
   * Take an action: queue it, or (a timed expression already on) restart its
   * clock. False when it was skipped or dropped.
   */
  run(requested: BonkHotkeyPlan): boolean {
    let plan = requested;
    if (plan.action === 'skip') {
      this.log(plan.reason);
      return false;
    }
    const { hotkey } = plan;
    if (this._paused) {
      this.log(`Skipped “${hotkey.name}”: VTube Studio isn’t connected.`);
      return false;
    }
    const key = hotkey.id;
    const entry = this.on.get(key);
    // A toggle action flips what's there: off when we switched it on, else on.
    if ((plan.action === 'expression' || plan.action === 'toggle') && plan.flip) {
      plan = { ...plan, active: !entry, flip: false };
    }
    if (plan.action === 'timed' && entry) {
      if (entry.timer !== undefined) {
        // Still on from the last one: never stack, only restart the clock.
        this.schedule(key, entry, plan.seconds);
        this.log(`“${hotkey.name}” stays on for another ${plan.seconds}s.`);
        return true;
      }
      this.log(`Skipped “${hotkey.name}”: it’s already on.`);
      return false;
    }
    if ((plan.action === 'expression' || plan.action === 'toggle') && plan.active && entry) {
      this.log(`Skipped “${hotkey.name}”: it’s already on.`);
      return false;
    }
    const intent = intentOf(plan);
    const queued = this.queue.find((job) => job.key === key && job.intent === intent);
    if (queued) {
      if (plan.action === 'timed' && queued.plan.action === 'timed') {
        // One clock, the longer of the two.
        queued.plan = { ...queued.plan, seconds: Math.max(queued.plan.seconds, plan.seconds) };
        this.log(`“${hotkey.name}” is already waiting its turn; it’ll stay on for ${queued.plan.seconds}s.`);
        return true;
      }
      this.log(`Skipped “${hotkey.name}”: already waiting its turn.`);
      return false;
    }
    if (plan.action === 'trigger' && this.playing?.key === key && this.playing.intent === intent) {
      this.log(`Skipped “${hotkey.name}”: it’s still playing.`);
      return false;
    }
    if (this.queue.length >= this.queueMax) {
      this.log(`Skipped “${hotkey.name}”: ${this.queue.length} model actions are already waiting.`);
      return false;
    }
    this.queue.push({ key, intent, plan });
    void this.loop();
    return true;
  }

  // ── Playing the queue ─────────────────────────────────────────────────────

  private async loop(): Promise<void> {
    if (this.looping || this._paused || this.resetting) return;
    this.looping = true;
    const gen = this.generation;
    try {
      while (gen === this.generation && !this._paused && !this.resetting) {
        const next = this.queue.shift();
        if (!next) break;
        this.playing = { key: next.key, intent: next.intent };
        try {
          await this.play(next, gen);
        } finally {
          if (gen === this.generation) this.playing = null;
        }
      }
    } finally {
      if (gen === this.generation) this.looping = false;
    }
  }

  /** Whether the loop that started in `gen` should carry on. */
  private live(gen: number): boolean {
    return gen === this.generation && !this._paused;
  }

  /** Send one action, then hold the queue as long as it asks. */
  private async play(job: Waiting, gen: number): Promise<void> {
    const { plan, key } = job;
    const { hotkey } = plan;
    /** Resolves once it's done (a short timed expression: switched back off). */
    let until: Promise<void> | null = null;
    let holdMs = 0;
    try {
      switch (plan.action) {
        case 'trigger': {
          // Pressing it ends any switch-off this runner had for it.
          this.forgetEntry(key);
          await this.driver.trigger(hotkey.id);
          this.log(describeBonkHotkeyPlan(plan));
          holdMs = plan.animation ? plan.length * 1000 : this.shortMs;
          break;
        }
        case 'toggle': {
          const entry = this.on.get(key);
          if (plan.active === Boolean(entry)) {
            this.log(`Skipped “${hotkey.name}”: it’s already ${plan.active ? 'on' : 'off'}.`);
            break;
          }
          await this.driver.trigger(hotkey.id);
          if (gen !== this.generation) return;
          if (plan.active) {
            this.on.set(key, { hotkeyId: hotkey.id, name: hotkey.name, file: null, waiters: [] });
          } else {
            this.forgetEntry(key);
          }
          this.log(describeBonkHotkeyPlan(plan));
          holdMs = this.shortMs;
          break;
        }
        case 'expression': {
          if (plan.active && this.on.has(key)) {
            this.log(`Skipped “${hotkey.name}”: it’s already on.`);
            break;
          }
          // Off by its file is always sent (harmless when it's off already).
          if (!plan.active) this.forgetEntry(key);
          // On counts as on before it's sent, so the check of an earlier
          // switch-off (see checkOff) doesn't take it for stuck and switch it off.
          const fresh: OnEntry | null = plan.active
            ? { hotkeyId: hotkey.id, name: hotkey.name, file: plan.file, waiters: [] }
            : null;
          if (fresh) this.on.set(key, fresh);
          try {
            await this.driver.setExpression(plan.file, plan.active);
          } catch (error) {
            if (fresh && this.on.get(key) === fresh) this.on.delete(key);
            throw error;
          }
          if (gen !== this.generation) return;
          this.log(describeBonkHotkeyPlan(plan));
          holdMs = this.shortMs;
          break;
        }
        case 'timed': {
          const entry = this.on.get(key);
          if (entry) {
            // Switched on while this one waited.
            if (entry.timer !== undefined) {
              this.schedule(key, entry, plan.seconds);
              this.log(`“${hotkey.name}” stays on for another ${plan.seconds}s.`);
            } else {
              this.log(`Skipped “${hotkey.name}”: it’s already on.`);
            }
            break;
          }
          const fresh: OnEntry = { hotkeyId: hotkey.id, name: hotkey.name, file: plan.file, waiters: [] };
          const blocks = bonkPlanBlocks(plan);
          const off = blocks ? new Promise<void>((resolve) => fresh.waiters.push(resolve)) : null;
          if (plan.file) {
            // The clock starts now, so even a switch-on that failed (or timed
            // out but got through) is switched back off: off is harmless.
            this.on.set(key, fresh);
            this.schedule(key, fresh, plan.seconds);
            await this.driver.setExpression(plan.file, true);
          } else {
            await this.driver.trigger(hotkey.id);
            if (gen !== this.generation) return;
            // Only after a press that went out: pressing it again later would switch it on.
            this.on.set(key, fresh);
            this.schedule(key, fresh, plan.seconds);
          }
          this.log(describeBonkHotkeyPlan(plan));
          if (off) until = off;
          else holdMs = this.shortMs;
          break;
        }
      }
    } catch (error) {
      this.log(`Couldn’t play “${hotkey.name}”: ${reasonOf(error)}`);
      return;
    }
    if (!this.live(gen)) return;
    if (!until && holdMs <= 0) return;
    await this.hold(until, until ? null : holdMs);
    if (bonkPlanBlocks(plan) && this.gapMs > 0 && this.live(gen)) await this.hold(null, this.gapMs);
  }

  /** Wait until `until` settles or `ms` pass (whichever is given); pause() and reset() end it early. */
  private hold(until: Promise<void> | null, ms: number | null): Promise<void> {
    return new Promise((resolve) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const done = () => {
        clearTimeout(timer);
        if (this.cancelHold === done) this.cancelHold = null;
        resolve();
      };
      if (ms !== null) timer = setTimeout(done, ms);
      void until?.then(done, done);
      this.cancelHold = done;
    });
  }

  private endHold(): void {
    const cancel = this.cancelHold;
    this.cancelHold = null;
    cancel?.();
  }

  // ── Expressions that are on ───────────────────────────────────────────────

  /**
   * Stop tracking an expression (its clock too), and let anything waiting for
   * it go on. `unkeep`: drop it from storage too (it was switched off or
   * pressed again on purpose).
   */
  private forgetEntry(key: string, unkeep = true): void {
    const entry = this.on.get(key);
    if (!entry) return;
    clearTimeout(entry.timer);
    entry.timer = undefined;
    this.on.delete(key);
    if (unkeep) this.unkeep(entry.kept ?? null);
    for (const waiter of entry.waiters.splice(0)) waiter();
  }

  /** (Re)start the clock that switches a timed expression back off in `seconds` (and keep it in storage). */
  private schedule(key: string, entry: OnEntry, seconds: number): void {
    this.scheduleAt(key, entry, Date.now() + Math.max(0, seconds * 1000));
  }

  /**
   * (Re)start the clock that switches a timed expression back off at `offAt`
   * (epoch ms), and keep it in storage with that time. A restored one keeps
   * the time it was stored with, so another copy of the overlay that has the
   * same entry still knows it for its own.
   */
  private scheduleAt(key: string, entry: OnEntry, offAt: number): void {
    clearTimeout(entry.timer);
    const timer = setTimeout(() => {
      if (this.on.get(key) !== entry || entry.timer !== timer) return;
      // Another copy of the overlay restarted this one's clock since: go by that.
      const newer = entry.file ? this.newerKept(entry.kept ?? null) : null;
      if (newer) {
        this.scheduleAt(key, entry, newer.offAt);
        return;
      }
      entry.timer = undefined;
      this.on.delete(key);
      // While paused this waits and goes out once the same model is back.
      this.queueOff(entry, () => {
        for (const waiter of entry.waiters.splice(0)) waiter();
      });
    }, Math.max(0, offAt - Date.now()));
    entry.timer = timer;
    if (this._modelId === null) {
      entry.kept = undefined;
      return;
    }
    const kept: BonkTimedExpression = {
      modelId: this._modelId,
      hotkeyId: entry.hotkeyId,
      name: entry.name,
      file: entry.file,
      offAt,
    };
    entry.kept = kept;
    this.keep({ put: [kept] });
  }

  /** Line up a switch-off (sent straight away unless VTube Studio is away). */
  private queueOff(
    off: { hotkeyId: string; name: string; file: string | null; kept?: BonkTimedExpression | null },
    done: () => void = () => {},
  ): void {
    const { file, hotkeyId, name } = off;
    this.offs.push({
      repeatable: Boolean(file),
      label: `switched “${name}” back off`,
      name,
      file,
      kept: off.kept ?? null,
      attempt: 0,
      send: async () => {
        if (file) await this.driver.setExpression(file, false);
        else await this.driver.trigger(hotkeyId);
      },
      done,
    });
    void this.drainOffs();
  }

  /** Whether something switched `file` on since (on purpose), so a switch-off of it mustn't go out again. */
  private fileIsOn(file: string): boolean {
    for (const entry of this.on.values()) if (entry.file === file) return true;
    return false;
  }

  /** Send a switch-off (by file) again, through the same line as the rest. */
  private resendOff(job: OffJob): void {
    if (!job.file || this.fileIsOn(job.file)) return;
    this.offs.push({ ...job, attempt: job.attempt + 1, done: () => {} });
    void this.drainOffs();
  }

  /** Run `fn` in `ms`, unless reset() or resetModel() comes first. */
  private later(gen: number, ms: number, fn: () => void): void {
    const timer = setTimeout(() => {
      this.checkTimers.delete(timer);
      if (gen === this.generation) fn();
    }, ms);
    this.checkTimers.add(timer);
  }

  private async drainOffs(): Promise<void> {
    if (this.sendingOffs || this._paused) return;
    this.sendingOffs = true;
    const gen = this.generation;
    try {
      while (this.offs.length > 0 && gen === this.generation && !this._paused) {
        const job = this.offs.shift();
        if (!job) break;
        try {
          await job.send();
          this.log(job.label);
          this.unkeep(job.kept);
          // VTube Studio answered, but check it really is off (it's cheap, and stuck hair isn't).
          if (job.file && gen === this.generation) this.verifyOff(job, gen);
        } catch (error) {
          const reason = reasonOf(error);
          if (job.repeatable && this._paused && gen === this.generation) {
            // The connection went while it was on its way: try again once it's back.
            this.offs.unshift(job);
            this.log(`Couldn’t switch it back off yet (${reason}); trying again once VTube Studio is back.`);
            continue;
          }
          if (job.repeatable && gen === this.generation && job.attempt < this.offRetries) {
            // By its file, so sending it again is harmless (off is off). It
            // stays kept meanwhile, in case the page goes first.
            this.log(`Couldn’t switch “${job.name}” back off (${reason}); trying again in a moment.`);
            this.later(gen, this.retryMs, () => this.resendOff(job));
          } else {
            this.log(`Couldn’t switch it back off: ${reason}`);
            // One by its file stays kept, so the next page load tries again (off is
            // harmless); a press may have got through, so that one isn't.
            if (!job.repeatable) this.unkeep(job.kept);
          }
        }
        // The queue doesn't wait for a retry.
        job.done();
        if (this.offs.length > 0 && this.spacingMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, this.spacingMs));
        }
      }
    } finally {
      if (gen === this.generation) this.sendingOffs = false;
    }
  }

  /**
   * In a moment, ask VTube Studio whether the job's file really is off, and
   * send the switch-off again (at most `offRetries` times in all) when it
   * isn't. Runs beside the queue; a pause, reset() or resetModel() ends it.
   */
  private verifyOff(job: OffJob, gen: number): void {
    if (!this.driver.activeExpressions || this.verifyMs <= 0) return;
    this.later(gen, this.verifyMs, () => void this.checkOff(job, gen));
  }

  private async checkOff(job: OffJob, gen: number): Promise<void> {
    const file = job.file;
    if (!file || !this.live(gen)) return;
    let files: string[];
    try {
      files = (await this.driver.activeExpressions?.()) ?? [];
    } catch {
      // Can't tell; the switch-off itself went out fine.
      return;
    }
    if (!this.live(gen) || !files.includes(file)) return;
    // Switched on again since, on purpose.
    if (this.fileIsOn(file)) return;
    if (job.attempt >= this.offRetries) {
      this.log(
        `“${job.name}” is still on after switching it off ${job.attempt + 1} times; Reset model switches everything off.`,
      );
      return;
    }
    this.log(`“${job.name}” is still on; switching it off again.`);
    this.resendOff(job);
  }

  // ── Kept in storage ───────────────────────────────────────────────────────

  /** Apply a change to the stored timed expressions (best effort: storage may be off or full). */
  private keep(change: Parameters<typeof mergeBonkTimedExpressions>[1]): void {
    const storage = this.storage;
    if (!storage) return;
    try {
      const raw = storage.read();
      const next = serializeBonkTimedExpressions(
        mergeBonkTimedExpressions(parseBonkTimedExpressions(raw), change),
      );
      if (next !== raw) storage.write(next);
    } catch {
      // Kept in memory only.
    }
  }

  /** Drop one stored entry (not a newer one for the same hotkey). */
  private unkeep(kept: BonkTimedExpression | null): void {
    if (kept) this.keep({ drop: (entry) => sameKept(entry, kept) });
  }

  /** What storage holds (nothing when it can't be read). */
  private stored(): BonkTimedExpression[] {
    if (!this.storage) return [];
    try {
      return parseBonkTimedExpressions(this.storage.read());
    } catch {
      return [];
    }
  }

  /** A later entry for the same model and hotkey than `kept` (another copy of the overlay restarted its clock). */
  private newerKept(kept: BonkTimedExpression | null): BonkTimedExpression | null {
    if (!kept) return null;
    const found = this.stored().find(
      (entry) => entry.modelId === kept.modelId && entry.hotkeyId === kept.hotkeyId,
    );
    return found && found.offAt > kept.offAt ? found : null;
  }

  /**
   * Pick up what an earlier page load (or this one, before a model change)
   * kept: another model's entries are dropped (its expressions went with it),
   * and so are ones that came due over BONK_TIMED_KEPT_STALE_MS ago. This
   * model's are switched off at once when overdue or get their clock back for
   * the time left. With no model loaded, what's kept stays kept (the same
   * model may be loaded again).
   */
  private restore(): void {
    const modelId = this._modelId;
    if (!this.storage || modelId === null) return;
    const stored = this.stored();
    if (stored.length === 0) return;
    const now = Date.now();
    const stale = (entry: BonkTimedExpression) => entry.offAt < now - BONK_TIMED_KEPT_STALE_MS;
    for (const kept of stored) {
      if (kept.modelId === modelId && stale(kept)) {
        this.log(`Forgot “${kept.name}”: it was due to switch back off too long ago to still be from then.`);
      }
    }
    const mine = stored.filter((entry) => entry.modelId === modelId && !stale(entry));
    if (mine.length < stored.length) {
      this.keep({ drop: (entry) => entry.modelId !== modelId || stale(entry) });
    }
    const toggles: BonkTimedExpression[] = [];
    for (const kept of mine) {
      if (kept.file) this.restoreOne(kept, kept.file, now);
      else toggles.push(kept);
    }
    if (toggles.length > 0) void this.restoreToggles(toggles, this.generation);
  }

  /** Switch a kept one off by `file` at once (overdue), or give it its clock back. */
  private restoreOne(kept: BonkTimedExpression, file: string, now: number): void {
    if (this.on.has(kept.hotkeyId)) {
      // Switched on again (or off) since this page loaded: that one counts.
      this.unkeep(kept);
      return;
    }
    if (kept.offAt <= now) {
      this.log(`“${kept.name}” was due to switch back off while the overlay was away; switching it off now.`);
      this.queueOff({ ...kept, file, kept });
      return;
    }
    const offAt = Math.min(kept.offAt, now + KEPT_AHEAD_MAX_MS);
    const entry: OnEntry = { hotkeyId: kept.hotkeyId, name: kept.name, file, waiters: [] };
    this.on.set(kept.hotkeyId, entry);
    this.scheduleAt(kept.hotkeyId, entry, offAt);
    this.log(`“${kept.name}” switches back off in ${Math.ceil((offAt - now) / 1000)}s.`);
  }

  /**
   * Kept ones that can only be toggled: pressing one when it's already off
   * would switch it on, so each is only switched off (by the file of the
   * expression VTube Studio lists under its name) when VTube Studio says
   * that expression is on. Otherwise it's left as it is.
   */
  private async restoreToggles(list: readonly BonkTimedExpression[], gen: number): Promise<void> {
    let states: BonkExpressionState[] | null = null;
    if (this.driver.expressionStates) {
      try {
        states = await this.driver.expressionStates();
      } catch (error) {
        if (gen === this.generation) this.log(`Couldn’t read the model’s expressions: ${reasonOf(error)}`);
      }
    }
    if (gen !== this.generation) return;
    const now = Date.now();
    for (const kept of list) {
      const state = states ? bonkExpressionForHotkey(kept.name, states) : null;
      if (!state) {
        this.unkeep(kept);
        this.log(`Left “${kept.name}” as it is: it can only be toggled, so there’s no telling whether it’s still on.`);
      } else if (!state.active) {
        this.unkeep(kept);
        this.log(`“${kept.name}” is already off.`);
      } else {
        this.restoreOne(kept, state.file, now);
      }
    }
  }

  // ── Connection and model changes ──────────────────────────────────────────

  /**
   * VTube Studio went away for now. Actions still waiting are dropped (they
   * were for a moment that's gone) and the one playing stops holding the
   * queue, but timed expressions keep their clocks: a switch-off that comes
   * due meanwhile waits and goes out on resume().
   */
  pause(): void {
    if (this._paused) return;
    this._paused = true;
    this.queue = [];
    this.endHold();
  }

  /** The same model is connected again: send what came due meanwhile. */
  resume(): void {
    if (!this._paused) return;
    this._paused = false;
    void this.drainOffs();
    void this.loop();
  }

  /**
   * Drop the queue, the clocks, the checks and what's known to be on (the
   * paused state and what's kept in storage stay).
   */
  private forget(): void {
    this.generation += 1;
    this.looping = false;
    this.sendingOffs = false;
    this.playing = null;
    this.queue = [];
    this.offs = [];
    this.endHold();
    for (const timer of this.checkTimers) clearTimeout(timer);
    this.checkTimers.clear();
    for (const key of [...this.on.keys()]) this.forgetEntry(key, false);
  }

  /** forget(), and not paused or resetting any more. */
  private clear(): void {
    this.forget();
    this.resetting = false;
    this._paused = false;
  }

  /**
   * The model changed (or was unloaded; or the first model since the page
   * loaded): forget the queue and the timers (the expressions belong to a
   * model that isn't loaded any more), and take up what storage kept for
   * `modelId`. Another model's kept entries are dropped; with no model
   * (unloaded), what's kept stays until one is loaded.
   */
  reset(modelId: string | null = null): void {
    this.clear();
    this._modelId = modelId;
    this.restore();
  }

  /**
   * The dashboard's Reset model: clear the queue and the clocks, then switch
   * every expression on the loaded model off (whoever switched it on), and
   * press again the toggle-only ones this runner switched on. Actions that
   * come in meanwhile wait until it's done. Never throws.
   */
  async resetModel(): Promise<void> {
    const pressBack = [...this.on.values()].filter((entry) => !entry.file);
    this.forget();
    if (this._paused) {
      // What's kept stays kept: the next page load can still switch it off.
      this.log('Cleared the queue; VTube Studio isn’t connected, so nothing was switched off.');
      return;
    }
    // What's kept is only dropped once it has been switched off below (an
    // interrupted reset leaves it kept, for the next page load).
    const modelId = this._modelId;
    const gen = this.generation;
    this.resetting = true;
    let switched = 0;
    const pressed = new Set<string>();
    const failed = new Set<string>();
    const ours = (entry: BonkTimedExpression) => entry.modelId === modelId;
    try {
      for (const entry of pressBack) {
        try {
          await this.driver.trigger(entry.hotkeyId);
          switched += 1;
          pressed.add(entry.hotkeyId);
        } catch {
          // Best effort.
        }
        if (gen !== this.generation) return;
      }
      let files: string[] = [];
      try {
        files = (await this.driver.activeExpressions?.()) ?? [];
      } catch (error) {
        if (gen !== this.generation) return;
        this.log(`Couldn’t read the model’s expressions: ${reasonOf(error)}`);
        // The timed ones by file still switch off on time (or now, when overdue).
        this.keep({ drop: (entry) => ours(entry) && !entry.file && pressed.has(entry.hotkeyId) });
        this.restore();
        return;
      }
      for (const file of files) {
        if (gen !== this.generation) return;
        try {
          await this.driver.setExpression(file, false);
          switched += 1;
        } catch (error) {
          failed.add(file);
          this.log(`Couldn’t switch “${file}” off: ${reasonOf(error)}`);
        }
      }
      if (gen !== this.generation) return;
      // What didn't switch off stays kept, and gets its switch-off back.
      this.keep({
        drop: (entry) => ours(entry) && (entry.file ? !failed.has(entry.file) : pressed.has(entry.hotkeyId)),
      });
      this.log(
        `Reset the model: switched ${switched} expression${switched === 1 ? '' : 's'} off and cleared the queue.`,
      );
      if (failed.size > 0 || pressed.size < pressBack.length) this.restore();
    } finally {
      if (gen === this.generation) {
        this.resetting = false;
        void this.loop();
      }
    }
  }

  /**
   * The page is closing: switch timed expressions back off straight away
   * (best effort, without waiting), so a refreshed browser source doesn't
   * leave the model with its hair off, then forget everything. That includes
   * switch-offs already due but still waiting (for VTube Studio to come back).
   * Those by file stay kept in storage as overdue, in case the page went before
   * they got out: the next page load sends them again (off is harmless).
   */
  switchOffNow(): void {
    const now = Date.now();
    const overdue: BonkTimedExpression[] = [];
    const pressed: BonkTimedExpression[] = [];
    for (const job of this.offs) {
      if (job.kept && !job.file) pressed.push(job.kept);
      try {
        void job.send().catch(() => {});
      } catch {
        // The page is going anyway.
      }
    }
    this.offs = [];
    for (const entry of this.on.values()) {
      if (entry.timer === undefined) continue;
      clearTimeout(entry.timer);
      entry.timer = undefined;
      if (entry.kept) {
        if (entry.file) overdue.push({ ...entry.kept, offAt: Math.min(entry.kept.offAt, now) });
        else pressed.push(entry.kept);
      }
      try {
        const sent = entry.file
          ? this.driver.setExpression(entry.file, false)
          : this.driver.trigger(entry.hotkeyId);
        void Promise.resolve(sent).catch(() => {});
      } catch {
        // The page is going anyway.
      }
    }
    if (overdue.length > 0 || pressed.length > 0) {
      this.keep({ put: overdue, drop: (entry) => pressed.some((kept) => sameKept(entry, kept)) });
    }
    this.clear();
  }
}
