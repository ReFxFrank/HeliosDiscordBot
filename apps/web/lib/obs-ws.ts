import {
  DECK_OBS_INPUTS_MAX,
  DECK_OBS_ITEMS_MAX,
  DECK_OBS_MEDIA_MAX,
  DECK_OBS_SCENES_MAX,
  OBS_DEFAULT_PORT,
  type DeckMediaMode,
  type DeckMediaState,
  type DeckObsCommand,
  type DeckObsInput,
  type DeckObsItem,
  type DeckObsMedia,
  type DeckObsState,
  type DeckObsStatus,
} from '@refx/shared';

/**
 * A small client for OBS Studio's built-in WebSocket server (obs-websocket
 * protocol v5, OBS 28 and newer), for the Frog Deck: the Bonk overlay runs in
 * an OBS browser source on the streamer's PC and talks to OBS at
 * ws://127.0.0.1:4455 (the overlay's Content-Security-Policy allows local
 * WebSockets). The password comes from the overlay link's #fragment and never
 * leaves this page.
 *
 * The message builders, the authentication string and the request planning
 * are pure functions (tested without a socket); ObsClient wires them to a
 * WebSocket. Plain TypeScript, no Next or React imports.
 */

// ── Protocol ────────────────────────────────────────────────────────────────

export const OBS_RPC_VERSION = 1;

export const OBS_OP = {
  hello: 0,
  identify: 1,
  identified: 2,
  event: 5,
  request: 6,
  requestResponse: 7,
} as const;

/** Event groups the deck listens to: Scenes, Inputs, Outputs, SceneItems and MediaInputs. */
export const OBS_EVENT_SUBSCRIPTIONS = (1 << 2) | (1 << 3) | (1 << 6) | (1 << 7) | (1 << 8);

/** OBS closes the socket with this code when the password is wrong. */
export const OBS_CLOSE_AUTH_FAILED = 4009;

export interface ObsMessage {
  op: number;
  d: Record<string, unknown>;
}

/** A message from OBS, or null when it isn't one. */
export function parseObsMessage(raw: unknown): ObsMessage | null {
  if (typeof raw !== 'string') return null;
  try {
    const value = JSON.parse(raw) as unknown;
    if (!value || typeof value !== 'object') return null;
    const { op, d } = value as { op?: unknown; d?: unknown };
    if (typeof op !== 'number' || !d || typeof d !== 'object' || Array.isArray(d)) return null;
    return { op, d: d as Record<string, unknown> };
  } catch {
    return null;
  }
}

export type Sha256 = (text: string) => Promise<Uint8Array>;

/** SHA-256 with the browser's Web Crypto (also in Node 20+). */
export const webSha256: Sha256 = async (text) =>
  new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));

function base64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

/**
 * The authentication string obs-websocket v5 asks for:
 * base64(sha256(base64(sha256(password + salt)) + challenge)).
 */
export async function obsAuthentication(
  password: string,
  salt: string,
  challenge: string,
  sha256: Sha256 = webSha256,
): Promise<string> {
  const secret = base64(await sha256(password + salt));
  return base64(await sha256(secret + challenge));
}

/** The Identify message that answers OBS's Hello (with the password when OBS asks for one). */
export async function obsIdentifyMessage(
  hello: Record<string, unknown>,
  password: string,
  sha256: Sha256 = webSha256,
): Promise<ObsMessage> {
  const auth = hello.authentication as { challenge?: unknown; salt?: unknown } | undefined;
  const d: Record<string, unknown> = {
    rpcVersion: OBS_RPC_VERSION,
    eventSubscriptions: OBS_EVENT_SUBSCRIPTIONS,
  };
  if (auth && typeof auth.challenge === 'string' && typeof auth.salt === 'string') {
    d.authentication = await obsAuthentication(password, auth.salt, auth.challenge, sha256);
  }
  return { op: OBS_OP.identify, d };
}

export interface ObsRequestSpec {
  requestType: string;
  requestData?: Record<string, unknown>;
}

export const obsRequestMessage = (spec: ObsRequestSpec, requestId: string): ObsMessage => ({
  op: OBS_OP.request,
  d: {
    requestType: spec.requestType,
    requestId,
    ...(spec.requestData ? { requestData: spec.requestData } : {}),
  },
});

// ── Turning deck commands into requests ─────────────────────────────────────

