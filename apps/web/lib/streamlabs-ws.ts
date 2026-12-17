import {
  DECK_OBS_INPUTS_MAX,
  DECK_OBS_ITEMS_MAX,
  DECK_OBS_SCENES_MAX,
  STREAMLABS_DEFAULT_PORT,
  type DeckObsCommand,
  type DeckObsInput,
  type DeckObsState,
  type DeckObsStatus,
  type DeckStreamMode,
} from '@refx/shared';
import { obsSourceTarget, type ObsSocket } from './obs-ws';

/**
 * A small client for Streamlabs Desktop's Remote Control API, for the Frog
 * Deck. Streamlabs Desktop is built on OBS but has no OBS WebSocket server,
 * so a streamer who uses it can't use ObsClient: the Bonk overlay (a browser
 * source in Streamlabs) talks to this API instead, on the same PC.
 *
 * The API is JSON-RPC 2.0 over SockJS on port 59650. The overlay's
 * Content-Security-Policy only lets it open ws:// sockets to 127.0.0.1 and
 * localhost (no XHR polling to other ports), so instead of the SockJS library
 * this speaks SockJS's WebSocket transport directly: a few one-letter frames
 * around JSON. The API token comes from the overlay link's #fragment and
 * never leaves this page.
 *
 * Buttons store scene, audio and source names (as for OBS), so the client
 * looks up Streamlabs' ids by name when a button is pressed. Streamlabs has
 * no way to play or pause a media source from outside, so media buttons are
 * answered, not sent.
 *
 * The frames, messages and stream planning are pure functions (tested
 * without a socket); StreamlabsClient wires them to a WebSocket and has the
 * same surface the overlay uses on ObsClient. Plain TypeScript, no Next or
 * React imports.
 */

// ── SockJS frames ───────────────────────────────────────────────────────────

/**
 * A SockJS WebSocket address: the server and session parts are random, as
 * the SockJS client makes them (the server only needs them to look right).
 */
export function sockJsUrl(
  host: string,
  port: number = STREAMLABS_DEFAULT_PORT,
  random: () => number = Math.random,
): string {
  const server = String(Math.floor(random() * 1000) % 1000).padStart(3, '0');
  const letters = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let session = '';
  for (let i = 0; i < 8; i += 1) session += letters[Math.floor(random() * letters.length) % 36];
  return `ws://${host}:${port}/api/${server}/${session}/websocket`;
}

export type SockJsFrame =
  | { type: 'open' }
  | { type: 'heartbeat' }
  /** Each message already read from its JSON text (ones that aren't JSON are left out). */
  | { type: 'messages'; messages: unknown[] }
  | { type: 'close'; code: number; reason: string };

function parseJson(text: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false };
  }
}

/** A message inside a frame is JSON text itself. */
function readInner(entry: unknown): { ok: true; value: unknown } | { ok: false } {
  return typeof entry === 'string' ? parseJson(entry) : { ok: false };
}

/**
 * One SockJS frame: "o" (open), "h" (heartbeat), "a[…]" (messages), "m…"
 * (one message, from older servers) or "c[code, reason]" (closing). Null
 * when it isn't one.
 */
export function parseSockJsFrame(raw: unknown): SockJsFrame | null {
  if (typeof raw !== 'string' || !raw) return null;
  const kind = raw[0];
  const rest = raw.slice(1);
  switch (kind) {
    case 'o':
      return { type: 'open' };
    case 'h':
      return { type: 'heartbeat' };
    case 'a': {
      const list = parseJson(rest);
      if (!list.ok || !Array.isArray(list.value)) return null;
      const messages: unknown[] = [];
      for (const entry of list.value) {
        const message = readInner(entry);
        if (message.ok) messages.push(message.value);
      }
      return { type: 'messages', messages };
    }
    case 'm': {
      const one = parseJson(rest);
      if (!one.ok) return null;
      const message = readInner(one.value);
      return { type: 'messages', messages: message.ok ? [message.value] : [] };
    }
    case 'c': {
      const close = parseJson(rest);
      const [code, reason] = close.ok && Array.isArray(close.value) ? close.value : [];
      return {
        type: 'close',
        code: typeof code === 'number' ? code : 1000,
        reason: typeof reason === 'string' ? reason : '',
      };
    }
    default:
      return null;
  }
}

/** What the client sends: a JSON array holding the message's JSON text. */
export const encodeSockJs = (message: unknown): string => JSON.stringify([JSON.stringify(message)]);

// ── JSON-RPC ────────────────────────────────────────────────────────────────

