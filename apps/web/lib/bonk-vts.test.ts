import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseVtsExpressionStates, parseVtsPose, parseVtsRanges, VtsClient } from './bonk-vts';

type Message = { messageType: string; requestID: string; data?: Record<string, unknown> };
type Handler = (message: Message) => unknown;

/** A stand-in for a browser WebSocket talking to VTube Studio. */
class FakeSocket {
  readonly OPEN = 1;
  readyState = 0;
  sent: Message[] = [];
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;

  constructor(
    readonly url: string,
    private readonly handler: Handler,
  ) {}

  send(raw: string) {
    const message = JSON.parse(raw) as Message;
    this.sent.push(message);
    const reply = this.handler(message);
    if (reply === undefined) return;
    setTimeout(() => this.onmessage?.({ data: JSON.stringify(reply) } as MessageEvent), 1);
  }

  /** VTube Studio pushes an event. */
  emit(messageType: string, data: Record<string, unknown>) {
    this.onmessage?.({ data: JSON.stringify({ messageType, requestID: 'x', data }) } as MessageEvent);
  }

  close() {
    this.readyState = 3;
    setTimeout(() => this.onclose?.({} as CloseEvent), 1);
  }
}

/** A fake VTube Studio: hosts matching `refuse` don't answer; the rest reply with `handler`. */
function fakeVts(options: { refuse?: (url: string) => boolean; handler: Handler; sockets: FakeSocket[] }) {
  return class extends FakeSocket {
    constructor(url: string) {
      super(url, options.handler);
      options.sockets.push(this);
      setTimeout(() => {
        if (options.refuse?.(url)) {
          this.readyState = 3;
          this.onclose?.({} as CloseEvent);
        } else {
          this.readyState = 1;
          this.onopen?.({} as Event);
        }
      }, 1);
    }
  } as unknown as typeof WebSocket;
}

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
  };
}