const MEDIA_ACTIONS: Record<Exclude<DeckMediaMode, 'toggle'>, string> = {
  play: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_PLAY',
  pause: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_PAUSE',
  restart: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_RESTART',
  stop: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_STOP',
};

/** OBS's media state names, as the deck reads them. */
export function obsMediaState(value: unknown): DeckMediaState {
  switch (value) {
    case 'OBS_MEDIA_STATE_PLAYING':
    case 'OBS_MEDIA_STATE_OPENING':
    case 'OBS_MEDIA_STATE_BUFFERING':
      return 'playing';
    case 'OBS_MEDIA_STATE_PAUSED':
      return 'paused';
    case 'OBS_MEDIA_STATE_STOPPED':
    case 'OBS_MEDIA_STATE_NONE':
      return 'stopped';
    case 'OBS_MEDIA_STATE_ENDED':
      return 'ended';
    default:
      return 'other';
  }
}

/**
 * What a media button does now: "toggle" pauses what's playing and plays
 * anything else (a stopped or finished file starts over, since "play" alone
 * doesn't restart it).
 */
export function obsMediaAction(
  mode: DeckMediaMode,
  state: DeckMediaState | null,
): Exclude<DeckMediaMode, 'toggle'> {
  if (mode !== 'toggle') return mode;
  if (state === 'playing') return 'pause';
  if (state === 'stopped' || state === 'ended') return 'restart';
  return 'play';
}

/** Whether a source button shows (true) or hides (false) the source now. */
export function obsSourceTarget(
  mode: 'toggle' | 'show' | 'hide',
  enabled: boolean | null,
): boolean {
  if (mode === 'show') return true;
  if (mode === 'hide') return false;
  return !(enabled ?? false);
}

/**
 * The request that carries out a command, given what it needs to know first
 * (a source's scene item id and whether it shows, a media source's state).
 */
export function obsCommandRequest(
  command: DeckObsCommand,
  known: { itemId?: number; itemEnabled?: boolean | null; mediaState?: DeckMediaState | null } = {},
): ObsRequestSpec {
  switch (command.type) {
    case 'scene':
      return { requestType: 'SetCurrentProgramScene', requestData: { sceneName: command.scene } };
    case 'mute':
      return command.mode === 'toggle'
        ? { requestType: 'ToggleInputMute', requestData: { inputName: command.input } }
        : {
            requestType: 'SetInputMute',
            requestData: { inputName: command.input, inputMuted: command.mode === 'mute' },
          };
    case 'stream':
      return { requestType: command.mode === 'start' ? 'StartStream' : 'StopStream' };
    case 'source':
      return {
        requestType: 'SetSceneItemEnabled',
        requestData: {
          sceneName: command.scene,
          sceneItemId: known.itemId ?? -1,
          sceneItemEnabled: obsSourceTarget(command.mode, known.itemEnabled ?? null),
        },
      };
    case 'media':
      return {
        requestType: 'TriggerMediaInputAction',
        requestData: {
          inputName: command.input,
          mediaAction: MEDIA_ACTIONS[obsMediaAction(command.mode, known.mediaState ?? null)],
        },
      };
  }
}

/** What a finished command says on the deck's toast. */
export function obsDoneMessage(command: DeckObsCommand, answer?: Record<string, unknown>): string {
  switch (command.type) {
    case 'scene':
      return `Switched to “${command.scene}”.`;
    case 'mute': {
      const muted =
        typeof answer?.inputMuted === 'boolean' ? answer.inputMuted : command.mode === 'mute';
      return `${command.input} ${muted ? 'muted' : 'unmuted'}.`;
    }
    case 'stream':
      return command.mode === 'start' ? 'Going live…' : 'Stream ended.';
    case 'source':
      return `“${command.source}” ${answer?.sceneItemEnabled === false ? 'hidden' : 'shown'}.`;
    case 'media':
      return `${command.input}: done.`;
  }
}

/** OBS request status codes the deck words for people. */
const NOT_FOUND = 600;
const OUTPUT_RUNNING = 500;
const OUTPUT_NOT_RUNNING = 501;

