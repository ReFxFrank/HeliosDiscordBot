import {
  BONK_HOTKEY_NAME_MAX,
  BONK_HOTKEYS_MAX,
  TWITCH_MODEL_ACTION_KINDS,
  TWITCH_MODEL_ACTION_SOURCES,
  TWITCH_MODEL_EXPRESSION_MODES,
  findBonkHotkey,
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
 * what to send, and a small runner that paces the sends and switches timed
 * expressions back off. The keybinds set in VTube Studio don't matter: the
 * hotkey is pressed through the API by its id.
 */

/** The same hotkey isn't pressed twice within this (extra presses are dropped). */
export const BONK_HOTKEY_MIN_GAP_MS = 750;
/** Most presses waiting their turn; more are dropped, so a burst can't flood VTube Studio. */
export const BONK_HOTKEY_QUEUE_MAX = 8;
/** A breather between two sends. */
export const BONK_HOTKEY_SPACING_MS = 80;
/**
 * Most bytes of hotkey list sent with each poll (the overlay API reads small
 * bodies only). Type-H4's 53 hotkeys take about 7 KB.
 */
export const BONK_HOTKEY_REPORT_BYTES = 24_000;

const EXPRESSION_FILE = /\.exp3\.json$/i;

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
  source: TwitchModelActionSource;
  by: string;
}

const text = (value: unknown, max: number) =>
  typeof value === 'string' ? value.trim().slice(0, max) : '';

/**
 * A hotkey event, read defensively (it came over the network): null when it
 * names no hotkey at all. Unknown kinds count as "other" (just pressed),
 * unknown expression modes as "timed", and the seconds are kept in 1–600.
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
  const source = (TWITCH_MODEL_ACTION_SOURCES as readonly unknown[]).includes(event.source)
    ? (event.source as TwitchModelActionSource)
    : 'command';
  return { hotkey: { id, name }, kind, expression, source, by: text(event.by, 40) };
}

/** What to send for one hotkey event. */
export type BonkHotkeyPlan =
  /** Press the hotkey (an animation, a toggle, anything else). */
  | { action: 'trigger'; hotkey: TwitchBonkModelHotkey }
  /** Switch an expression on or off by its file. */
  | { action: 'expression'; hotkey: TwitchBonkModelHotkey; file: string; active: boolean }
  /**
   * Switch an expression on, then back off after `seconds`: by its file, or
   * (no file known) by pressing the hotkey now and again afterwards.
   */
  | { action: 'timed'; hotkey: TwitchBonkModelHotkey; file: string | null; seconds: number }
  | { action: 'skip'; reason: string };

/**
 * Decide what to send: find the hotkey on the loaded model (by id, then name,
 * then name ignoring case), then press it, or for an expression switch it the
 * way the action asks. An expression without an .exp3.json file can only be
 * toggled, so "on"/"off" press it and "timed" presses it twice.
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
  if (request.kind !== 'expression' || !request.expression) return { action: 'trigger', hotkey };
  const file = EXPRESSION_FILE.test(hotkey.file) ? hotkey.file : null;
  const { mode, seconds } = request.expression;
  if (mode === 'timed') return { action: 'timed', hotkey, file, seconds };
  if (mode === 'toggle' || !file) return { action: 'trigger', hotkey };
  return { action: 'expression', hotkey, file, active: mode === 'on' };
}

/** One line for the debug chip. */
export function describeBonkHotkeyPlan(plan: BonkHotkeyPlan): string {
  switch (plan.action) {
    case 'trigger':
      return `pressed “${plan.hotkey.name}”`;
    case 'expression':
      return `switched “${plan.hotkey.name}” ${plan.active ? 'on' : 'off'}`;
    case 'timed':
      return `switched “${plan.hotkey.name}” on for ${plan.seconds}s`;
    default:
      return plan.reason;
  }
}

// ── The runner ──────────────────────────────────────────────────────────────

/** What the runner sends through (the overlay's VTube Studio client). */
export interface BonkHotkeyDriver {
  trigger(hotkeyId: string): Promise<unknown>;
  setExpression(file: string, active: boolean): Promise<unknown>;
  log?(message: string): void;
}

