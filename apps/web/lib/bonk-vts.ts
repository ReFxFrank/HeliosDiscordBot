import type { TwitchBonkModelHotkey, TwitchBonkVtsState } from '@refx/shared';
import {
  BONK_FLINCH_PARAMS,
  defaultParamRange,
  type BonkParamRanges,
  type ModelPose,
} from './bonk-aim';
import { parseVtsHotkeys } from './bonk-hotkeys';

/**
 * A small client for the VTube Studio API (a WebSocket on the streamer's own
 * PC, ws://localhost:8001 by default), used by the Bonk overlay.
 *
 * It keeps trying to connect every few seconds, asks the streamer to allow
 * the plugin once (the token is kept in the browser source's storage), then
 * follows the loaded model and where it is. Every request is answered by id,
 * with a timeout (except the Allow popup, which waits for the streamer), so a
 * VTube Studio that stops answering can't hang the overlay. Nothing here
 * throws into the caller except `request` itself.
 */

export const VTS_PLUGIN_NAME = 'Bonk Overlay';
export const VTS_PLUGIN_DEVELOPER = 'ReFx';

const API_NAME = 'VTubeStudioPublicAPI';
const API_VERSION = '1.0';
const TOKEN_STORAGE_KEY = 'refx-bonk:vts-token';
/** Between connection attempts. */
const RETRY_MS = 3_000;
/** A socket that hasn't opened by then is given up on. */
const OPEN_TIMEOUT_MS = 5_000;
const REQUEST_TIMEOUT_MS = 5_000;
/** Another plugin's (or our own earlier) popup is still open: ask again after this. */
const POPUP_BUSY_RETRY_MS = 5_000;
/** Without event subscriptions (older VTube Studio), check the model this often. */
const MODEL_POLL_MS = 2_000;

/** VTube Studio's own error numbers that matter here. */
export const VTS_ERROR = {
  /** The streamer clicked Deny. */
  userDenied: 50,
  /** An authentication popup is already showing. */
  popupOpen: 51,
  /** The request needs a logged-in plugin. */
  needsAuth: 8,
  /** No model is loaded. */
  noModel: 300,
} as const;

/** A request failed: VTube Studio said no (its errorID), or the socket did (negative). */
export class VtsError extends Error {
  constructor(
    readonly errorID: number,
    message: string,
  ) {
    super(message);
    this.name = 'VtsError';
  }
}

export interface VtsModel {
  id: string;
  name: string;
  /** Null until VTube Studio has said where it is. */
  pose: ModelPose | null;
}

export interface VtsCurrentModel {
  loaded: boolean;
  id: string;
  name: string;
  pose: ModelPose | null;
}

export interface VtsParameterValue {
  id: string;
  value: number;
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export interface VtsClientOptions {
  port: number;
  /** State, model or calibration-relevant changes (not every pose update). */
  onChange?: () => void;
  /** Debug logging. */
  log?: (message: string) => void;
  /** Where the token is kept; defaults to localStorage (null: don't keep it). */
  storage?: StorageLike | null;
  /** Hosts tried in turn. */
  hosts?: string[];
  /** For tests and the preview harness. */
  WebSocketImpl?: typeof WebSocket;
}

interface Pending {
  resolve: (data: Record<string, unknown>) => void;
  reject: (error: Error) => void;
  /** None for a request that waits as long as the socket is open. */
  timer: ReturnType<typeof setTimeout> | undefined;
}

const num = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

/** A model position from VTube Studio, or null when it isn't one. */
export function parseVtsPose(raw: unknown): ModelPose | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Record<string, unknown>;
  const positionX = num(value.positionX);
  const positionY = num(value.positionY);
  const rotation = num(value.rotation);
  const size = num(value.size);
  if (positionX === null || positionY === null || rotation === null || size === null) return null;
  return { positionX, positionY, rotation, size };
}

/** The flinch parameters' ranges from an InputParameterListResponse (defaults where missing). */
export function parseVtsRanges(data: Record<string, unknown>): BonkParamRanges {
  const ranges: BonkParamRanges = {};
  for (const id of BONK_FLINCH_PARAMS) ranges[id] = defaultParamRange(id);
  const list = Array.isArray(data.defaultParameters) ? data.defaultParameters : [];
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue;
    const { name, min, max } = entry as Record<string, unknown>;
    if (typeof name !== 'string' || !(name in ranges)) continue;
    const lo = num(min);
    const hi = num(max);
    if (lo === null || hi === null || lo === hi) continue;
    ranges[name] = { min: Math.min(lo, hi), max: Math.max(lo, hi) };
  }
  return ranges;
}