/** Why a command failed, in plain words. */
export function obsErrorMessage(
  command: DeckObsCommand,
  status: { code?: unknown; comment?: unknown },
): string {
  const code = typeof status.code === 'number' ? status.code : 0;
  if (code === NOT_FOUND) {
    switch (command.type) {
      case 'scene':
        return `OBS has no scene called “${command.scene}”.`;
      case 'mute':
        return `OBS has no audio source called “${command.input}”.`;
      case 'source':
        return `OBS has no source “${command.source}” in “${command.scene}”.`;
      case 'media':
        return `OBS has no media source called “${command.input}”.`;
      default:
        break;
    }
  }
  if (command.type === 'stream') {
    if (code === OUTPUT_RUNNING) return 'You’re already live.';
    if (code === OUTPUT_NOT_RUNNING) return 'You’re not live right now.';
  }
  const comment = typeof status.comment === 'string' ? status.comment.trim() : '';
  return comment ? `OBS said: ${comment.slice(0, 150)}` : 'OBS couldn’t do that.';
}

// ── The client ──────────────────────────────────────────────────────────────

/** How long a request may take before it counts as failed. */
const REQUEST_TIMEOUT_MS = 5_000;
/** Everything is read again this often (events keep it current in between). */
const FULL_REFRESH_MS = 15_000;
/** A burst of structural events (scenes added, sources renamed…) is read once, after this. */
const REFRESH_DEBOUNCE_MS = 400;
const RETRY_MIN_MS = 2_000;
const RETRY_MAX_MS = 15_000;
/** A wrong password is tried again this rarely (OBS's password may be changed to match). */
const AUTH_RETRY_MS = 30_000;
const MEDIA_KINDS = new Set(['ffmpeg_source', 'vlc_source']);

/** The minimal WebSocket the client needs (the browser's fits; tests pass a fake). */
export interface ObsSocket {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: { code: number }) => void) | null;
  onerror: ((event: unknown) => void) | null;
}

export class ObsRequestError extends Error {
  constructor(
    readonly code: number,
    readonly comment: string,
  ) {
    super(comment || `OBS request failed (${code})`);
    this.name = 'ObsRequestError';
  }
}

interface Pending {
  resolve: (data: Record<string, unknown>) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export interface ObsClientOptions {
  password: string;
  port?: number;
  host?: string;
  onChange?: () => void;
  log?: (message: string) => void;
  /** Opens the socket (the browser's WebSocket unless a test passes its own). */
  connect?: (url: string) => ObsSocket;
  sha256?: Sha256;
}

export class ObsClient {
  readonly app = 'obs' as const;
  state: DeckObsState = 'connecting';
  private socket: ObsSocket | null = null;
  private stopped = true;
  private nextId = 1;
  private readonly pending = new Map<string, Pending>();
  private retryMs = RETRY_MIN_MS;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private refreshTimer: ReturnType<typeof setTimeout> | undefined;
  private fullTimer: ReturnType<typeof setInterval> | undefined;
  private refreshing: Promise<void> | null = null;
  private refreshAgain = false;

  private scene: string | null = null;
  private scenes: string[] = [];
  private inputs: DeckObsInput[] = [];
  private media: DeckObsMedia[] = [];
  private items: DeckObsItem[] = [];
  private streaming = false;

  constructor(private readonly options: ObsClientOptions) {}

  private get url(): string {
    return `ws://${this.options.host ?? '127.0.0.1'}:${this.options.port ?? OBS_DEFAULT_PORT}`;
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.open();
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.retryTimer);
    clearTimeout(this.refreshTimer);
    clearInterval(this.fullTimer);
    this.failPending(new Error('Closed'));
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

  /** What OBS looks like right now (no press results: the overlay keeps those). */
  status(): Omit<DeckObsStatus, 'results'> {
    const connected = this.connected;
    return {
      app: 'obs',
      state: this.state,
      scene: connected ? this.scene : null,
      scenes: connected ? [...this.scenes] : [],
      inputs: connected ? this.inputs.map((input) => ({ ...input })) : [],
      media: connected ? this.media.map((entry) => ({ ...entry })) : [],
      items: connected ? this.items.map((item) => ({ ...item })) : [],
      streaming: connected && this.streaming,
    };
  }

  private log(message: string): void {
    this.options.log?.(message);
  }

  private setState(state: DeckObsState): void {
    if (this.state === state) return;
    this.state = state;
    this.log(`OBS: ${state}`);
    this.options.onChange?.();
  }