/** Wait until `check` passes (the fake answers on timers). */
async function until(check: () => boolean, ms = 3000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out waiting');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

const answer = (message: Message, messageType: string, data: Record<string, unknown>) => ({
  apiName: 'VTubeStudioPublicAPI',
  apiVersion: '1.0',
  requestID: message.requestID,
  messageType,
  data,
});

describe('parseVtsPose / parseVtsRanges', () => {
  it('reads a model position', () => {
    expect(parseVtsPose({ positionX: 0.1, positionY: -0.2, rotation: 350, size: -40 })).toEqual({
      positionX: 0.1,
      positionY: -0.2,
      rotation: 350,
      size: -40,
    });
    expect(parseVtsPose({ positionX: 0.1 })).toBeNull();
    expect(parseVtsPose(null)).toBeNull();
  });

  it('reads parameter ranges, with defaults for missing or broken ones', () => {
    const ranges = parseVtsRanges({
      defaultParameters: [
        { name: 'FaceAngleX', min: -45, max: 45 },
        { name: 'FacePositionX', min: 20, max: -20 },
        { name: 'FaceAngleZ', min: 5, max: 5 },
        { name: 'Unrelated', min: 0, max: 9 },
      ],
    });
    expect(ranges.FaceAngleX).toEqual({ min: -45, max: 45 });
    expect(ranges.FacePositionX).toEqual({ min: -20, max: 20 });
    expect(ranges.FaceAngleZ).toEqual({ min: -30, max: 30 });
    expect(ranges.EyeOpenLeft).toEqual({ min: 0, max: 1 });
    expect(ranges.Unrelated).toBeUndefined();
  });
});

describe('parseVtsExpressionStates', () => {
  it('reads which expressions are on, keeping only ones with an expression file', () => {
    expect(
      parseVtsExpressionStates({
        modelLoaded: true,
        expressions: [
          { name: 'INTERACT - Squeeze', file: 'INTERACT - Squeeze.exp3.json', active: true, secondsRemaining: 0 },
          { name: 'EXP - Hair OFF', file: ' EXP - Hair OFF.exp3.json ', active: false },
          { name: 'Twice', file: 'INTERACT - Squeeze.exp3.json', active: false },
          { name: 'Not an expression', file: 'Anim Shake.motion3.json', active: true },
          { name: 'Odd', file: 42, active: true },
          'junk',
          null,
        ],
      }),
    ).toEqual([
      { name: 'INTERACT - Squeeze', file: 'INTERACT - Squeeze.exp3.json', active: true },
      { name: 'EXP - Hair OFF', file: 'EXP - Hair OFF.exp3.json', active: false },
    ]);
    expect(parseVtsExpressionStates({})).toEqual([]);
    expect(parseVtsExpressionStates({ expressions: 'nope' })).toEqual([]);
  });
});

describe('VtsClient', () => {
  let client: VtsClient | null = null;
  afterEach(() => {
    client?.stop();
    client = null;
    vi.useRealTimers();
  });

  it('falls back to 127.0.0.1, asks to be allowed, logs in and follows the model', async () => {
    const sockets: FakeSocket[] = [];
    const storage = memoryStorage();
    const handler: Handler = (message) => {
      switch (message.messageType) {
        case 'AuthenticationTokenRequest':
          return answer(message, 'AuthenticationTokenResponse', { authenticationToken: 'tok' });
        case 'AuthenticationRequest':
          return answer(message, 'AuthenticationResponse', {
            authenticated: message.data?.authenticationToken === 'tok',
          });
        case 'EventSubscriptionRequest':
          return answer(message, 'EventSubscriptionResponse', {});
        case 'CurrentModelRequest':
          return answer(message, 'CurrentModelResponse', {
            modelLoaded: true,
            modelName: 'Hopps',
            modelID: 'abc123',
            modelPosition: { positionX: 0.1, positionY: -0.2, rotation: 0, size: -40 },
          });
        case 'InputParameterListRequest':
          return answer(message, 'InputParameterListResponse', {
            defaultParameters: [{ name: 'FaceAngleX', min: -45, max: 45 }],
          });
        case 'MoveModelRequest':
          return answer(message, 'MoveModelResponse', {});
        case 'InjectParameterDataRequest':
          return answer(message, 'InjectParameterDataResponse', {});
        default:
          return answer(message, 'APIError', { errorID: 1, message: 'nope' });
      }
    };
    const states: string[] = [];
    const vts = new VtsClient({
      port: 8001,
      storage,
      WebSocketImpl: fakeVts({ refuse: (url) => url.includes('localhost'), handler, sockets }),
      onChange: () => states.push(vts.state),
    });
    client = vts;
    vts.start();
    await until(() => vts.model?.name === 'Hopps');

    expect(sockets.map((socket) => socket.url)).toEqual(['ws://localhost:8001', 'ws://127.0.0.1:8001']);
    expect(vts.state).toBe('connected');
    expect(states).toContain('authorizing');
    expect(storage.map.get('refx-bonk:vts-token')).toBe('tok');
    expect(vts.model?.pose?.size).toBe(-40);
    expect(vts.ranges.FaceAngleX).toEqual({ min: -45, max: 45 });

    const live = sockets[1]!;
    const subscribed = live.sent
      .filter((m) => m.messageType === 'EventSubscriptionRequest')
      .map((m) => m.data?.eventName);
    expect(subscribed).toEqual(['ModelLoadedEvent', 'ModelMovedEvent']);
    const token = live.sent.find((m) => m.messageType === 'AuthenticationTokenRequest');
    expect(token?.data).toEqual({ pluginName: 'Bonk Overlay', pluginDeveloper: 'ReFx' });

    live.emit('ModelMovedEvent', {
      modelID: 'abc123',
      modelName: 'Hopps',
      modelPosition: { positionX: 0.5, positionY: 0.5, rotation: 10, size: 20 },
    });
    expect(vts.model?.pose).toEqual({ positionX: 0.5, positionY: 0.5, rotation: 10, size: 20 });

    await vts.move({ size: -100 }, 0.5);
    const move = live.sent.find((m) => m.messageType === 'MoveModelRequest');
    expect(move?.data).toEqual({ timeInSeconds: 0.5, valuesAreRelativeToModel: false, size: -100 });

    vts.inject([{ id: 'FaceAngleX', value: 3.14159265 }]);
    const inject = live.sent.find((m) => m.messageType === 'InjectParameterDataRequest');
    expect(inject?.data).toEqual({
      faceFound: false,
      mode: 'add',
      parameterValues: [{ id: 'FaceAngleX', value: 3.1416 }],
    });

    live.emit('ModelLoadedEvent', { modelLoaded: false });
    expect(vts.model).toBeNull();

    // VTube Studio closes.
    live.close();
    await until(() => vts.state === 'offline');
  });

  it('rejects a request VTube Studio refuses with its error number', async () => {
    const sockets: FakeSocket[] = [];
    const storage = memoryStorage();
    storage.setItem('refx-bonk:vts-token', 'tok');
    const handler: Handler = (message) => {
      if (message.messageType === 'AuthenticationRequest') {
        return answer(message, 'AuthenticationResponse', { authenticated: true });
      }
      if (message.messageType === 'MoveModelRequest') {
        return answer(message, 'APIError', { errorID: 300, message: 'No model loaded.' });
      }
      return answer(message, 'OK', { modelLoaded: false });
    };
    const vts = new VtsClient({ port: 8001, storage, WebSocketImpl: fakeVts({ handler, sockets }) });
    client = vts;
    vts.start();
    await until(() => vts.state === 'connected');
    // The kept token was used: no popup.
    expect(sockets[0]!.sent.some((m) => m.messageType === 'AuthenticationTokenRequest')).toBe(false);
    await expect(vts.move({ size: 0 })).rejects.toMatchObject({ errorID: 300 });
  });

  it('reports a Deny and only asks again when told to', async () => {
    const sockets: FakeSocket[] = [];
    let asks = 0;
    const handler: Handler = (message) => {
      if (message.messageType === 'AuthenticationTokenRequest') {
        asks += 1;
        return answer(message, 'APIError', { errorID: 50, message: 'The user denied API access.' });
      }
      return answer(message, 'OK', {});
    };
    const vts = new VtsClient({ port: 8001, storage: memoryStorage(), WebSocketImpl: fakeVts({ handler, sockets }) });
    client = vts;
    vts.start();
    await until(() => vts.state === 'denied');
    expect(asks).toBe(1);
    vts.retryAuth();
    await until(() => asks === 2);
  });

  it('drops a revoked token and asks for a new one', async () => {
    const sockets: FakeSocket[] = [];
    const storage = memoryStorage();
    storage.setItem('refx-bonk:vts-token', 'old');
    const handler: Handler = (message) => {
      if (message.messageType === 'AuthenticationRequest') {
        return answer(message, 'AuthenticationResponse', {
          authenticated: message.data?.authenticationToken === 'new',
        });
      }
      if (message.messageType === 'AuthenticationTokenRequest') {
        return answer(message, 'AuthenticationTokenResponse', { authenticationToken: 'new' });
      }
      if (message.messageType === 'CurrentModelRequest') {
        return answer(message, 'CurrentModelResponse', { modelLoaded: false });
      }
      return answer(message, 'OK', {});
    };
    const vts = new VtsClient({ port: 8001, storage, WebSocketImpl: fakeVts({ handler, sockets }) });
    client = vts;
    vts.start();
    await until(() => vts.state === 'connected');
    expect(storage.map.get('refx-bonk:vts-token')).toBe('new');
    expect(vts.model).toBeNull();
  });

  it('waits for Allow however long it takes, without asking twice', async () => {
    vi.useFakeTimers();
    const sockets: FakeSocket[] = [];
    const storage = memoryStorage();
    const asks: Message[] = [];
    const handler: Handler = (message) => {
      if (message.messageType === 'AuthenticationTokenRequest') {
        asks.push(message);
        return undefined; // The popup is up; nobody has clicked yet.
      }
      if (message.messageType === 'AuthenticationRequest') {
        return answer(message, 'AuthenticationResponse', {
          authenticated: message.data?.authenticationToken === 'late',
        });
      }
      if (message.messageType === 'CurrentModelRequest') {
        return answer(message, 'CurrentModelResponse', { modelLoaded: false });
      }
      return answer(message, 'OK', {});
    };
    const vts = new VtsClient({ port: 8001, storage, WebSocketImpl: fakeVts({ handler, sockets }) });
    client = vts;
    vts.start();
    await vi.advanceTimersByTimeAsync(10);
    expect(vts.state).toBe('authorizing');
    // VTube Studio sits behind OBS for ten minutes.
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(asks).toHaveLength(1);
    expect(vts.state).toBe('authorizing');
    // The streamer clicks Allow: VTube Studio answers the original request.
    const live = sockets.at(-1)!;
    live.onmessage?.({
      data: JSON.stringify(answer(asks[0]!, 'AuthenticationTokenResponse', { authenticationToken: 'late' })),
    } as MessageEvent);
    await vi.advanceTimersByTimeAsync(10);
    expect(vts.state).toBe('connected');
    expect(storage.map.get('refx-bonk:vts-token')).toBe('late');
    expect(asks).toHaveLength(1);
  });

  it('a late Deny still counts as denied', async () => {
    vi.useFakeTimers();
    const sockets: FakeSocket[] = [];
    const asks: Message[] = [];
    const handler: Handler = (message) => {
      if (message.messageType === 'AuthenticationTokenRequest') {
        asks.push(message);
        return undefined;
      }
      return answer(message, 'OK', {});
    };
    const vts = new VtsClient({ port: 8001, storage: memoryStorage(), WebSocketImpl: fakeVts({ handler, sockets }) });
    client = vts;
    vts.start();
    await vi.advanceTimersByTimeAsync(6 * 60_000);
    sockets.at(-1)!.onmessage?.({
      data: JSON.stringify(answer(asks[0]!, 'APIError', { errorID: 50, message: 'The user denied API access.' })),
    } as MessageEvent);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(vts.state).toBe('denied');
    expect(asks).toHaveLength(1);
  });

  it('closing the socket ends a token request still waiting', async () => {
    vi.useFakeTimers();
    const sockets: FakeSocket[] = [];
    const handler: Handler = (message) =>
      message.messageType === 'AuthenticationTokenRequest' ? undefined : answer(message, 'OK', {});
    const vts = new VtsClient({ port: 8001, storage: memoryStorage(), WebSocketImpl: fakeVts({ handler, sockets }) });
    client = vts;
    vts.start();
    await vi.advanceTimersByTimeAsync(10);
    expect(vts.state).toBe('authorizing');
    sockets.at(-1)!.close();
    await vi.advanceTimersByTimeAsync(10);
    expect(vts.state).toBe('offline');
    // It reconnects and asks again on the new socket.
    await vi.advanceTimersByTimeAsync(3_100);
    expect(sockets.length).toBeGreaterThanOrEqual(2);
    expect(sockets.at(-1)!.sent.some((m) => m.messageType === 'AuthenticationTokenRequest')).toBe(true);
  });

  it('logs in again when the plugin is revoked while connected', async () => {
    vi.useFakeTimers();
    const sockets: FakeSocket[] = [];
    const storage = memoryStorage();
    storage.setItem('refx-bonk:vts-token', 'old');
    let revoked = false;
    let asks = 0;
    const handler: Handler = (message) => {
      if (revoked && message.messageType === 'InjectParameterDataRequest') {
        return answer(message, 'APIError', { errorID: 50, message: 'Access was revoked.' });
      }
      switch (message.messageType) {
        case 'AuthenticationRequest':
          return answer(message, 'AuthenticationResponse', {
            authenticated: message.data?.authenticationToken === (revoked ? 'new' : 'old'),
          });
        case 'AuthenticationTokenRequest':
          asks += 1;
          return answer(message, 'AuthenticationTokenResponse', { authenticationToken: 'new' });
        case 'CurrentModelRequest':
          return answer(message, 'CurrentModelResponse', {
            modelLoaded: true,
            modelName: 'Hopps',
            modelID: 'abc123',
            modelPosition: { positionX: 0, positionY: 0, rotation: 0, size: 0 },
          });
        default:
          return answer(message, 'OK', {});
      }
    };
    const vts = new VtsClient({ port: 8001, storage, WebSocketImpl: fakeVts({ handler, sockets }) });
    client = vts;
    vts.start();
    await vi.advanceTimersByTimeAsync(20);
    expect(vts.state).toBe('connected');
    expect(vts.model?.id).toBe('abc123');
    expect(asks).toBe(0);

    // Revoked in VTube Studio's plugin list: the socket stays open, requests fail.
    revoked = true;
    vts.inject([{ id: 'FaceAngleX', value: 1 }]);
    await vi.advanceTimersByTimeAsync(5);
    expect(vts.connected).toBe(false);
    expect(vts.model).toBeNull();

    await vi.advanceTimersByTimeAsync(3_100);
    expect(vts.state).toBe('connected');
    expect(asks).toBe(1);
    expect(storage.map.get('refx-bonk:vts-token')).toBe('new');
    expect(sockets.length).toBe(2);
  });

  it('never says “connected, no model” as the connection goes (the overlay would take it as an unload)', async () => {
    vi.useFakeTimers();
    const sockets: FakeSocket[] = [];
    const storage = memoryStorage();
    storage.setItem('refx-bonk:vts-token', 'tok');
    let revoked = false;
    const handler: Handler = (message) => {
      if (revoked && message.messageType === 'InjectParameterDataRequest') {
        return answer(message, 'APIError', { errorID: 50, message: 'Access was revoked.' });
      }
      switch (message.messageType) {
        case 'AuthenticationRequest':
          return answer(message, 'AuthenticationResponse', { authenticated: true });
        case 'CurrentModelRequest':
          return answer(message, 'CurrentModelResponse', {
            modelLoaded: true,
            modelName: 'Hopps',
            modelID: 'abc123',
            modelPosition: { positionX: 0, positionY: 0, rotation: 0, size: 0 },
          });
        default:
          return answer(message, 'OK', {});
      }
    };
    const seen: string[] = [];
    const vts = new VtsClient({
      port: 8001,
      storage,
      WebSocketImpl: fakeVts({ handler, sockets }),
      onChange: () => seen.push(`${vts.connected ? 'connected' : vts.state} ${vts.model?.id ?? 'none'}`),
    });
    client = vts;
    const goes = async (drop: () => void) => {
      await vi.advanceTimersByTimeAsync(3_200);
      expect(vts.model?.id).toBe('abc123');
      seen.length = 0;
      drop();
      await vi.advanceTimersByTimeAsync(2);
      // It stopped counting as connected before the model went (logged in
      // again later, it's "connected, no model" until the model is read: fine).
      const away = seen.findIndex((line) => !line.startsWith('connected'));
      expect(away).toBeGreaterThanOrEqual(0);
      expect(seen.slice(0, away)).not.toContain('connected none');
    };
    vts.start();
    // VTube Studio closes the socket.
    await goes(() => sockets.at(-1)!.close());
    // The plugin is revoked.
    await goes(() => {
      revoked = true;
      vts.inject([{ id: 'FaceAngleX', value: 1 }]);
    });
    revoked = false;
    // The port setting changes.
    await goes(() => vts.setPort(8002));
  });

  it('an auth error during the Allow popup does not reconnect', async () => {
    vi.useFakeTimers();
    const sockets: FakeSocket[] = [];
    const handler: Handler = (message) =>
      message.messageType === 'AuthenticationTokenRequest'
        ? answer(message, 'APIError', { errorID: 50, message: 'The user denied API access.' })
        : answer(message, 'OK', {});
    const vts = new VtsClient({ port: 8001, storage: memoryStorage(), WebSocketImpl: fakeVts({ handler, sockets }) });
    client = vts;
    vts.start();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(vts.state).toBe('denied');
    expect(sockets).toHaveLength(1);
  });

  it('goes offline when nothing answers, and keeps trying', async () => {
    vi.useFakeTimers();
    const sockets: FakeSocket[] = [];
    const vts = new VtsClient({
      port: 8001,
      storage: memoryStorage(),
      WebSocketImpl: fakeVts({ refuse: () => true, handler: () => undefined, sockets }),
    });
    client = vts;
    vts.start();
    expect(vts.state).toBe('connecting');
    await vi.advanceTimersByTimeAsync(10);
    expect(vts.state).toBe('offline');
    expect(sockets).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(3_100);
    expect(sockets.length).toBeGreaterThanOrEqual(3);
  });

  it('reconnects on a new port', async () => {
    vi.useFakeTimers();
    const sockets: FakeSocket[] = [];
    const vts = new VtsClient({
      port: 8001,
      storage: memoryStorage(),
      WebSocketImpl: fakeVts({ refuse: () => true, handler: () => undefined, sockets }),
    });
    client = vts;
    vts.start();
    await vi.advanceTimersByTimeAsync(10);
    vts.setPort(8002);
    expect(sockets.at(-1)?.url).toBe('ws://localhost:8002');
  });

  it('reads the model’s hotkeys with the model, presses them and switches expressions', async () => {
    const sockets: FakeSocket[] = [];
    const storage = memoryStorage();
    storage.setItem('refx-bonk:vts-token', 'tok');
    let hotkeys: Record<string, unknown>[] = [
      { name: 'Anim Shake', type: 'TriggerAnimation', file: 'Anim Shake.motion3.json', hotkeyID: 'ffcf66d18fb44cefb50bc8dcd9fd2fa3' },
    ];
    const handler: Handler = (message) => {
      switch (message.messageType) {
        case 'AuthenticationRequest':
          return answer(message, 'AuthenticationResponse', { authenticated: true });
        case 'CurrentModelRequest':
          return answer(message, 'CurrentModelResponse', { modelLoaded: true, modelName: 'Type-H4', modelID: 'daaff196af93411eaef012b378a11672' });
        case 'HotkeysInCurrentModelRequest':
          return answer(message, 'HotkeysInCurrentModelResponse', {
            modelLoaded: true,
            modelID: 'daaff196af93411eaef012b378a11672',
            availableHotkeys: hotkeys,
          });
        case 'ExpressionStateRequest':
          return answer(message, 'ExpressionStateResponse', {
            modelLoaded: true,
            expressions: [
              { name: 'INTERACT - Squeeze', file: 'INTERACT - Squeeze.exp3.json', active: true },
              { name: 'EXP - Hair OFF', file: 'EXP - Hair OFF.exp3.json', active: false },
            ],
          });
        default:
          return answer(message, `${message.messageType.replace(/Request$/, '')}Response`, {});
      }
    };
    const vts = new VtsClient({ port: 8001, storage, WebSocketImpl: fakeVts({ handler, sockets }) });
    client = vts;
    vts.start();
    await until(() => vts.hotkeys !== null);
    expect(vts.hotkeys).toEqual([
      { id: 'ffcf66d18fb44cefb50bc8dcd9fd2fa3', name: 'Anim Shake', type: 'TriggerAnimation', file: 'Anim Shake.motion3.json' },
    ]);

    await vts.triggerHotkey('ffcf66d18fb44cefb50bc8dcd9fd2fa3');
    await vts.setExpression('EXP - Hair OFF.exp3.json', true);
    const live = sockets[0]!;
    expect(live.sent.find((m) => m.messageType === 'HotkeyTriggerRequest')?.data).toEqual({
      hotkeyID: 'ffcf66d18fb44cefb50bc8dcd9fd2fa3',
    });
    expect(live.sent.find((m) => m.messageType === 'ExpressionActivationRequest')?.data).toEqual({
      expressionFile: 'EXP - Hair OFF.exp3.json',
      active: true,
    });

    // A hotkey added in VTube Studio shows up when the list is read again.
    hotkeys = [...hotkeys, { name: 'Anim Gift', type: 'TriggerAnimation', file: 'Anim Gift.motion3.json', hotkeyID: 'a13db8ebdabb419b96be82a9a9d3ad81' }];
    expect((await vts.refreshHotkeys())?.map((h) => h.name)).toEqual(['Anim Shake', 'Anim Gift']);

    // Which expressions are on (for the dashboard's Reset model).
    expect(await vts.activeExpressionFiles()).toEqual(['INTERACT - Squeeze.exp3.json']);
    expect(live.sent.find((m) => m.messageType === 'ExpressionStateRequest')?.data).toEqual({ details: false });

    // No model: no hotkeys.
    live.emit('ModelLoadedEvent', { modelLoaded: false });
    expect(vts.hotkeys).toBeNull();
  });
});