/** One of the loaded model's expressions, as ExpressionStateResponse lists it. */
export interface VtsExpressionState {
  /** "INTERACT - Squeeze.exp3.json". */
  file: string;
  name: string;
  active: boolean;
}

const EXPRESSION_FILE = /\.exp3\.json$/i;

/**
 * The expressions from an ExpressionStateResponse: only entries with an
 * .exp3.json file (that's what switches them), each file once.
 */
export function parseVtsExpressionStates(data: Record<string, unknown>): VtsExpressionState[] {
  const list = Array.isArray(data.expressions) ? data.expressions : [];
  const out: VtsExpressionState[] = [];
  const seen = new Set<string>();
  for (const entry of list) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const { file, name, active } = entry as Record<string, unknown>;
    if (typeof file !== 'string') continue;
    const trimmed = file.trim();
    if (!trimmed || trimmed.length > 300 || !EXPRESSION_FILE.test(trimmed) || seen.has(trimmed)) {
      continue;
    }
    seen.add(trimmed);
    out.push({
      file: trimmed,
      name: typeof name === 'string' ? name.trim().slice(0, 100) : '',
      active: active === true,
    });
  }
  return out;
}

function defaultStorage(): StorageLike | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

export class VtsClient {
  private port: number;
  private readonly hosts: string[];
  private readonly storage: StorageLike | null;
  private readonly onChange: () => void;
  private readonly log: (message: string) => void;
  private readonly WS: typeof WebSocket | undefined;

  private socket: WebSocket | null = null;
  /** Bumped for every socket, so late callbacks from an old one are ignored. */
  private generation = 0;
  private hostIndex = 0;
  /** Hosts tried since the last successful open. */
  private failedHosts = 0;
  private nextId = 0;
  private readonly pending = new Map<string, Pending>();
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private openTimer: ReturnType<typeof setTimeout> | undefined;
  private authTimer: ReturnType<typeof setTimeout> | undefined;
  private modelPoll: ReturnType<typeof setInterval> | undefined;
  private stopped = true;
  /** The streamer clicked Deny: don't pop the dialog up again until asked to. */
  private denied = false;
  private modelSeq = 0;

  private _state: TwitchBonkVtsState = 'connecting';
  private _model: VtsModel | null = null;
  private _ranges: BonkParamRanges = parseVtsRanges({});
  /** The loaded model's hotkeys; null until they've been read (or with no model). */
  private _hotkeys: TwitchBonkModelHotkey[] | null = null;
  private hotkeySeq = 0;

  constructor(options: VtsClientOptions) {
    this.port = options.port;
    this.hosts = options.hosts?.length ? options.hosts : ['localhost', '127.0.0.1'];
    this.storage = options.storage === undefined ? defaultStorage() : options.storage;
    this.onChange = options.onChange ?? (() => {});
    this.log = options.log ?? (() => {});
    this.WS = options.WebSocketImpl ?? (typeof WebSocket !== 'undefined' ? WebSocket : undefined);
  }

  get state(): TwitchBonkVtsState {
    return this._state;
  }

  /** The loaded model, while connected. */
  get model(): VtsModel | null {
    return this._model;
  }

  /** The loaded model's flinch parameter ranges. */
  get ranges(): BonkParamRanges {
    return this._ranges;
  }

  get connected(): boolean {
    return this._state === 'connected';
  }

  /** The loaded model's hotkeys, while connected (null until read). */
  get hotkeys(): TwitchBonkModelHotkey[] | null {
    return this.connected && this._model ? this._hotkeys : null;
  }