  private open(): void {
    if (this.stopped) return;
    let socket: ObsSocket;
    try {
      socket = this.options.connect
        ? this.options.connect(this.url)
        : (new WebSocket(this.url) as unknown as ObsSocket);
    } catch {
      this.setState('unreachable');
      this.retry(RETRY_MAX_MS);
      return;
    }
    this.socket = socket;
    if (this.state !== 'auth-failed') this.setState('connecting');
    socket.onmessage = (event) => void this.onMessage(socket, event.data);
    socket.onclose = (event) => this.onClose(socket, event.code);
    socket.onerror = () => {
      // onclose follows with the reason.
    };
  }

  private retry(ms: number): void {
    clearTimeout(this.retryTimer);
    if (this.stopped) return;
    this.retryTimer = setTimeout(() => this.open(), ms);
  }

  private onClose(socket: ObsSocket, code: number): void {
    if (socket !== this.socket) return;
    this.socket = null;
    clearInterval(this.fullTimer);
    this.failPending(new Error('OBS closed the connection'));
    if (this.stopped) return;
    if (code === OBS_CLOSE_AUTH_FAILED) {
      this.setState('auth-failed');
      this.retry(AUTH_RETRY_MS);
      return;
    }
    this.setState('unreachable');
    this.retry(this.retryMs);
    this.retryMs = Math.min(this.retryMs * 2, RETRY_MAX_MS);
  }

  private failPending(error: Error): void {
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(error);
    }
    this.pending.clear();
  }

  private send(socket: ObsSocket, message: ObsMessage): void {
    socket.send(JSON.stringify(message));
  }

  private async onMessage(socket: ObsSocket, raw: unknown): Promise<void> {
    if (socket !== this.socket) return;
    const message = parseObsMessage(raw);
    if (!message) return;
    if (message.op === OBS_OP.hello) {
      try {
        const identify = await obsIdentifyMessage(
          message.d,
          this.options.password,
          this.options.sha256,
        );
        if (socket === this.socket) this.send(socket, identify);
      } catch {
        this.log('OBS: could not build the sign-in');
        socket.close(1000, 'auth');
      }
      return;
    }
    if (message.op === OBS_OP.identified) {
      this.retryMs = RETRY_MIN_MS;
      this.setState('connected');
      clearInterval(this.fullTimer);
      this.fullTimer = setInterval(() => void this.refresh(), FULL_REFRESH_MS);
      void this.refresh();
      return;
    }
    if (message.op === OBS_OP.requestResponse) {
      const id = typeof message.d.requestId === 'string' ? message.d.requestId : '';
      const entry = this.pending.get(id);
      if (!entry) return;
      this.pending.delete(id);
      clearTimeout(entry.timer);
      const status = (message.d.requestStatus ?? {}) as {
        result?: unknown;
        code?: unknown;
        comment?: unknown;
      };
      if (status.result === true) {
        entry.resolve((message.d.responseData as Record<string, unknown> | undefined) ?? {});
      } else {
        entry.reject(
          new ObsRequestError(
            typeof status.code === 'number' ? status.code : 0,
            typeof status.comment === 'string' ? status.comment : '',
          ),
        );
      }
      return;
    }
    if (message.op === OBS_OP.event) this.onEvent(message.d);
  }