export interface SlobsRequest {
  jsonrpc: '2.0';
  id: number;
  method: string;
  params: { resource: string; args: unknown[] };
}

/** Call `method` on `resource` (a service like "ScenesService", or an object's resourceId). */
export const slobsRequest = (
  id: number,
  resource: string,
  method: string,
  args: unknown[] = [],
): SlobsRequest => ({ jsonrpc: '2.0', id, method, params: { resource, args } });

export type SlobsMessage =
  | { kind: 'result'; id: number; result: unknown }
  | { kind: 'error'; id: number | null; message: string }
  /** Something an earlier subscription asked to hear about. */
  | { kind: 'event'; resourceId: string; data: unknown }
  /**
   * How a method that works in the background (like toggleStreaming) ended:
   * its first answer was only a promise (see slobsPromiseId).
   */
  | { kind: 'promise'; resourceId: string; rejected: boolean; data: unknown };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/**
 * A method that returns a Promise inside Streamlabs (toggleStreaming does)
 * answers straight away with {_type:'SUBSCRIPTION', emitter:'PROMISE',
 * resourceId}; how it really went comes later as a PROMISE event with that
 * resourceId. The resourceId to wait on, or null when the answer is the result.
 */
export function slobsPromiseId(result: unknown): string | null {
  return isRecord(result) &&
    result._type === 'SUBSCRIPTION' &&
    result.emitter === 'PROMISE' &&
    typeof result.resourceId === 'string'
    ? result.resourceId
    : null;
}

/** Why a rejected promise was rejected, as far as Streamlabs says. */
export function slobsRejectionReason(data: unknown): string {
  if (typeof data === 'string') return data.trim();
  if (isRecord(data) && typeof data.message === 'string') return data.message.trim();
  return '';
}

/** A message from Streamlabs, read defensively; null when it isn't one the deck uses. */
export function readSlobsMessage(value: unknown): SlobsMessage | null {
  if (!isRecord(value)) return null;
  const id = typeof value.id === 'number' ? value.id : null;
  const result = value.result;
  if (isRecord(result) && result._type === 'EVENT' && typeof result.resourceId === 'string') {
    if (result.emitter === 'PROMISE') {
      return {
        kind: 'promise',
        resourceId: result.resourceId,
        rejected: result.isRejected === true,
        data: result.data,
      };
    }
    return { kind: 'event', resourceId: result.resourceId, data: result.data };
  }
  if (isRecord(value.error)) {
    const message = typeof value.error.message === 'string' ? value.error.message.trim() : '';
    return { kind: 'error', id, message };
  }
  if (id !== null && 'result' in value) return { kind: 'result', id, result };
  return null;
}

/**
 * The events the deck listens to, as [service, event]: asking a service for
 * one of its events by name subscribes to it.
 */
export const SLOBS_EVENTS = [
  ['ScenesService', 'sceneSwitched'],
  ['ScenesService', 'sceneAdded'],
  ['ScenesService', 'sceneRemoved'],
  ['ScenesService', 'itemAdded'],
  ['ScenesService', 'itemRemoved'],
  ['ScenesService', 'itemUpdated'],
  ['SourcesService', 'sourceAdded'],
  ['SourcesService', 'sourceRemoved'],
  ['SourcesService', 'sourceUpdated'],
  ['StreamingService', 'streamingStatusChange'],
] as const;

// ── Going live and ending the stream ────────────────────────────────────────

/**
 * Streamlabs has a single "toggle streaming", no start or stop. So a Go Live
 * button only toggles from offline and an End Stream button only while live
 * (or starting, or reconnecting): pressed twice, or when the dashboard's view
 * was out of date, it must never do the opposite of what it says.
 */
export function slobsStreamPlan(
  mode: DeckStreamMode,
  status: unknown,
): { toggle: true } | { toggle: false; message: string } {
  if (mode === 'start') {
    if (status === 'offline') return { toggle: true };
    if (status === 'ending')
      return { toggle: false, message: 'The stream is still ending. Try again in a moment.' };
    if (status === 'live' || status === 'starting' || status === 'reconnecting')
      return { toggle: false, message: 'You’re already live.' };
    return { toggle: false, message: 'Streamlabs didn’t say whether you’re live. Try again.' };
  }
  if (status === 'live' || status === 'starting' || status === 'reconnecting')
    return { toggle: true };
  if (status === 'ending') return { toggle: false, message: 'The stream is already ending.' };
  return { toggle: false, message: 'You’re not live right now.' };
}

/** Whether the deck shows "Live" for this streaming status. */
export const slobsStreaming = (status: unknown): boolean =>
  status === 'live' || status === 'starting' || status === 'reconnecting';