interface Job {
  key: string;
  /** Switching a timed expression back off: never dropped for the gap. */
  off: boolean;
  /**
   * Safe to send twice (switching an expression off by its file). Such a job
   * that failed because the connection went is tried again once it's back;
   * a toggle press isn't, as it may have got through and a second would undo it.
   */
  repeatable?: boolean;
  label: string;
  send: () => Promise<void>;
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

interface Timed {
  timer: ReturnType<typeof setTimeout>;
  file: string | null;
  hotkeyId: string;
}

/**
 * Sends hotkey presses one at a time, drops repeats of the same hotkey within
 * BONK_HOTKEY_MIN_GAP_MS and anything past a short queue, and switches timed
 * expressions back off (a newer timed press of the same expression restarts
 * its clock). Never throws: failures are logged and the next one goes ahead.
 */
export class BonkHotkeyRunner {
  private readonly driver: BonkHotkeyDriver;
  private readonly now: () => number;
  private readonly minGapMs: number;
  private readonly queueMax: number;
  private readonly spacingMs: number;

  private queue: Job[] = [];
  private busy = false;
  /** VTube Studio is away for now: nothing is sent, but timers keep running. */
  private _paused = false;
  /** Bumped by reset(), so a send still on its way doesn't schedule anything for an old model. */
  private generation = 0;
  private readonly lastAt = new Map<string, number>();
  private readonly timed = new Map<string, Timed>();

  constructor(
    driver: BonkHotkeyDriver,
    options: { now?: () => number; minGapMs?: number; queueMax?: number; spacingMs?: number } = {},
  ) {
    this.driver = driver;
    this.now = options.now ?? (() => Date.now());
    this.minGapMs = options.minGapMs ?? BONK_HOTKEY_MIN_GAP_MS;
    this.queueMax = options.queueMax ?? BONK_HOTKEY_QUEUE_MAX;
    this.spacingMs = options.spacingMs ?? BONK_HOTKEY_SPACING_MS;
  }

  /** Presses waiting their turn. */
  get waiting(): number {
    return this.queue.length;
  }