  /** Send one request; resolves with its responseData, rejects with an ObsRequestError. */
  request(spec: ObsRequestSpec): Promise<Record<string, unknown>> {
    const socket = this.socket;
    if (!socket || !this.connected) return Promise.reject(new Error('OBS isn’t connected'));
    const id = `deck-${this.nextId++}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('OBS didn’t answer'));
      }, REQUEST_TIMEOUT_MS);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.send(socket, obsRequestMessage(spec, id));
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error instanceof Error ? error : new Error('Couldn’t reach OBS'));
      }
    });
  }

  private changed(): void {
    this.options.onChange?.();
  }

  private onEvent(d: Record<string, unknown>): void {
    const type = typeof d.eventType === 'string' ? d.eventType : '';
    const data = (d.eventData ?? {}) as Record<string, unknown>;
    switch (type) {
      case 'CurrentProgramSceneChanged':
        if (typeof data.sceneName === 'string') this.scene = data.sceneName;
        this.changed();
        return;
      case 'InputMuteStateChanged': {
        const input = this.inputs.find((entry) => entry.name === data.inputName);
        if (input && typeof data.inputMuted === 'boolean') input.muted = data.inputMuted;
        this.changed();
        return;
      }
      case 'StreamStateChanged':
        if (typeof data.outputActive === 'boolean') this.streaming = data.outputActive;
        this.changed();
        return;
      case 'SceneItemEnableStateChanged': {
        const item = this.items.find(
          (entry) => entry.scene === data.sceneName && entry.id === data.sceneItemId,
        );
        if (item && typeof data.sceneItemEnabled === 'boolean')
          item.enabled = data.sceneItemEnabled;
        this.changed();
        return;
      }
      case 'MediaInputPlaybackStarted':
      case 'MediaInputPlaybackEnded': {
        const entry = this.media.find((media) => media.name === data.inputName);
        if (entry) entry.state = type === 'MediaInputPlaybackStarted' ? 'playing' : 'ended';
        this.changed();
        return;
      }
      case 'MediaInputActionTriggered':
        if (typeof data.inputName === 'string') void this.refreshMedia(data.inputName);
        return;
      case 'SceneListChanged':
      case 'SceneCreated':
      case 'SceneRemoved':
      case 'SceneNameChanged':
      case 'InputCreated':
      case 'InputRemoved':
      case 'InputNameChanged':
      case 'SceneItemCreated':
      case 'SceneItemRemoved':
        this.refreshSoon();
        return;
      default:
        return;
    }
  }

  private refreshSoon(): void {
    clearTimeout(this.refreshTimer);
    this.refreshTimer = setTimeout(() => void this.refresh(), REFRESH_DEBOUNCE_MS);
  }

  private async refreshMedia(name: string): Promise<void> {
    try {
      const answer = await this.request({
        requestType: 'GetMediaInputStatus',
        requestData: { inputName: name },
      });
      const entry = this.media.find((media) => media.name === name);
      if (entry) entry.state = obsMediaState(answer.mediaState);
      this.changed();
    } catch {
      // Read again on the next full refresh.
    }
  }

  /** Read everything the deck shows (scenes, audio and media sources, sources in scenes, live). */
  refresh(): Promise<void> {
    if (this.refreshing) {
      this.refreshAgain = true;
      return this.refreshing;
    }
    this.refreshing = this.readAll()
      .catch((error: unknown) => this.log(`OBS: refresh failed: ${String(error)}`))
      .finally(() => {
        this.refreshing = null;
        if (this.refreshAgain && this.connected) {
          this.refreshAgain = false;
          void this.refresh();
        }
      });
    return this.refreshing;
  }

  private async readAll(): Promise<void> {
    const [sceneList, inputList, stream] = await Promise.all([
      this.request({ requestType: 'GetSceneList' }),
      this.request({ requestType: 'GetInputList' }),
      this.request({ requestType: 'GetStreamStatus' }).catch(() => null),
    ]);
    const rawScenes = Array.isArray(sceneList.scenes)
      ? (sceneList.scenes as Record<string, unknown>[])
      : [];
    // OBS lists scenes bottom first; the deck shows them as OBS does.
    const scenes = rawScenes
      .map((scene) => scene?.sceneName)
      .filter((name): name is string => typeof name === 'string')
      .reverse()
      .slice(0, DECK_OBS_SCENES_MAX);
    const rawInputs = Array.isArray(inputList.inputs)
      ? (inputList.inputs as Record<string, unknown>[])
      : [];
    const named = rawInputs.filter((input) => typeof input?.inputName === 'string');

    // Whichever inputs answer a mute question have audio.
    const mutes = await Promise.all(
      named.slice(0, DECK_OBS_INPUTS_MAX * 2).map(async (input) => {
        const name = input.inputName as string;
        try {
          const answer = await this.request({
            requestType: 'GetInputMute',
            requestData: { inputName: name },
          });
          return { name, muted: answer.inputMuted === true };
        } catch {
          return null;
        }
      }),
    );
    const mediaInputs = named.filter((input) =>
      MEDIA_KINDS.has(String(input.unversionedInputKind ?? input.inputKind ?? '')),
    );
    const media = await Promise.all(
      mediaInputs.slice(0, DECK_OBS_MEDIA_MAX).map(async (input) => {
        const name = input.inputName as string;
        try {
          const answer = await this.request({
            requestType: 'GetMediaInputStatus',
            requestData: { inputName: name },
          });
          return { name, state: obsMediaState(answer.mediaState) };
        } catch {
          return { name, state: 'other' as DeckMediaState };
        }
      }),
    );
    const items: DeckObsItem[] = [];
    const perScene = await Promise.all(
      scenes.map(async (scene) => {
        try {
          const answer = await this.request({
            requestType: 'GetSceneItemList',
            requestData: { sceneName: scene },
          });
          const list = Array.isArray(answer.sceneItems)
            ? (answer.sceneItems as Record<string, unknown>[])
            : [];
          return (
            list
              .filter(
                (item) =>
                  typeof item?.sourceName === 'string' && typeof item?.sceneItemId === 'number',
              )
              .map((item) => ({
                scene,
                source: item.sourceName as string,
                id: item.sceneItemId as number,
                enabled: item.sceneItemEnabled === true,
              }))
              // OBS lists them bottom first too.
              .reverse()
          );
        } catch {
          return [];
        }
      }),
    );
    for (const list of perScene) {
      for (const item of list) {
        if (items.length < DECK_OBS_ITEMS_MAX) items.push(item);
      }
    }

    this.scene =
      typeof sceneList.currentProgramSceneName === 'string'
        ? sceneList.currentProgramSceneName
        : null;
    this.scenes = scenes;
    this.inputs = mutes
      .filter((entry): entry is DeckObsInput => entry !== null)
      .slice(0, DECK_OBS_INPUTS_MAX);
    this.media = media;
    this.items = items;
    if (stream) this.streaming = stream.outputActive === true;
    this.changed();
  }

  /**
   * Carry out a deck command. Never throws: the answer is what the deck's
   * toast says.
   */
  async run(command: DeckObsCommand): Promise<{ ok: boolean; message: string }> {
    if (!this.connected) {
      return {
        ok: false,
        message:
          this.state === 'auth-failed'
            ? 'OBS turned the overlay’s password down. Copy the overlay link from the Frog Deck page again.'
            : 'The overlay can’t reach OBS. Is OBS open with its WebSocket server on?',
      };
    }
    try {
      const known: Parameters<typeof obsCommandRequest>[1] = {};
      if (command.type === 'source') {
        const cached = this.items.find(
          (item) => item.scene === command.scene && item.source === command.source,
        );
        if (cached) {
          known.itemId = cached.id;
        } else {
          const answer = await this.request({
            requestType: 'GetSceneItemId',
            requestData: { sceneName: command.scene, sourceName: command.source },
          });
          known.itemId = typeof answer.sceneItemId === 'number' ? answer.sceneItemId : -1;
        }
        if (command.mode === 'toggle') {
          // Asked rather than cached, so two quick taps can't both show it.
          const state = await this.request({
            requestType: 'GetSceneItemEnabled',
            requestData: { sceneName: command.scene, sceneItemId: known.itemId },
          });
          known.itemEnabled = state.sceneItemEnabled === true;
        }
      }
      if (command.type === 'media' && command.mode === 'toggle') {
        const state = await this.request({
          requestType: 'GetMediaInputStatus',
          requestData: { inputName: command.input },
        });
        known.mediaState = obsMediaState(state.mediaState);
      }
      const spec = obsCommandRequest(command, known);
      const answer = await this.request(spec);
      // Keep what the deck shows in step straight away (events follow too).
      if (command.type === 'scene') this.scene = command.scene;
      if (command.type === 'mute') {
        const input = this.inputs.find((entry) => entry.name === command.input);
        // ToggleInputMute answers with the new state; SetInputMute with nothing.
        const muted =
          typeof answer.inputMuted === 'boolean'
            ? answer.inputMuted
            : command.mode === 'toggle'
              ? !(input?.muted ?? false)
              : command.mode === 'mute';
        if (input) input.muted = muted;
        this.changed();
        return { ok: true, message: obsDoneMessage(command, { inputMuted: muted }) };
      }
      if (command.type === 'source') {
        const enabled = spec.requestData?.sceneItemEnabled === true;
        const item = this.items.find(
          (entry) => entry.scene === command.scene && entry.id === known.itemId,
        );
        if (item) item.enabled = enabled;
        this.changed();
        return { ok: true, message: obsDoneMessage(command, { sceneItemEnabled: enabled }) };
      }
      if (command.type === 'media') void this.refreshMedia(command.input);
      this.changed();
      return { ok: true, message: obsDoneMessage(command, answer) };
    } catch (error) {
      if (error instanceof ObsRequestError) {
        return {
          ok: false,
          message: obsErrorMessage(command, { code: error.code, comment: error.comment }),
        };
      }
      return { ok: false, message: 'OBS didn’t answer. Try again in a moment.' };
    }
  }
}