// ── Reading Streamlabs' answers ─────────────────────────────────────────────

export interface SlobsScene {
  id: string;
  name: string;
  resourceId: string;
}
export interface SlobsAudio {
  sourceId: string;
  name: string;
  muted: boolean;
  resourceId: string | null;
}
export interface SlobsItem {
  sceneId: string;
  scene: string;
  sceneItemId: string;
  source: string;
  visible: boolean;
  resourceId: string;
}

/** Streamlabs names its objects' resources like this when an answer leaves the name out. */
const resourceName = (kind: string, ids: string[]) => `${kind}${JSON.stringify(ids)}`;

export function readSlobsScenes(value: unknown): SlobsScene[] {
  if (!Array.isArray(value)) return [];
  const scenes: SlobsScene[] = [];
  for (const entry of value) {
    if (!isRecord(entry) || typeof entry.id !== 'string' || typeof entry.name !== 'string')
      continue;
    scenes.push({
      id: entry.id,
      name: entry.name,
      resourceId:
        typeof entry.resourceId === 'string' ? entry.resourceId : resourceName('Scene', [entry.id]),
    });
  }
  return scenes;
}

export function readSlobsAudio(value: unknown): SlobsAudio[] {
  if (!Array.isArray(value)) return [];
  const sources: SlobsAudio[] = [];
  for (const entry of value) {
    if (!isRecord(entry) || typeof entry.sourceId !== 'string' || typeof entry.name !== 'string')
      continue;
    sources.push({
      sourceId: entry.sourceId,
      name: entry.name,
      muted: entry.muted === true,
      resourceId: typeof entry.resourceId === 'string' ? entry.resourceId : null,
    });
  }
  return sources;
}

/** A scene's items (folders left out), from getItems or the scene's own node list. */
export function readSlobsItems(scene: SlobsScene, value: unknown): SlobsItem[] {
  if (!Array.isArray(value)) return [];
  const items: SlobsItem[] = [];
  for (const entry of value) {
    if (!isRecord(entry) || entry.sceneNodeType === 'folder') continue;
    if (typeof entry.sceneItemId !== 'string' || typeof entry.name !== 'string') continue;
    const sourceId = typeof entry.sourceId === 'string' ? entry.sourceId : '';
    items.push({
      sceneId: scene.id,
      scene: scene.name,
      sceneItemId: entry.sceneItemId,
      source: entry.name,
      visible: entry.visible === true,
      resourceId:
        typeof entry.resourceId === 'string'
          ? entry.resourceId
          : resourceName('SceneItem', [scene.id, entry.sceneItemId, sourceId]),
    });
  }
  return items;
}

// ── The client ──────────────────────────────────────────────────────────────

/** How long a request may take before it counts as failed. */
const REQUEST_TIMEOUT_MS = 5_000;
/**
 * Going live or ending the stream answers only once Streamlabs has done it
 * (going live can take a while: it checks settings and connects first).
 */
const STREAM_TIMEOUT_MS = 30_000;
/** Promise outcomes that came before their promise's first answer are kept this many at most. */
const EARLY_OUTCOMES_MAX = 20;
/** How long a socket may take to open before the next address is tried. */
const OPEN_TIMEOUT_MS = 5_000;
/**
 * Everything is read again this often. Events keep it current in between,
 * but Streamlabs' events are less complete than OBS's (a mute is a "source
 * updated"), so the deck doesn't lean on them alone.
 */
const FULL_REFRESH_MS = 5_000;
/** A burst of structural events (scenes added, sources renamed…) is read once, after this. */
const REFRESH_DEBOUNCE_MS = 400;
const RETRY_MIN_MS = 2_000;
const RETRY_MAX_MS = 15_000;
/** A wrong token is tried again this rarely (it may be fixed in Streamlabs to match). */
const AUTH_RETRY_MS = 30_000;
/** Streamlabs listens on 127.0.0.1; localhost too, as the VTube Studio client does. */
const DEFAULT_HOSTS = ['127.0.0.1', 'localhost'];

/** The WebSocket the client needs: the same minimal one ObsClient uses. */
export type StreamlabsSocket = ObsSocket;

export class SlobsRequestError extends Error {
  constructor(readonly reason: string) {
    super(reason || 'Streamlabs request failed');
    this.name = 'SlobsRequestError';
  }
}

/** Streamlabs didn't answer in time (or, for a promise, didn't say how it went). */
export class SlobsTimeoutError extends Error {
  constructor() {
    super('Streamlabs didn’t answer');
    this.name = 'SlobsTimeoutError';
  }
}