  /** Timed expressions that will switch back off. */
  get timedCount(): number {
    return this.timed.size;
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

  /** Queue what a plan asks for; false when it was skipped or dropped. */
  run(plan: BonkHotkeyPlan): boolean {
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
    const now = this.now();
    const last = this.lastAt.get(key);
    if (last !== undefined && now - last < this.minGapMs) {
      this.log(`Skipped “${hotkey.name}”: pressed less than a second ago.`);
      return false;
    }
    if (plan.action === 'timed' && !plan.file && this.timed.has(key)) {
      // Still on from the last press: pressing it again would switch it off,
      // so only restart the clock.
      this.lastAt.set(key, now);
      this.schedule(key, plan.hotkey.id, null, plan.seconds, plan.hotkey.name);
      this.log(`“${hotkey.name}” stays on for another ${plan.seconds}s.`);
      return true;
    }
    if (this.queue.some((job) => job.key === key && !job.off)) {
      this.log(`Skipped “${hotkey.name}”: already waiting its turn.`);
      return false;
    }
    if (this.queue.length >= this.queueMax) {
      this.log(`Skipped “${hotkey.name}”: too many hotkeys at once.`);
      return false;
    }
    this.lastAt.set(key, now);
    const gen = this.generation;
    let send: () => Promise<void>;
    if (plan.action === 'trigger') {
      // Pressing it by hand ends any timer this runner had for it.
      this.cancelTimer(key);
      send = async () => {
        await this.driver.trigger(hotkey.id);
      };
    } else if (plan.action === 'expression') {
      this.cancelTimer(key);
      send = async () => {
        await this.driver.setExpression(plan.file, plan.active);
      };
    } else {
      const { file, seconds } = plan;
      if (file) {
        // The old clock stops now, so it can't switch the expression off in
        // between; the new one starts once it's been switched on again.
        this.cancelTimer(key);
        send = async () => {
          try {
            await this.driver.setExpression(file, true);
          } finally {
            // Even when that failed: switching off something already off is harmless.
            if (gen === this.generation) this.schedule(key, hotkey.id, file, seconds, hotkey.name);
          }
        };
      } else {
        send = async () => {
          await this.driver.trigger(hotkey.id);
          // Only after a press that went out: pressing it again later would switch it on.
          if (gen === this.generation) this.schedule(key, hotkey.id, null, seconds, hotkey.name);
        };
      }
    }
    this.queue.push({ key, off: false, label: describeBonkHotkeyPlan(plan), send });
    void this.drain();
    return true;
  }

  private cancelTimer(key: string): void {
    const entry = this.timed.get(key);
    if (!entry) return;
    clearTimeout(entry.timer);
    this.timed.delete(key);
  }

  /** (Re)start the clock that switches a timed expression back off. */
  private schedule(
    key: string,
    hotkeyId: string,
    file: string | null,
    seconds: number,
    name: string,
  ): void {
    this.cancelTimer(key);
    const timer = setTimeout(() => {
      if (this.timed.get(key)?.timer !== timer) return;
      this.timed.delete(key);
      // While paused this waits in the queue and goes out once the same model is back.
      this.queue.push({
        key,
        off: true,
        repeatable: Boolean(file),
        label: `switched “${name}” back off`,
        send: async () => {
          if (file) await this.driver.setExpression(file, false);
          else await this.driver.trigger(hotkeyId);
        },
      });
      void this.drain();
    }, seconds * 1000);
    this.timed.set(key, { timer, file, hotkeyId });
  }

  private async drain(): Promise<void> {
    if (this.busy || this._paused) return;
    this.busy = true;
    const gen = this.generation;
    try {
      while (this.queue.length > 0 && gen === this.generation && !this._paused) {
        const job = this.queue.shift();
        if (!job) break;
        try {
          await job.send();
          this.log(job.label);
        } catch (error) {
          const reason = error instanceof Error ? error.message : String(error);
          if (job.off && job.repeatable && this._paused && gen === this.generation) {
            // The connection went while it was on its way: try again once it's back.
            this.queue.unshift(job);
            this.log(
              `Couldn’t switch it back off yet (${reason}); trying again once VTube Studio is back.`,
            );
            continue;
          }
          this.log(`Couldn’t ${job.off ? 'switch it back off' : 'press it'}: ${reason}`);
        }
        if (this.queue.length > 0 && this.spacingMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, this.spacingMs));
        }
      }
    } finally {
      if (gen === this.generation) this.busy = false;
    }
  }

  /**
   * VTube Studio went away for now. Presses still waiting are dropped (they
   * were for a moment that's gone), but timed expressions keep their clocks:
   * a switch-off that comes due meanwhile waits and goes out on resume().
   */
  pause(): void {
    if (this._paused) return;
    this._paused = true;
    this.queue = this.queue.filter((job) => job.off);
  }

  /** The same model is connected again: send what came due meanwhile. */
  resume(): void {
    if (!this._paused) return;
    this._paused = false;
    void this.drain();
  }

  /**
   * The model changed (or was unloaded): forget the queue and the timers
   * (the expressions belong to a model that isn't loaded any more).
   */
  reset(): void {
    this.generation += 1;
    this.busy = false;
    this._paused = false;
    this.queue = [];
    for (const entry of this.timed.values()) clearTimeout(entry.timer);
    this.timed.clear();
    this.lastAt.clear();
  }

  /**
   * The page is closing: switch timed expressions back off straight away
   * (best effort, without waiting), so a refreshed browser source doesn't
   * leave the model with its hair off, then forget everything. That includes
   * switch-offs already due but still waiting (for VTube Studio to come back,
   * or for their turn).
   */
  switchOffNow(): void {
    for (const job of this.queue) {
      if (!job.off) continue;
      try {
        void job.send().catch(() => {});
      } catch {
        // The page is going anyway.
      }
    }
    this.queue = [];
    for (const entry of this.timed.values()) {
      clearTimeout(entry.timer);
      try {
        const sent = entry.file
          ? this.driver.setExpression(entry.file, false)
          : this.driver.trigger(entry.hotkeyId);
        void Promise.resolve(sent).catch(() => {});
      } catch {
        // The page is going anyway.
      }
    }
    this.timed.clear();
    this.reset();
  }
}