  get currentPort(): number {
    return this.port;
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.retryTimer);
    this.drop();
  }

  /** Use another port (the setting changed): reconnect straight away. */
  setPort(port: number): void {
    if (!Number.isInteger(port) || port === this.port) return;
    this.port = port;
    this.log(`VTube Studio port is now ${port}`);
    if (this.stopped) return;
    clearTimeout(this.retryTimer);
    this.drop('connecting');
    this.failedHosts = 0;
    this.connect();
  }

  /** After a Deny: ask the streamer to allow the plugin again. */
  retryAuth(): void {
    if (!this.denied) return;
    this.denied = false;
    const ws = this.socket;
    if (ws && ws.readyState === ws.OPEN) void this.handshake(this.generation);
  }

  // ── Requests ──────────────────────────────────────────────────────────────

  /**
   * Send a request and wait for its answer's data. Rejects with a VtsError.
   * A `timeoutMs` of 0 waits for as long as the socket stays open (closing it
   * rejects every request still waiting).
   */
  request(
    messageType: string,
    data?: Record<string, unknown>,
    timeoutMs = REQUEST_TIMEOUT_MS,
  ): Promise<Record<string, unknown>> {
    const ws = this.socket;
    if (!ws || ws.readyState !== ws.OPEN) {
      return Promise.reject(new VtsError(-1, 'Not connected to VTube Studio.'));
    }
    this.nextId = (this.nextId + 1) % 1_000_000_000;
    const requestID = `bonk-${this.nextId}`;
    return new Promise((resolve, reject) => {
      // Never setTimeout(…, Infinity): that fires straight away.
      const timer =
        timeoutMs > 0 && Number.isFinite(timeoutMs)
          ? setTimeout(() => {
              this.pending.delete(requestID);
              reject(new VtsError(-2, `VTube Studio didn’t answer ${messageType}.`));
            }, timeoutMs)
          : undefined;
      this.pending.set(requestID, { resolve, reject, timer });
      try {
        ws.send(this.envelope(messageType, requestID, data));
      } catch {
        clearTimeout(timer);
        this.pending.delete(requestID);
        reject(new VtsError(-1, 'Couldn’t send to VTube Studio.'));
      }
    });
  }

  /** The loaded model and where it is. */
  async currentModel(): Promise<VtsCurrentModel> {
    const data = await this.request('CurrentModelRequest');
    const loaded = data.modelLoaded === true;
    return {
      loaded,
      id: typeof data.modelID === 'string' ? data.modelID : '',
      name: typeof data.modelName === 'string' ? data.modelName : '',
      pose: loaded ? parseVtsPose(data.modelPosition) : null,
    };
  }

  /** Move the model (absolute values; leave out what shouldn't change). */
  async move(pose: Partial<ModelPose>, timeInSeconds = 0.5): Promise<void> {
    const data: Record<string, unknown> = {
      timeInSeconds: Math.min(Math.max(timeInSeconds, 0), 2),
      valuesAreRelativeToModel: false,
    };
    for (const key of ['positionX', 'positionY', 'rotation', 'size'] as const) {
      const value = pose[key];
      if (typeof value === 'number' && Number.isFinite(value)) data[key] = value;
    }
    await this.request('MoveModelRequest', data);
  }

  /** Press one of the loaded model's hotkeys (by its id; the keybind doesn't matter). */
  async triggerHotkey(hotkeyID: string): Promise<void> {
    await this.request('HotkeyTriggerRequest', { hotkeyID });
  }

  /** Switch an expression on or off by its file ("Hair OFF.exp3.json"). */
  async setExpression(expressionFile: string, active: boolean): Promise<void> {
    await this.request('ExpressionActivationRequest', { expressionFile, active });
  }

  /** The loaded model's expressions and whether each is on (ExpressionStateRequest). */
  async expressionStates(): Promise<VtsExpressionState[]> {
    return parseVtsExpressionStates(await this.request('ExpressionStateRequest', { details: false }));
  }

  /** The files of the loaded model's expressions that are on right now. */
  async activeExpressionFiles(): Promise<string[]> {
    return (await this.expressionStates()).filter((entry) => entry.active).map((entry) => entry.file);
  }

  /**
   * Read the loaded model's hotkeys again (they're read once per model; the
   * streamer may have added one since). Null when that didn't work.
   */
  async refreshHotkeys(): Promise<TwitchBonkModelHotkey[] | null> {
    if (!this.connected || !this._model) return null;
    const gen = this.generation;
    const modelId = this._model.id;
    const seq = ++this.hotkeySeq;
    try {
      const data = await this.request('HotkeysInCurrentModelRequest');
      if (gen !== this.generation || seq !== this.hotkeySeq || this._model?.id !== modelId) {
        return this.hotkeys;
      }
      // A model swapped in meanwhile answers for itself; its list comes with its own refresh.
      if (typeof data.modelID === 'string' && data.modelID && data.modelID !== modelId) {
        return this.hotkeys;
      }
      this.setHotkeys(parseVtsHotkeys(data));
      return this._hotkeys;
    } catch (error) {
      if (gen === this.generation) {
        this.log(`Couldn’t read the model’s hotkeys: ${error instanceof Error ? error.message : ''}`);
      }
      return null;
    }
  }

  private setHotkeys(hotkeys: TwitchBonkModelHotkey[] | null): void {
    const before = this._hotkeys;
    this._hotkeys = hotkeys;
    if (JSON.stringify(before) !== JSON.stringify(hotkeys)) this.onChange();
  }

  /**
   * Add to the model's tracking parameters for this moment. Fire and forget:
   * it has to be sent again within a second or the values lapse.
   */
  inject(values: VtsParameterValue[]): void {
    const ws = this.socket;
    if (!this.connected || !ws || ws.readyState !== ws.OPEN || values.length === 0) return;
    try {
      ws.send(
        this.envelope('InjectParameterDataRequest', 'bonk-inject', {
          faceFound: false,
          mode: 'add',
          parameterValues: values.map((entry) => ({
            id: entry.id,
            value: Number.isFinite(entry.value) ? Math.round(entry.value * 1e4) / 1e4 : 0,
          })),
        }),
      );
    } catch {
      // The socket is going away; the close handler reconnects.
    }
  }

  // ── Connection ────────────────────────────────────────────────────────────

  private envelope(messageType: string, requestID: string, data?: Record<string, unknown>): string {
    return JSON.stringify({
      apiName: API_NAME,
      apiVersion: API_VERSION,
      requestID,
      messageType,
      ...(data ? { data } : {}),
    });
  }

  private setState(state: TwitchBonkVtsState): void {
    if (this._state === state) return;
    this._state = state;
    this.log(`VTube Studio: ${state}`);
    this.onChange();
  }

  /** `hotkeys`: the new model's hotkeys (left out: keep them, unless the model changed). */
  private setModel(model: VtsModel | null, hotkeys?: TwitchBonkModelHotkey[] | null): void {
    const before = this._model;
    this._model = model;
    const swapped = before?.id !== model?.id;
    if (!model) this._hotkeys = null;
    else if (hotkeys !== undefined) this._hotkeys = hotkeys;
    else if (swapped) this._hotkeys = null;
    if (swapped || before?.name !== model?.name || hotkeys !== undefined) this.onChange();
  }

  private connect(): void {
    if (this.stopped || this.socket) return;
    const WS = this.WS;
    if (!WS) {
      this.setState('offline');
      return;
    }
    const host = this.hosts[this.hostIndex % this.hosts.length] ?? 'localhost';
    const gen = ++this.generation;
    let ws: WebSocket;
    try {
      ws = new WS(`ws://${host}:${this.port}`);
    } catch (error) {
      // Some browsers throw straight away when the page's security policy blocks it.
      this.log(`Couldn’t open ws://${host}:${this.port}: ${String(error)}`);
      this.connectFailed();
      return;
    }
    this.socket = ws;
    let opened = false;
    this.openTimer = setTimeout(() => {
      if (gen === this.generation && !opened) ws.close();
    }, OPEN_TIMEOUT_MS);
    ws.onopen = () => {
      if (gen !== this.generation) return;
      opened = true;
      clearTimeout(this.openTimer);
      this.failedHosts = 0;
      this.log(`Connected to ws://${host}:${this.port}`);
      void this.handshake(gen);
    };
    ws.onmessage = (event) => {
      if (gen === this.generation) this.receive(event.data);
    };
    ws.onerror = () => {
      // A close event always follows.
    };
    ws.onclose = () => {
      if (gen !== this.generation) return;
      clearTimeout(this.openTimer);
      this.socket = null;
      this.cleanupSocket();
      if (opened) {
        this.log('VTube Studio closed the connection');
        // VTube Studio restarted (or its API was switched off): it may ask again.
        this.denied = false;
        // Not connected first, then no model: the other way round the overlay
        // would see "connected, model unloaded" for a moment and forget the
        // model actions it still has to switch back off (Hair off).
        this.setState('offline');
        this.setModel(null);
        this.scheduleRetry(RETRY_MS);
      } else {
        this.connectFailed();
      }
    };
  }

  /** This host didn't answer: try the next one now, or wait once all have failed. */
  private connectFailed(): void {
    this.socket = null;
    this.hostIndex = (this.hostIndex + 1) % this.hosts.length;
    this.failedHosts += 1;
    if (this.failedHosts < this.hosts.length) {
      this.scheduleRetry(0);
      return;
    }
    this.failedHosts = 0;
    this.setState('offline');
    this.scheduleRetry(RETRY_MS);
  }

  private scheduleRetry(ms: number): void {
    clearTimeout(this.retryTimer);
    if (this.stopped) return;
    this.retryTimer = setTimeout(() => this.connect(), ms);
  }

  /**
   * Close the socket (if any) without scheduling a reconnect. `next`: the
   * state to be in, set before the model is cleared (see the socket's onclose).
   */
  private drop(next?: TwitchBonkVtsState): void {
    const ws = this.socket;
    this.generation += 1;
    this.socket = null;
    clearTimeout(this.openTimer);
    this.cleanupSocket();
    if (ws) {
      ws.onopen = null;
      ws.onmessage = null;
      ws.onclose = null;
      ws.onerror = null;
      try {
        ws.close();
      } catch {
        // Already closed.
      }
    }
    if (next) this.setState(next);
    this.setModel(null);
  }

  /**
   * The streamer revoked the plugin in VTube Studio's plugin list while it was
   * logged in. The socket stays open and every request fails from then on, so
   * start over on a fresh one: the kept token is refused and a new Allow popup
   * comes up. Stops counting as connected straight away (the bot checks that
   * before it charges for a throw). The wait before reconnecting keeps a VTube
   * Studio that keeps saying this from turning into a tight loop.
   */
  private revoked(): void {
    if (!this.socket) return;
    this.log('VTube Studio revoked the plugin’s access; logging in again');
    this.drop('connecting');
    this.failedHosts = 0;
    this.scheduleRetry(RETRY_MS);
  }

  private cleanupSocket(): void {
    clearTimeout(this.authTimer);
    clearInterval(this.modelPoll);
    this.authTimer = undefined;
    this.modelPoll = undefined;
    for (const [id, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.reject(new VtsError(-1, 'Lost the connection to VTube Studio.'));
      this.pending.delete(id);
    }
  }

  private receive(raw: unknown): void {
    if (typeof raw !== 'string') return;
    let message: Record<string, unknown>;
    try {
      message = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return;
    }
    if (!message || typeof message !== 'object') return;
    const type = typeof message.messageType === 'string' ? message.messageType : '';
    const data =
      message.data && typeof message.data === 'object'
        ? (message.data as Record<string, unknown>)
        : {};
    if (type.endsWith('Event')) {
      this.onEvent(type, data);
      return;
    }
    const id = typeof message.requestID === 'string' ? message.requestID : '';
    if (type === 'APIError' && this._state === 'connected') {
      // Checked before the pending lookup, so the flinch's unanswered injects count too.
      const errorID = num(data.errorID);
      if (errorID === VTS_ERROR.userDenied || errorID === VTS_ERROR.needsAuth) this.revoked();
    }
    const entry = this.pending.get(id);
    if (!entry) return;
    this.pending.delete(id);
    clearTimeout(entry.timer);
    if (type === 'APIError') {
      const errorID = num(data.errorID) ?? -3;
      const text = typeof data.message === 'string' ? data.message : 'VTube Studio refused.';
      entry.reject(new VtsError(errorID, text));
    } else {
      entry.resolve(data);
    }
  }

  // ── Authentication ────────────────────────────────────────────────────────

  private readToken(): string | null {
    try {
      const token = this.storage?.getItem(TOKEN_STORAGE_KEY);
      return token && token.length < 1000 ? token : null;
    } catch {
      return null;
    }
  }

  private writeToken(token: string | null): void {
    try {
      if (token) this.storage?.setItem(TOKEN_STORAGE_KEY, token);
      else this.storage?.removeItem(TOKEN_STORAGE_KEY);
    } catch {
      // Storage is off (private mode, or OBS without a profile): ask again next time.
    }
  }

  private async authenticate(token: string): Promise<boolean> {
    const data = await this.request('AuthenticationRequest', {
      pluginName: VTS_PLUGIN_NAME,
      pluginDeveloper: VTS_PLUGIN_DEVELOPER,
      authenticationToken: token,
    });
    return data.authenticated === true;
  }

  /** Log in with the kept token, or ask the streamer to allow the plugin. */
  private async handshake(gen: number): Promise<void> {
    clearTimeout(this.authTimer);
    const current = () => gen === this.generation && !this.stopped;
    try {
      let token = this.readToken();
      if (token && !(await this.authenticate(token))) {
        // Revoked in VTube Studio's plugin list (or from another install).
        this.writeToken(null);
        token = null;
      }
      if (!current()) return;
      if (!token) {
        if (this.denied) {
          this.setState('denied');
          return;
        }
        this.setState('authorizing');
        let fresh: string | null = null;
        try {
          // No timeout: the popup stays up until the streamer clicks Allow or Deny,
          // and VTube Studio answers this request's id when they do.
          const data = await this.request(
            'AuthenticationTokenRequest',
            { pluginName: VTS_PLUGIN_NAME, pluginDeveloper: VTS_PLUGIN_DEVELOPER },
            0,
          );
          fresh = typeof data.authenticationToken === 'string' ? data.authenticationToken : null;
        } catch (error) {
          if (!current()) return;
          if (error instanceof VtsError && error.errorID === VTS_ERROR.userDenied) {
            this.denied = true;
            this.setState('denied');
            return;
          }
          if (error instanceof VtsError && error.errorID === VTS_ERROR.popupOpen) {
            // Another plugin's popup is up: ask again shortly.
            this.authTimer = setTimeout(() => void this.handshake(gen), POPUP_BUSY_RETRY_MS);
            return;
          }
          throw error;
        }
        if (!current()) return;
        if (!fresh || !(await this.authenticate(fresh))) {
          throw new VtsError(-4, 'VTube Studio didn’t accept its own token.');
        }
        this.writeToken(fresh);
      }
      if (!current()) return;
      this.setState('connected');
      await this.afterAuth(gen);
    } catch (error) {
      if (!current()) return;
      this.log(`VTube Studio login failed: ${error instanceof Error ? error.message : String(error)}`);
      // Start over on a fresh socket.
      this.socket?.close();
    }
  }

  // ── Model tracking ────────────────────────────────────────────────────────

  private async afterAuth(gen: number): Promise<void> {
    let subscribed = true;
    for (const eventName of ['ModelLoadedEvent', 'ModelMovedEvent']) {
      try {
        await this.request('EventSubscriptionRequest', { eventName, subscribe: true, config: {} });
      } catch (error) {
        if (gen !== this.generation) return;
        subscribed = false;
        this.log(`Couldn’t subscribe to ${eventName}: ${error instanceof Error ? error.message : ''}`);
      }
    }
    if (gen !== this.generation) return;
    if (!subscribed) {
      // Older VTube Studio: look every couple of seconds instead.
      clearInterval(this.modelPoll);
      this.modelPoll = setInterval(() => void this.refreshModel(gen), MODEL_POLL_MS);
    }
    await this.refreshModel(gen);
  }

  /** Ask which model is loaded and where (and its parameter ranges when it changed). */
  private async refreshModel(gen: number): Promise<void> {
    const seq = ++this.modelSeq;
    try {
      const current = await this.currentModel();
      if (gen !== this.generation || seq !== this.modelSeq) return;
      if (!current.loaded || !current.id) {
        this.setModel(null);
        return;
      }
      const changed = this._model?.id !== current.id;
      let hotkeys: TwitchBonkModelHotkey[] | null | undefined;
      if (changed) {
        this._ranges = parseVtsRanges({});
        try {
          // Read once per model; it's a big answer.
          const data = await this.request('InputParameterListRequest');
          if (gen === this.generation && seq === this.modelSeq) this._ranges = parseVtsRanges(data);
        } catch {
          // Keep the defaults.
        }
        if (gen !== this.generation || seq !== this.modelSeq) return;
        // Its hotkeys too (for model actions and the dashboard's list).
        hotkeys = null;
        this.hotkeySeq += 1;
        try {
          hotkeys = parseVtsHotkeys(await this.request('HotkeysInCurrentModelRequest'));
        } catch (error) {
          this.log(`Couldn’t read the model’s hotkeys: ${error instanceof Error ? error.message : ''}`);
        }
        if (gen !== this.generation || seq !== this.modelSeq) return;
      }
      this.setModel({ id: current.id, name: current.name, pose: current.pose }, hotkeys);
    } catch (error) {
      if (gen === this.generation) {
        this.log(`Couldn’t read the model: ${error instanceof Error ? error.message : ''}`);
      }
    }
  }

  private onEvent(type: string, data: Record<string, unknown>): void {
    const gen = this.generation;
    if (type === 'ModelLoadedEvent') {
      if (data.modelLoaded === true) void this.refreshModel(gen);
      else {
        this.modelSeq += 1;
        this.setModel(null);
      }
      return;
    }
    if (type === 'ModelMovedEvent') {
      const id = typeof data.modelID === 'string' ? data.modelID : '';
      const pose = parseVtsPose(data.modelPosition);
      if (this._model && id === this._model.id) {
        if (pose) this._model = { ...this._model, pose };
      } else if (id) {
        void this.refreshModel(gen);
      }
    }
  }
}