interface Pending {
  resolve: (result: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export interface StreamlabsClientOptions {
  token: string;
  port?: number;
  /** Tried in turn until one opens. */
  hosts?: string[];
  onChange?: () => void;
  log?: (message: string) => void;
  /** Opens the socket (the browser's WebSocket unless a test passes its own). */
  connect?: (url: string) => StreamlabsSocket;
}

export type DeckRunResult = { ok: boolean; message: string };

export class StreamlabsClient {
  readonly app = 'streamlabs' as const;
  state: DeckObsState = 'connecting';
  private socket: StreamlabsSocket | null = null;
  private stopped = true;
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  /** Handlers for the events subscribed to, by the resourceId Streamlabs gave each. */
  private readonly events = new Map<string, (data: unknown) => void>();
  /** Requests answered with a promise, waiting for its outcome, by the promise's resourceId. */
  private readonly promises = new Map<string, Pending>();
  /** Promise outcomes that came before the answer naming them (kept briefly, in case). */
  private readonly earlyOutcomes = new Map<string, { rejected: boolean; data: unknown }>();
  /**
   * Bumped whenever a press or an event changes what the deck shows, so a
   * full read that started before it doesn't put the old state back.
   */
  private version = 0;
  private retryMs = RETRY_MIN_MS;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private openTimer: ReturnType<typeof setTimeout> | undefined;
  private refreshTimer: ReturnType<typeof setTimeout> | undefined;
  private fullTimer: ReturnType<typeof setInterval> | undefined;
  private refreshing: Promise<void> | null = null;
  private refreshAgain = false;
  private readonly hosts: string[];
  private hostIndex = 0;
  private failedHosts = 0;
  /** The socket in use said hello (SockJS's "o"): a close is then a lost connection, not a wrong address. */
  private opened = false;
  /** The socket in use is being closed because the token was turned down. */
  private authFailed = false;

  private scenes: SlobsScene[] = [];
  private activeSceneId: string | null = null;
  private audio: SlobsAudio[] = [];
  private items: SlobsItem[] = [];
  private streamingStatus: unknown = null;

  constructor(private readonly options: StreamlabsClientOptions) {
    this.hosts = options.hosts?.length ? options.hosts : DEFAULT_HOSTS;
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.open();
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.retryTimer);
    clearTimeout(this.openTimer);
    clearTimeout(this.refreshTimer);
    clearInterval(this.fullTimer);
    this.failPending(new Error('Closed'));
    this.events.clear();
    const socket = this.socket;
    this.socket = null;
    try {
      socket?.close(1000, 'bye');
    } catch {
      // Already closed.
    }
  }

  get connected(): boolean {
    return this.state === 'connected';
  }

  /**
   * What Streamlabs looks like right now, in the deck's OBS shape. Never the
   * token. Media is always empty (Streamlabs can't control it), and a source
   * in a scene gets its place in the list as its id: Streamlabs' own ids are
   * text, and the deck only matches sources by name anyway.
   */
  status(): Omit<DeckObsStatus, 'results'> {
    const connected = this.connected;
    const scene = this.scenes.find((entry) => entry.id === this.activeSceneId);
    return {
      app: 'streamlabs',
      state: this.state,
      scene: connected ? (scene?.name ?? null) : null,
      scenes: connected ? this.scenes.map((entry) => entry.name) : [],
      inputs: connected
        ? this.audio.map((entry): DeckObsInput => ({ name: entry.name, muted: entry.muted }))
        : [],
      media: [],
      items: connected
        ? this.items.map((item, index) => ({
            scene: item.scene,
            source: item.source,
            id: index,
            enabled: item.visible,
          }))
        : [],
      streaming: connected && slobsStreaming(this.streamingStatus),
    };
  }

  private log(message: string): void {
    this.options.log?.(message);
  }

  private changed(): void {
    this.options.onChange?.();
  }

  /** A press changed what the deck shows (so an older full read mustn't undo it). */
  private pressed(): void {
    this.version += 1;
    this.changed();
  }

  private setState(state: DeckObsState): void {
    if (this.state === state) return;
    this.state = state;
    this.log(`Streamlabs: ${state}`);
    this.changed();
  }

  private open(): void {
    if (this.stopped || this.socket) return;
    const host = this.hosts[this.hostIndex % this.hosts.length] ?? DEFAULT_HOSTS[0]!;
    const url = sockJsUrl(host, this.options.port ?? STREAMLABS_DEFAULT_PORT);
    let socket: StreamlabsSocket;
    try {
      socket = this.options.connect
        ? this.options.connect(url)
        : (new WebSocket(url) as unknown as StreamlabsSocket);
    } catch {
      // Some browsers throw straight away when the page's security policy blocks it.
      this.opened = false;
      this.closed(null, 1006);
      return;
    }
    this.socket = socket;
    this.opened = false;
    this.authFailed = false;
    if (this.state !== 'auth-failed') this.setState('connecting');
    clearTimeout(this.openTimer);
    this.openTimer = setTimeout(() => {
      if (socket === this.socket && !this.opened) this.drop(socket, 1006);
    }, OPEN_TIMEOUT_MS);
    socket.onmessage = (event) => this.onMessage(socket, event.data);
    socket.onclose = (event) => {
      if (socket === this.socket) this.closed(socket, event.code);
    };
    socket.onerror = () => {
      // onclose follows.
    };
  }

  /** Close this socket ourselves and carry on as if it had closed. */
  private drop(socket: StreamlabsSocket, code: number): void {
    if (socket !== this.socket) return;
    this.closed(socket, code);
    try {
      socket.close(1000, 'bye');
    } catch {
      // Already closed.
    }
  }

  private retry(ms: number): void {
    clearTimeout(this.retryTimer);
    if (this.stopped) return;
    this.retryTimer = setTimeout(() => this.open(), ms);
  }

  /** The socket closed (or never opened): try again, the next address first if it never opened. */
  private closed(socket: StreamlabsSocket | null, code: number): void {
    if (socket !== this.socket) return;
    this.socket = null;
    clearTimeout(this.openTimer);
    clearInterval(this.fullTimer);
    clearTimeout(this.refreshTimer);
    this.failPending(new Error('Streamlabs closed the connection'));
    this.events.clear();
    if (this.stopped) return;
    this.log(`Streamlabs: closed (${code})`);
    if (this.authFailed) {
      this.authFailed = false;
      this.setState('auth-failed');
      this.retry(AUTH_RETRY_MS);
      return;
    }
    if (!this.opened) {
      this.hostIndex = (this.hostIndex + 1) % this.hosts.length;
      this.failedHosts += 1;
      if (this.failedHosts < this.hosts.length) {
        this.retry(0);
        return;
      }
      this.failedHosts = 0;
    }
    this.opened = false;
    this.setState('unreachable');
    this.retry(this.retryMs);
    this.retryMs = Math.min(this.retryMs * 2, RETRY_MAX_MS);
  }

  private failPending(error: Error): void {
    for (const entry of [...this.pending.values(), ...this.promises.values()]) {
      clearTimeout(entry.timer);
      entry.reject(error);
    }
    this.pending.clear();
    this.promises.clear();
    this.earlyOutcomes.clear();
  }

  private onMessage(socket: StreamlabsSocket, raw: unknown): void {
    if (socket !== this.socket) return;
    const frame = parseSockJsFrame(raw);
    if (!frame) return;
    switch (frame.type) {
      case 'open':
        this.opened = true;
        this.failedHosts = 0;
        clearTimeout(this.openTimer);
        void this.signIn(socket);
        return;
      case 'heartbeat':
        return;
      case 'close':
        this.drop(socket, frame.code);
        return;
      case 'messages':
        for (const value of frame.messages) this.onRpc(value);
        return;
    }
  }

  private onRpc(value: unknown): void {
    const message = readSlobsMessage(value);
    if (!message) return;
    if (message.kind === 'event') {
      this.events.get(message.resourceId)?.(message.data);
      return;
    }
    if (message.kind === 'promise') {
      const waiting = this.promises.get(message.resourceId);
      if (!waiting) {
        // Its first answer hasn't come yet (or nobody's waiting any more).
        if (this.earlyOutcomes.size >= EARLY_OUTCOMES_MAX) this.earlyOutcomes.clear();
        this.earlyOutcomes.set(message.resourceId, message);
        return;
      }
      this.promises.delete(message.resourceId);
      this.settlePromise(waiting, message);
      return;
    }
    if (message.id === null) return;
    const entry = this.pending.get(message.id);
    if (!entry) return;
    this.pending.delete(message.id);
    if (message.kind === 'error') {
      clearTimeout(entry.timer);
      entry.reject(new SlobsRequestError(message.message));
      return;
    }
    const promiseId = slobsPromiseId(message.result);
    if (promiseId === null) {
      clearTimeout(entry.timer);
      entry.resolve(message.result);
      return;
    }
    // Only a promise so far: wait for how it went, within the same time limit.
    const early = this.earlyOutcomes.get(promiseId);
    if (early) {
      this.earlyOutcomes.delete(promiseId);
      this.settlePromise(entry, early);
      return;
    }
    this.promises.set(promiseId, entry);
  }

  private settlePromise(entry: Pending, outcome: { rejected: boolean; data: unknown }): void {
    clearTimeout(entry.timer);
    if (outcome.rejected) entry.reject(new SlobsRequestError(slobsRejectionReason(outcome.data)));
    else entry.resolve(outcome.data);
  }

  /** The first request on a socket: the API token. Turned down means a wrong token. */
  private async signIn(socket: StreamlabsSocket): Promise<void> {
    try {
      await this.call(socket, 'TcpServerService', 'auth', [this.options.token]);
    } catch (error) {
      if (socket !== this.socket) return;
      if (error instanceof SlobsRequestError) {
        this.log('Streamlabs: the API token was turned down');
        this.authFailed = true;
      }
      this.drop(socket, 1000);
      return;
    }
    if (socket !== this.socket) return;
    this.retryMs = RETRY_MIN_MS;
    this.setState('connected');
    clearInterval(this.fullTimer);
    this.fullTimer = setInterval(() => void this.refresh(), FULL_REFRESH_MS);
    void this.subscribe(socket);
    void this.refresh();
  }

  private call(
    socket: StreamlabsSocket,
    resource: string,
    method: string,
    args: unknown[] = [],
    timeoutMs = REQUEST_TIMEOUT_MS,
  ): Promise<unknown> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const entry: Pending = {
        resolve,
        reject,
        timer: setTimeout(() => {
          this.pending.delete(id);
          for (const [promiseId, waiting] of this.promises) {
            if (waiting === entry) this.promises.delete(promiseId);
          }
          reject(new SlobsTimeoutError());
        }, timeoutMs),
      };
      const timer = entry.timer;
      this.pending.set(id, entry);
      try {
        socket.send(encodeSockJs(slobsRequest(id, resource, method, args)));
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error instanceof Error ? error : new Error('Couldn’t reach Streamlabs'));
      }
    });
  }

  /** Send one request once signed in; rejects with a SlobsRequestError when Streamlabs says no. */
  request(
    resource: string,
    method: string,
    args: unknown[] = [],
    timeoutMs = REQUEST_TIMEOUT_MS,
  ): Promise<unknown> {
    const socket = this.socket;
    if (!socket || !this.connected) return Promise.reject(new Error('Streamlabs isn’t connected'));
    return this.call(socket, resource, method, args, timeoutMs);
  }

  // ── Events ────────────────────────────────────────────────────────────────

  private async subscribe(socket: StreamlabsSocket): Promise<void> {
    await Promise.all(
      SLOBS_EVENTS.map(async ([service, event]) => {
        try {
          const answer = await this.request(service, event);
          if (socket !== this.socket) return;
          const resourceId =
            isRecord(answer) && typeof answer.resourceId === 'string'
              ? answer.resourceId
              : `${service}.${event}`;
          this.events.set(resourceId, (data) => this.onEvent(event, data));
        } catch {
          // The regular refresh keeps the deck right without it.
        }
      }),
    );
  }

  private onEvent(event: (typeof SLOBS_EVENTS)[number][1], data: unknown): void {
    this.version += 1;
    const record = isRecord(data) ? data : {};
    switch (event) {
      case 'sceneSwitched':
        if (typeof record.id === 'string') this.activeSceneId = record.id;
        if (!this.scenes.some((scene) => scene.id === record.id)) this.refreshSoon();
        this.changed();
        return;
      case 'streamingStatusChange':
        this.streamingStatus = data;
        this.changed();
        return;
      case 'sourceUpdated': {
        // A mute shows up as the source changing.
        const source = this.audio.find((entry) => entry.sourceId === record.sourceId);
        if (!source) {
          if (typeof record.muted === 'boolean') this.refreshSoon();
          return;
        }
        if (typeof record.muted === 'boolean') source.muted = record.muted;
        if (typeof record.name === 'string' && record.name !== source.name) this.refreshSoon();
        this.changed();
        return;
      }
      case 'itemUpdated': {
        const matches = this.items.filter((item) => item.sceneItemId === record.sceneItemId);
        if (matches.length === 0) {
          this.refreshSoon();
          return;
        }
        for (const item of matches) {
          if (typeof record.visible === 'boolean') item.visible = record.visible;
          if (typeof record.name === 'string' && record.name !== item.source) this.refreshSoon();
        }
        this.changed();
        return;
      }
      default:
        this.refreshSoon();
    }
  }

  private refreshSoon(): void {
    clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => void this.refresh(), REFRESH_DEBOUNCE_MS);
  }

  // ── Reading everything ────────────────────────────────────────────────────

  /** Read everything the deck shows (scenes, audio sources, sources in scenes, live). */
  refresh(): Promise<void> {
    if (this.refreshing) {
      this.refreshAgain = true;
      return this.refreshing;
    }
    this.refreshing = this.readAll()
      .catch((error: unknown) => this.log(`Streamlabs: refresh failed: ${String(error)}`))
      .finally(() => {
        this.refreshing = null;
        if (this.refreshAgain && this.connected) {
          this.refreshAgain = false;
          void this.refresh();
        }
      });
    return this.refreshing;
  }

  private async readActiveSceneId(): Promise<string | null> {
    const id = await this.request('ScenesService', 'activeSceneId').catch(() => null);
    if (typeof id === 'string') return id;
    const scene = await this.request('ScenesService', 'activeScene').catch(() => null);
    return isRecord(scene) && typeof scene.id === 'string' ? scene.id : null;
  }

  private async readItems(scene: SlobsScene, nodes?: unknown): Promise<SlobsItem[]> {
    // getScenes may already carry each scene's nodes; otherwise ask the scene.
    if (Array.isArray(nodes)) return readSlobsItems(scene, nodes);
    return readSlobsItems(scene, await this.request(scene.resourceId, 'getItems'));
  }

  private async readAll(): Promise<void> {
    const version = this.version;
    const [rawScenes, activeSceneId, audio, stream] = await Promise.all([
      this.request('ScenesService', 'getScenes'),
      this.readActiveSceneId(),
      this.request('AudioService', 'getSources').catch(() => null),
      this.request('StreamingService', 'getModel').catch(() => null),
    ]);
    const list = Array.isArray(rawScenes) ? rawScenes : [];
    const scenes = readSlobsScenes(list).slice(0, DECK_OBS_SCENES_MAX);
    const nodesById = new Map<string, unknown>();
    for (const entry of list) {
      if (isRecord(entry) && typeof entry.id === 'string') nodesById.set(entry.id, entry.nodes);
    }
    const perScene = await Promise.all(
      scenes.map((scene) => this.readItems(scene, nodesById.get(scene.id)).catch(() => [])),
    );
    if (version !== this.version) {
      // A press or an event changed things while this was reading: what it read may be
      // older than that, so read again shortly rather than put the old state back.
      this.refreshSoon();
      return;
    }
    this.scenes = scenes;
    if (activeSceneId) this.activeSceneId = activeSceneId;
    if (audio !== null) this.audio = readSlobsAudio(audio).slice(0, DECK_OBS_INPUTS_MAX);
    this.items = perScene.flat().slice(0, DECK_OBS_ITEMS_MAX);
    if (isRecord(stream) && typeof stream.streamingStatus === 'string')
      this.streamingStatus = stream.streamingStatus;
    this.changed();
  }

  /** A scene by name: from the last read, or read again in case it's new. */
  private async sceneNamed(name: string): Promise<SlobsScene | null> {
    const cached = this.scenes.find((scene) => scene.name === name);
    if (cached) return cached;
    const scenes = readSlobsScenes(await this.request('ScenesService', 'getScenes'));
    return scenes.find((scene) => scene.name === name) ?? null;
  }

  // ── Pressing buttons ──────────────────────────────────────────────────────

  /**
   * Carry out a deck command. Never throws: the answer is what the deck's
   * toast says.
   */
  async run(command: DeckObsCommand): Promise<DeckRunResult> {
    if (command.type === 'media') {
      return { ok: false, message: 'Streamlabs Desktop can’t control media from outside.' };
    }
    if (!this.connected) {
      return {
        ok: false,
        message:
          this.state === 'auth-failed'
            ? 'Streamlabs turned the overlay’s API token down. Copy the overlay link from the Frog Deck page again.'
            : 'The overlay can’t reach Streamlabs. Is Streamlabs Desktop open?',
      };
    }
    try {
      switch (command.type) {
        case 'scene':
          return await this.runScene(command.scene);
        case 'mute':
          return await this.runMute(command.input, command.mode);
        case 'source':
          return await this.runSource(command.scene, command.source, command.mode);
        case 'stream':
          return await this.runStream(command.mode);
      }
    } catch (error) {
      if (error instanceof SlobsRequestError) {
        return {
          ok: false,
          message: error.reason
            ? `Streamlabs said: ${error.reason.slice(0, 150)}`
            : 'Streamlabs couldn’t do that.',
        };
      }
      return { ok: false, message: 'Streamlabs didn’t answer. Try again in a moment.' };
    }
  }

  private async runScene(name: string): Promise<DeckRunResult> {
    const scene = await this.sceneNamed(name);
    const missing = { ok: false, message: `Streamlabs has no scene called “${name}”.` };
    if (!scene) return missing;
    const answer = await this.request('ScenesService', 'makeSceneActive', [scene.id]);
    // It answers false for a scene that's gone.
    if (answer === false) return missing;
    this.activeSceneId = scene.id;
    this.pressed();
    return { ok: true, message: `Switched to “${name}”.` };
  }

  private async runMute(
    name: string,
    mode: Extract<DeckObsCommand, { type: 'mute' }>['mode'],
  ): Promise<DeckRunResult> {
    // Read now rather than cached, so two quick taps of a toggle can't both mute.
    const sources = readSlobsAudio(await this.request('AudioService', 'getSources'));
    const source = sources.find((entry) => entry.name === name);
    if (!source) return { ok: false, message: `Streamlabs has no audio source called “${name}”.` };
    const muted = mode === 'toggle' ? !source.muted : mode === 'mute';
    try {
      await this.request('SourcesService', 'setMuted', [source.sourceId, muted]);
    } catch (error) {
      // The audio source's own setMuted is the documented way; SourcesService's is the one
      // Streamlabs' example uses. Whichever this version has.
      if (!(error instanceof SlobsRequestError) || !source.resourceId) throw error;
      await this.request(source.resourceId, 'setMuted', [muted]);
    }
    source.muted = muted;
    this.audio = sources.slice(0, DECK_OBS_INPUTS_MAX);
    this.pressed();
    return { ok: true, message: `${name} ${muted ? 'muted' : 'unmuted'}.` };
  }

  private async runSource(
    sceneName: string,
    sourceName: string,
    mode: Extract<DeckObsCommand, { type: 'source' }>['mode'],
  ): Promise<DeckRunResult> {
    const missing = {
      ok: false,
      message: `Streamlabs has no source “${sourceName}” in “${sceneName}”.`,
    };
    const scene = await this.sceneNamed(sceneName);
    if (!scene) return missing;
    // Read now (not cached), so a toggle goes by whether it shows right now.
    const items = readSlobsItems(scene, await this.request(scene.resourceId, 'getItems'));
    const item = items.find((entry) => entry.source === sourceName);
    if (!item) return missing;
    const visible = obsSourceTarget(mode, item.visible);
    await this.request(item.resourceId, 'setVisibility', [visible]);
    for (const cached of this.items) {
      if (cached.sceneItemId === item.sceneItemId) cached.visible = visible;
    }
    this.pressed();
    return { ok: true, message: `“${sourceName}” ${visible ? 'shown' : 'hidden'}.` };
  }

  private async runStream(mode: DeckStreamMode): Promise<DeckRunResult> {
    const model = await this.request('StreamingService', 'getModel');
    const status = isRecord(model) ? model.streamingStatus : undefined;
    if (typeof status === 'string') this.streamingStatus = status;
    const plan = slobsStreamPlan(mode, status);
    if (!plan.toggle) {
      this.changed();
      return { ok: false, message: plan.message };
    }
    // toggleStreaming answers with a promise first; request() waits for how it went.
    try {
      await this.request('StreamingService', 'toggleStreaming', [], STREAM_TIMEOUT_MS);
    } catch (error) {
      // Whatever happened, read the real state again rather than guess.
      this.refreshSoon();
      if (error instanceof SlobsRequestError) {
        const what = mode === 'start' ? 'go live' : 'end the stream';
        return {
          ok: false,
          message: error.reason
            ? `Streamlabs didn’t ${what}: ${error.reason.slice(0, 150)}`
            : `Streamlabs didn’t ${what}. Check Streamlabs Desktop.`,
        };
      }
      if (error instanceof SlobsTimeoutError) {
        return {
          ok: false,
          message:
            mode === 'start'
              ? 'Streamlabs hasn’t said whether it went live. Check Streamlabs Desktop.'
              : 'Streamlabs hasn’t said whether the stream ended. Check Streamlabs Desktop.',
        };
      }
      throw error;
    }
    // An event may already have said where it got to; otherwise it's on its way.
    if (this.streamingStatus === status) {
      this.streamingStatus = mode === 'start' ? 'starting' : 'ending';
    }
    this.pressed();
    // Going live may only have opened Streamlabs' Go Live window: check soon.
    this.refreshSoon();
    return { ok: true, message: mode === 'start' ? 'Going live…' : 'Stream ended.' };
  }
}
