import {
  BONK_ACTION_QUEUE_MAX,
  BONK_HOTKEY_NAME_MAX,
  BONK_HOTKEYS_MAX,
  TWITCH_MODEL_ACTION_KINDS,
  TWITCH_MODEL_ACTION_SOURCES,
  TWITCH_MODEL_EXPRESSION_MODES,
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
 * nothing else starts until it has switched back off. Longer ones (Hair off
 * for a minute) run alongside what comes next.
 */
export const BONK_TIMED_BLOCKING_MAX_SECONDS = 15;
/** Most actions waiting behind the one playing; more are dropped (shared with the bot). */
export const BONK_HOTKEY_QUEUE_MAX = BONK_ACTION_QUEUE_MAX;
/** A breather between two switch-offs sent back to back. */
export const BONK_HOTKEY_SPACING_MS = 80;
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
 * unknown expression modes as "timed", the seconds are kept in 1–600 and the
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
        : 30;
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

// ── The runner ──────────────────────────────────────────────────────────────

/** What the runner sends through (the overlay's VTube Studio client). */
export interface BonkHotkeyDriver {
  trigger(hotkeyId: string): Promise<unknown>;
  setExpression(file: string, active: boolean): Promise<unknown>;
  /** The files of the loaded model's expressions that are on (for resetModel). */
  activeExpressions?(): Promise<string[]>;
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
  send: () => Promise<void>;
  /** Once it's been sent (or given up on). */
  done: () => void;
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
 * Switch-offs never wait in that queue. Never throws: failures are logged and
 * the next one goes ahead.
 */
export class BonkHotkeyRunner {
  private readonly driver: BonkHotkeyDriver;
  private readonly queueMax: number;
  private readonly shortMs: number;
  private readonly gapMs: number;
  private readonly spacingMs: number;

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

  constructor(
    driver: BonkHotkeyDriver,
    options: { queueMax?: number; shortMs?: number; gapMs?: number; spacingMs?: number } = {},
  ) {
    this.driver = driver;
    this.queueMax = options.queueMax ?? BONK_HOTKEY_QUEUE_MAX;
    this.shortMs = options.shortMs ?? BONK_ACTION_SHORT_MS;
    this.gapMs = options.gapMs ?? BONK_ACTION_GAP_MS;
    this.spacingMs = options.spacingMs ?? BONK_HOTKEY_SPACING_MS;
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
          await this.driver.setExpression(plan.file, plan.active);
          if (gen !== this.generation) return;
          if (plan.active) {
            this.on.set(key, { hotkeyId: hotkey.id, name: hotkey.name, file: plan.file, waiters: [] });
          }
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

  /** Stop tracking an expression (its clock too), and let anything waiting for it go on. */
  private forgetEntry(key: string): void {
    const entry = this.on.get(key);
    if (!entry) return;
    clearTimeout(entry.timer);
    entry.timer = undefined;
    this.on.delete(key);
    for (const waiter of entry.waiters.splice(0)) waiter();
  }

  /** (Re)start the clock that switches a timed expression back off. */
  private schedule(key: string, entry: OnEntry, seconds: number): void {
    clearTimeout(entry.timer);
    const timer = setTimeout(() => {
      if (this.on.get(key) !== entry || entry.timer !== timer) return;
      entry.timer = undefined;
      this.on.delete(key);
      const { file, hotkeyId, name } = entry;
      // While paused this waits and goes out once the same model is back.
      this.offs.push({
        repeatable: Boolean(file),
        label: `switched “${name}” back off`,
        send: async () => {
          if (file) await this.driver.setExpression(file, false);
          else await this.driver.trigger(hotkeyId);
        },
        done: () => {
          for (const waiter of entry.waiters.splice(0)) waiter();
        },
      });
      void this.drainOffs();
    }, seconds * 1000);
    entry.timer = timer;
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
        } catch (error) {
          const reason = reasonOf(error);
          if (job.repeatable && this._paused && gen === this.generation) {
            // The connection went while it was on its way: try again once it's back.
            this.offs.unshift(job);
            this.log(`Couldn’t switch it back off yet (${reason}); trying again once VTube Studio is back.`);
            continue;
          }
          this.log(`Couldn’t switch it back off: ${reason}`);
        }
        job.done();
        if (this.offs.length > 0 && this.spacingMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, this.spacingMs));
        }
      }
    } finally {
      if (gen === this.generation) this.sendingOffs = false;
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

  /** Drop the queue, the clocks and what's known to be on (the paused state stays). */
  private forget(): void {
    this.generation += 1;
    this.looping = false;
    this.sendingOffs = false;
    this.playing = null;
    this.queue = [];
    this.offs = [];
    this.endHold();
    for (const key of [...this.on.keys()]) this.forgetEntry(key);
  }

  /**
   * The model changed (or was unloaded): forget the queue and the timers
   * (the expressions belong to a model that isn't loaded any more).
   */
  reset(): void {
    this.forget();
    this.resetting = false;
    this._paused = false;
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
      this.log('Cleared the queue; VTube Studio isn’t connected, so nothing was switched off.');
      return;
    }
    const gen = this.generation;
    this.resetting = true;
    let switched = 0;
    try {
      for (const entry of pressBack) {
        try {
          await this.driver.trigger(entry.hotkeyId);
          switched += 1;
        } catch {
          // Best effort.
        }
        if (gen !== this.generation) return;
      }
      let files: string[] = [];
      try {
        files = (await this.driver.activeExpressions?.()) ?? [];
      } catch (error) {
        if (gen === this.generation) this.log(`Couldn’t read the model’s expressions: ${reasonOf(error)}`);
        return;
      }
      for (const file of files) {
        if (gen !== this.generation) return;
        try {
          await this.driver.setExpression(file, false);
          switched += 1;
        } catch (error) {
          this.log(`Couldn’t switch “${file}” off: ${reasonOf(error)}`);
        }
      }
      if (gen === this.generation) {
        this.log(
          `Reset the model: switched ${switched} expression${switched === 1 ? '' : 's'} off and cleared the queue.`,
        );
      }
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
   */
  switchOffNow(): void {
    for (const job of this.offs) {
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
      try {
        const sent = entry.file
          ? this.driver.setExpression(entry.file, false)
          : this.driver.trigger(entry.hotkeyId);
        void Promise.resolve(sent).catch(() => {});
      } catch {
        // The page is going anyway.
      }
    }
    this.reset();
  }
}
