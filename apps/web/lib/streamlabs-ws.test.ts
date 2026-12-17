import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  SLOBS_EVENTS,
  StreamlabsClient,
  encodeSockJs,
  parseSockJsFrame,
  readSlobsAudio,
  readSlobsItems,
  readSlobsMessage,
  readSlobsScenes,
  slobsPromiseId,
  slobsRejectionReason,
  slobsRequest,
  slobsStreamPlan,
  slobsStreaming,
  sockJsUrl,
  type StreamlabsSocket,
} from './streamlabs-ws';

describe('SockJS frames', () => {
  it('builds a WebSocket address the way the SockJS client does', () => {
    expect(sockJsUrl('127.0.0.1', 59650, () => 0)).toBe(
      'ws://127.0.0.1:59650/api/000/aaaaaaaa/websocket',
    );
    expect(sockJsUrl('localhost', 59651, () => 0.999999)).toBe(
      'ws://localhost:59651/api/999/99999999/websocket',
    );
    expect(sockJsUrl('127.0.0.1')).toMatch(
      /^ws:\/\/127\.0\.0\.1:59650\/api\/\d{3}\/[a-z0-9]{8}\/websocket$/,
    );
  });

  it('reads open, heartbeat, message and close frames', () => {
    expect(parseSockJsFrame('o')).toEqual({ type: 'open' });
    expect(parseSockJsFrame('h')).toEqual({ type: 'heartbeat' });
    expect(
      parseSockJsFrame('a["{\\"id\\":1,\\"result\\":true}","{\\"id\\":2,\\"result\\":[]}"]'),
    ).toEqual({
      type: 'messages',
      messages: [
        { id: 1, result: true },
        { id: 2, result: [] },
      ],
    });
    expect(parseSockJsFrame('m"{\\"id\\":3,\\"result\\":null}"')).toEqual({
      type: 'messages',
      messages: [{ id: 3, result: null }],
    });
    expect(parseSockJsFrame('c[3000,"Go away!"]')).toEqual({
      type: 'close',
      code: 3000,
      reason: 'Go away!',
    });
  });

  it('skips what isn’t a frame or isn’t JSON inside one', () => {
    expect(parseSockJsFrame('')).toBeNull();
    expect(parseSockJsFrame(42)).toBeNull();
    expect(parseSockJsFrame('x[]')).toBeNull();
    expect(parseSockJsFrame('a{not json')).toBeNull();
    expect(parseSockJsFrame('a["nope",7,"{\\"id\\":1,\\"result\\":1}"]')).toEqual({
      type: 'messages',
      messages: [{ id: 1, result: 1 }],
    });
    expect(parseSockJsFrame('c')).toEqual({ type: 'close', code: 1000, reason: '' });
  });

  it('sends a JSON array holding the message’s JSON text', () => {
    const request = slobsRequest(7, 'ScenesService', 'makeSceneActive', ['scene-1']);
    expect(request).toEqual({
      jsonrpc: '2.0',
      id: 7,
      method: 'makeSceneActive',
      params: { resource: 'ScenesService', args: ['scene-1'] },
    });
    const sent = encodeSockJs(request);
    expect(JSON.parse(JSON.parse(sent)[0] as string)).toEqual(request);
    // What we send reads back as a message frame.
    expect(parseSockJsFrame(`a${sent}`)).toEqual({ type: 'messages', messages: [request] });
  });
});

describe('JSON-RPC messages', () => {
  it('tells answers, errors and events apart', () => {
    expect(readSlobsMessage({ jsonrpc: '2.0', id: 4, result: [1] })).toEqual({
      kind: 'result',
      id: 4,
      result: [1],
    });
    expect(readSlobsMessage({ jsonrpc: '2.0', id: 4, result: null })).toEqual({
      kind: 'result',
      id: 4,
      result: null,
    });
    expect(
      readSlobsMessage({
        jsonrpc: '2.0',
        id: 5,
        error: { code: -32600, message: ' Invalid token ' },
      }),
    ).toEqual({ kind: 'error', id: 5, message: 'Invalid token' });
    expect(
      readSlobsMessage({
        jsonrpc: '2.0',
        id: null,
        result: {
          _type: 'EVENT',
          emitter: 'STREAM',
          resourceId: 'ScenesService.sceneSwitched',
          data: { id: 's2', name: 'BRB' },
        },
      }),
    ).toEqual({
      kind: 'event',
      resourceId: 'ScenesService.sceneSwitched',
      data: { id: 's2', name: 'BRB' },
    });
    expect(readSlobsMessage({ jsonrpc: '2.0', result: true })).toBeNull();
    expect(readSlobsMessage('x')).toBeNull();
  });

  it('reads a promise answer and how the promise went', () => {
    expect(slobsPromiseId({ _type: 'SUBSCRIPTION', emitter: 'PROMISE', resourceId: 'p1' })).toBe(
      'p1',
    );
    // An event subscription is a result like any other.
    expect(
      slobsPromiseId({ _type: 'SUBSCRIPTION', emitter: 'STREAM', resourceId: 'x' }),
    ).toBeNull();
    expect(slobsPromiseId(null)).toBeNull();
    expect(
      readSlobsMessage({
        jsonrpc: '2.0',
        id: null,
        result: {
          _type: 'EVENT',
          emitter: 'PROMISE',
          resourceId: 'p1',
          isRejected: true,
          data: { message: 'Not logged in' },
        },
      }),
    ).toEqual({
      kind: 'promise',
      resourceId: 'p1',
      rejected: true,
      data: { message: 'Not logged in' },
    });
    expect(slobsRejectionReason({ message: ' Not logged in ' })).toBe('Not logged in');
    expect(slobsRejectionReason('Nope')).toBe('Nope');
    expect(slobsRejectionReason({})).toBe('');
  });

  it('reads scenes, audio sources and scene items, folders left out', () => {
    expect(
      readSlobsScenes([
        { id: 's1', name: 'Live', resourceId: 'Scene["s1"]' },
        { id: 's2', name: 'BRB' },
        { name: 'x' },
      ]),
    ).toEqual([
      { id: 's1', name: 'Live', resourceId: 'Scene["s1"]' },
      { id: 's2', name: 'BRB', resourceId: 'Scene["s2"]' },
    ]);
    expect(
      readSlobsAudio([{ sourceId: 'mic', name: 'Mic/Aux', muted: true }, { name: 'x' }]),
    ).toEqual([{ sourceId: 'mic', name: 'Mic/Aux', muted: true, resourceId: null }]);
    const live = { id: 's1', name: 'Live', resourceId: 'Scene["s1"]' };
    expect(
      readSlobsItems(live, [
        { sceneItemId: 'i1', sourceId: 'cam', name: 'Cam', visible: true, sceneNodeType: 'item' },
        { id: 'f1', name: 'Folder', sceneNodeType: 'folder' },
      ]),
    ).toEqual([
      {
        sceneId: 's1',
        scene: 'Live',
        sceneItemId: 'i1',
        source: 'Cam',
        visible: true,
        resourceId: 'SceneItem["s1","i1","cam"]',
      },
    ]);
  });
});

describe('going live and ending the stream with one toggle', () => {
  it('only toggles the way the button says', () => {
    expect(slobsStreamPlan('start', 'offline')).toEqual({ toggle: true });
    expect(slobsStreamPlan('start', 'live')).toEqual({
      toggle: false,
      message: 'You’re already live.',
    });
    expect(slobsStreamPlan('start', 'reconnecting').toggle).toBe(false);
    expect(slobsStreamPlan('start', 'ending').toggle).toBe(false);
    expect(slobsStreamPlan('start', undefined).toggle).toBe(false);
    expect(slobsStreamPlan('stop', 'live')).toEqual({ toggle: true });
    expect(slobsStreamPlan('stop', 'starting')).toEqual({ toggle: true });
    expect(slobsStreamPlan('stop', 'reconnecting')).toEqual({ toggle: true });
    expect(slobsStreamPlan('stop', 'offline')).toEqual({
      toggle: false,
      message: 'You’re not live right now.',
    });
    expect(slobsStreamPlan('stop', 'ending').toggle).toBe(false);
    expect(slobsStreaming('live')).toBe(true);
    expect(slobsStreaming('ending')).toBe(false);
    expect(slobsStreaming('offline')).toBe(false);
  });
});

// ── The client against a fake Streamlabs Desktop ────────────────────────────

const TOKEN = 'tok-3f9a1c';

interface FakeOptions {
  /** Never say hello on these hosts (nothing listening). */
  deadHosts?: string[];
  /** SourcesService.setMuted isn't there (some versions): the audio source's own is used. */
  noSourcesSetMuted?: boolean;
  /**
   * Answer toggleStreaming the way Streamlabs does for a method that returns a
   * Promise: a PROMISE subscription first, then how it went (or, 'silent', never).
   */
  togglePromise?: 'resolve' | 'reject' | 'silent';
  /** Hold the answers to these calls until release() (answered as they were when asked). */
  hold?: (call: Call) => boolean;
}

type Call = { resource: string; method: string; args: unknown[] };

function fakeStreamlabs(options: FakeOptions = {}) {
  const state = {
    activeSceneId: 's1',
    streamingStatus: 'live' as string,
    scenes: [
      { id: 's1', name: 'Live', resourceId: 'Scene["s1"]' },
      { id: 's2', name: 'BRB', resourceId: 'Scene["s2"]' },
    ],
    items: {
      s1: [
        {
          sceneItemId: 'i1',
          sourceId: 'cam',
          name: 'Cam',
          visible: true,
          resourceId: 'SceneItem["s1","i1","cam"]',
        },
      ],
      s2: [] as Record<string, unknown>[],
    } as Record<string, Record<string, unknown>[]>,
    audio: [
      { sourceId: 'mic', name: 'Mic/Aux', muted: false, resourceId: 'AudioSource["mic"]' },
      { sourceId: 'desk', name: 'Desktop Audio', muted: false, resourceId: 'AudioSource["desk"]' },
    ],
  };
  const calls: Call[] = [];
  const urls: string[] = [];
  const held: (() => void)[] = [];
  let promiseCount = 0;
  const sockets: (StreamlabsSocket & { authed: boolean })[] = [];

  const answer = (
    socket: { authed: boolean },
    call: Call,
  ): { result: unknown } | { error: string } => {
    const { resource, method, args } = call;
    if (resource === 'TcpServerService' && method === 'auth') {
      if (args[0] !== TOKEN) return { error: 'Invalid token' };
      socket.authed = true;
      return { result: true };
    }
    if (!socket.authed) return { error: 'Authorization required' };
    if (SLOBS_EVENTS.some(([service, event]) => service === resource && event === method)) {
      return {
        result: { _type: 'SUBSCRIPTION', resourceId: `${resource}.${method}`, emitter: 'STREAM' },
      };
    }
    switch (`${resource}.${method}`) {
      case 'ScenesService.getScenes':
        return { result: state.scenes };
      case 'ScenesService.activeSceneId':
        return { result: state.activeSceneId };
      case 'ScenesService.makeSceneActive': {
        if (!state.scenes.some((scene) => scene.id === args[0])) return { result: false };
        state.activeSceneId = args[0] as string;
        return { result: true };
      }
      case 'AudioService.getSources':
        return { result: state.audio };
      case 'SourcesService.setMuted': {
        if (options.noSourcesSetMuted) return { error: 'setMuted is not a function' };
        const source = state.audio.find((entry) => entry.sourceId === args[0]);
        if (source) source.muted = args[1] === true;
        return { result: null };
      }
      case 'StreamingService.getModel':
        return { result: { streamingStatus: state.streamingStatus } };
      case 'StreamingService.toggleStreaming': {
        if (!options.togglePromise) {
          state.streamingStatus = state.streamingStatus === 'offline' ? 'starting' : 'ending';
          return { result: null };
        }
        promiseCount += 1;
        const resourceId = `promise-${promiseCount}`;
        const outcome = options.togglePromise;
        if (outcome !== 'silent') {
          // After the subscription answer, as Streamlabs sends it once the promise settles.
          setTimeout(() => {
            if (outcome === 'resolve') {
              state.streamingStatus = state.streamingStatus === 'offline' ? 'starting' : 'ending';
            }
            sockets.at(-1)?.onmessage?.({
              data: `a${encodeSockJs({
                jsonrpc: '2.0',
                id: null,
                result: {
                  _type: 'EVENT',
                  emitter: 'PROMISE',
                  resourceId,
                  isRejected: outcome === 'reject',
                  data: outcome === 'reject' ? { message: 'You need to log in first' } : null,
                },
              })}`,
            });
          }, 0);
        }
        return { result: { _type: 'SUBSCRIPTION', emitter: 'PROMISE', resourceId } };
      }
      default:
        break;
    }
    const sceneId = state.scenes.find((scene) => scene.resourceId === resource)?.id;
    if (sceneId && method === 'getItems') return { result: state.items[sceneId] ?? [] };
    const audio = state.audio.find((entry) => entry.resourceId === resource);
    if (audio && method === 'setMuted') {
      audio.muted = args[0] === true;
      return { result: null };
    }
    for (const list of Object.values(state.items)) {
      const item = list.find((entry) => entry.resourceId === resource);
      if (item && method === 'setVisibility') {
        item.visible = args[0] === true;
        return { result: null };
      }
    }
    return { error: `No ${method} on ${resource}` };
  };

  const connect = (url: string): StreamlabsSocket => {
    urls.push(url);
    const host = new URL(url.replace(/^ws:/, 'http:')).hostname;
    const socket: StreamlabsSocket & { authed: boolean } = {
      authed: false,
      readyState: 1,
      onopen: null,
      onmessage: null,
      onclose: null,
      onerror: null,
      send(data: string) {
        const frame = parseSockJsFrame(`a${data}`);
        if (frame?.type !== 'messages') throw new Error(`Bad frame ${data}`);
        for (const message of frame.messages) {
          const request = message as {
            id: number;
            method: string;
            params: { resource: string; args: unknown[] };
          };
          const call = {
            resource: request.params.resource,
            method: request.method,
            args: request.params.args,
          };
          calls.push(call);
          const reply = answer(socket, call);
          const body =
            'error' in reply
              ? { jsonrpc: '2.0', id: request.id, error: { code: -32600, message: reply.error } }
              : { jsonrpc: '2.0', id: request.id, result: reply.result };
          const data = `a${encodeSockJs(body)}`;
          const deliver = () => socket.onmessage?.({ data });
          if (options.hold?.(call)) held.push(deliver);
          else queueMicrotask(deliver);
        }
      },
      close() {},
    };
    sockets.push(socket);
    queueMicrotask(() => {
      if (options.deadHosts?.includes(host)) socket.onclose?.({ code: 1006 });
      else socket.onmessage?.({ data: 'o' });
    });
    return socket;
  };

  /** Streamlabs telling a subscriber something happened. */
  const emit = (resourceId: string, data: unknown) => {
    const socket = sockets.at(-1);
    socket?.onmessage?.({
      data: `a${encodeSockJs({
        jsonrpc: '2.0',
        id: null,
        result: { _type: 'EVENT', emitter: 'STREAM', resourceId, data },
      })}`,
    });
  };
  /** Streamlabs going away (closed, or its API switched off). */
  const drop = () => sockets.at(-1)?.onclose?.({ code: 1006 });

  /** Send the held answers. */
  const release = () => {
    for (const deliver of held.splice(0)) deliver();
  };

  return { state, calls, urls, connect, emit, drop, release };
}

const flush = async () => {
  for (let i = 0; i < 30; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};

describe('StreamlabsClient', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('signs in with the token, reads Streamlabs by name and keeps the token out of the status', async () => {
    const slobs = fakeStreamlabs();
    const onChange = vi.fn();
    const client = new StreamlabsClient({ token: TOKEN, connect: slobs.connect, onChange });
    client.start();
    await flush();

    expect(slobs.urls[0]).toMatch(
      /^ws:\/\/127\.0\.0\.1:59650\/api\/\d{3}\/[a-z0-9]{8}\/websocket$/,
    );
    expect(slobs.calls[0]).toEqual({ resource: 'TcpServerService', method: 'auth', args: [TOKEN] });
    expect(client.state).toBe('connected');
    expect(client.status()).toEqual({
      app: 'streamlabs',
      state: 'connected',
      scene: 'Live',
      scenes: ['Live', 'BRB'],
      inputs: [
        { name: 'Mic/Aux', muted: false },
        { name: 'Desktop Audio', muted: false },
      ],
      media: [],
      items: [{ scene: 'Live', source: 'Cam', id: 0, enabled: true }],
      streaming: true,
    });
    expect(JSON.stringify(client.status())).not.toContain(TOKEN);
    expect(onChange).toHaveBeenCalled();
    // It listens to the events the deck shows.
    expect(slobs.calls).toContainEqual({
      resource: 'ScenesService',
      method: 'sceneSwitched',
      args: [],
    });
    expect(slobs.calls).toContainEqual({
      resource: 'StreamingService',
      method: 'streamingStatusChange',
      args: [],
    });
    client.stop();
  });

  it('switches scenes by name', async () => {
    const slobs = fakeStreamlabs();
    const client = new StreamlabsClient({ token: TOKEN, connect: slobs.connect });
    client.start();
    await flush();
    expect(await client.run({ type: 'scene', scene: 'BRB' })).toEqual({
      ok: true,
      message: 'Switched to “BRB”.',
    });
    expect(slobs.calls).toContainEqual({
      resource: 'ScenesService',
      method: 'makeSceneActive',
      args: ['s2'],
    });
    expect(slobs.state.activeSceneId).toBe('s2');
    expect(client.status().scene).toBe('BRB');
    expect(await client.run({ type: 'scene', scene: 'Nope' })).toEqual({
      ok: false,
      message: 'Streamlabs has no scene called “Nope”.',
    });
    // A scene added since the last read is found by reading again.
    slobs.state.scenes.push({ id: 's3', name: 'Ending', resourceId: 'Scene["s3"]' });
    expect((await client.run({ type: 'scene', scene: 'Ending' })).ok).toBe(true);
    expect(slobs.state.activeSceneId).toBe('s3');
    client.stop();
  });

  it('mutes, unmutes and toggles audio by name, reading the mute state first', async () => {
    const slobs = fakeStreamlabs();
    const client = new StreamlabsClient({ token: TOKEN, connect: slobs.connect });
    client.start();
    await flush();
    expect(await client.run({ type: 'mute', input: 'Mic/Aux', mode: 'toggle' })).toEqual({
      ok: true,
      message: 'Mic/Aux muted.',
    });
    expect(slobs.calls).toContainEqual({
      resource: 'SourcesService',
      method: 'setMuted',
      args: ['mic', true],
    });
    expect(client.status().inputs[0]).toEqual({ name: 'Mic/Aux', muted: true });
    // Unmuted in Streamlabs itself since: the toggle goes by what it is now.
    slobs.state.audio[0]!.muted = false;
    expect((await client.run({ type: 'mute', input: 'Mic/Aux', mode: 'toggle' })).message).toBe(
      'Mic/Aux muted.',
    );
    expect(await client.run({ type: 'mute', input: 'Mic/Aux', mode: 'unmute' })).toEqual({
      ok: true,
      message: 'Mic/Aux unmuted.',
    });
    expect(slobs.state.audio[0]!.muted).toBe(false);
    expect(await client.run({ type: 'mute', input: 'Desktop Audio', mode: 'mute' })).toEqual({
      ok: true,
      message: 'Desktop Audio muted.',
    });
    expect(await client.run({ type: 'mute', input: 'Kazoo', mode: 'mute' })).toEqual({
      ok: false,
      message: 'Streamlabs has no audio source called “Kazoo”.',
    });
    client.stop();
  });

  it('uses the audio source’s own setMuted when SourcesService has none', async () => {
    const slobs = fakeStreamlabs({ noSourcesSetMuted: true });
    const client = new StreamlabsClient({ token: TOKEN, connect: slobs.connect });
    client.start();
    await flush();
    expect((await client.run({ type: 'mute', input: 'Mic/Aux', mode: 'mute' })).ok).toBe(true);
    expect(slobs.calls).toContainEqual({
      resource: 'AudioSource["mic"]',
      method: 'setMuted',
      args: [true],
    });
    expect(slobs.state.audio[0]!.muted).toBe(true);
    client.stop();
  });

  it('shows, hides and toggles a source in a scene by name', async () => {
    const slobs = fakeStreamlabs();
    const client = new StreamlabsClient({ token: TOKEN, connect: slobs.connect });
    client.start();
    await flush();
    expect(
      await client.run({ type: 'source', scene: 'Live', source: 'Cam', mode: 'toggle' }),
    ).toEqual({
      ok: true,
      message: '“Cam” hidden.',
    });
    expect(slobs.calls).toContainEqual({
      resource: 'SceneItem["s1","i1","cam"]',
      method: 'setVisibility',
      args: [false],
    });
    expect(client.status().items[0]).toMatchObject({ source: 'Cam', enabled: false });
    expect(
      (await client.run({ type: 'source', scene: 'Live', source: 'Cam', mode: 'show' })).message,
    ).toBe('“Cam” shown.');
    expect(slobs.state.items.s1![0]!.visible).toBe(true);
    expect(await client.run({ type: 'source', scene: 'BRB', source: 'Cam', mode: 'show' })).toEqual(
      {
        ok: false,
        message: 'Streamlabs has no source “Cam” in “BRB”.',
      },
    );
    client.stop();
  });

  it('only goes live from offline and only ends a live stream', async () => {
    const slobs = fakeStreamlabs();
    const client = new StreamlabsClient({ token: TOKEN, connect: slobs.connect });
    client.start();
    await flush();
    const toggles = () => slobs.calls.filter((call) => call.method === 'toggleStreaming').length;

    // Already live: Go Live must not toggle (that would end the stream).
    expect(await client.run({ type: 'stream', mode: 'start' })).toEqual({
      ok: false,
      message: 'You’re already live.',
    });
    expect(toggles()).toBe(0);

    expect(await client.run({ type: 'stream', mode: 'stop' })).toEqual({
      ok: true,
      message: 'Stream ended.',
    });
    expect(toggles()).toBe(1);
    expect(client.status().streaming).toBe(false);

    // Ending, then offline: End Stream again must not toggle (that would go live).
    expect((await client.run({ type: 'stream', mode: 'stop' })).ok).toBe(false);
    slobs.state.streamingStatus = 'offline';
    expect(await client.run({ type: 'stream', mode: 'stop' })).toEqual({
      ok: false,
      message: 'You’re not live right now.',
    });
    expect(toggles()).toBe(1);

    expect(await client.run({ type: 'stream', mode: 'start' })).toEqual({
      ok: true,
      message: 'Going live…',
    });
    expect(toggles()).toBe(2);
    expect(client.status().streaming).toBe(true);
    client.stop();
  });

  it('waits for toggleStreaming’s promise, and says so when Streamlabs refuses', async () => {
    const slobs = fakeStreamlabs({ togglePromise: 'reject' });
    slobs.state.streamingStatus = 'offline';
    const client = new StreamlabsClient({ token: TOKEN, connect: slobs.connect });
    client.start();
    await flush();
    expect(await client.run({ type: 'stream', mode: 'start' })).toEqual({
      ok: false,
      message: 'Streamlabs didn’t go live: You need to log in first',
    });
    // Not shown as live on a guess.
    expect(client.status().streaming).toBe(false);
    client.stop();

    const fine = fakeStreamlabs({ togglePromise: 'resolve' });
    fine.state.streamingStatus = 'offline';
    const other = new StreamlabsClient({ token: TOKEN, connect: fine.connect });
    other.start();
    await flush();
    expect(await other.run({ type: 'stream', mode: 'start' })).toEqual({
      ok: true,
      message: 'Going live…',
    });
    expect(fine.state.streamingStatus).toBe('starting');
    expect(other.status().streaming).toBe(true);
    other.stop();
  });

  it('says when Streamlabs never says how going live went', async () => {
    vi.useFakeTimers();
    const slobs = fakeStreamlabs({ togglePromise: 'silent' });
    slobs.state.streamingStatus = 'offline';
    const client = new StreamlabsClient({ token: TOKEN, connect: slobs.connect });
    client.start();
    await vi.advanceTimersByTimeAsync(0);
    const press = client.run({ type: 'stream', mode: 'start' });
    // Still waiting well past an ordinary request's time limit.
    await vi.advanceTimersByTimeAsync(10_000);
    let settled = false;
    void press.then(() => {
      settled = true;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(21_000);
    expect(await press).toEqual({
      ok: false,
      message: 'Streamlabs hasn’t said whether it went live. Check Streamlabs Desktop.',
    });
    expect(client.status().streaming).toBe(false);
    client.stop();
  });

  it('doesn’t let a full read that started earlier undo an event', async () => {
    let holding = false;
    const slobs = fakeStreamlabs({
      hold: (call) => holding && call.resource === 'AudioService' && call.method === 'getSources',
    });
    const client = new StreamlabsClient({ token: TOKEN, connect: slobs.connect });
    client.start();
    await flush();
    holding = true;
    const refreshing = client.refresh();
    await flush();
    // Muted after the read asked (its answer still says unmuted).
    slobs.state.audio[0]!.muted = true;
    slobs.emit('SourcesService.sourceUpdated', { sourceId: 'mic', name: 'Mic/Aux', muted: true });
    expect(client.status().inputs[0]).toEqual({ name: 'Mic/Aux', muted: true });
    holding = false;
    slobs.release();
    await refreshing;
    expect(client.status().inputs[0]).toEqual({ name: 'Mic/Aux', muted: true });
    client.stop();
  });

  it('answers media buttons without sending anything', async () => {
    const slobs = fakeStreamlabs();
    const client = new StreamlabsClient({ token: TOKEN, connect: slobs.connect });
    client.start();
    await flush();
    const before = slobs.calls.length;
    expect(await client.run({ type: 'media', input: 'BGM', mode: 'toggle' })).toEqual({
      ok: false,
      message: 'Streamlabs Desktop can’t control media from outside.',
    });
    expect(slobs.calls.length).toBe(before);
    client.stop();
  });

  it('keeps in step with Streamlabs’ events', async () => {
    const slobs = fakeStreamlabs();
    const onChange = vi.fn();
    const client = new StreamlabsClient({ token: TOKEN, connect: slobs.connect, onChange });
    client.start();
    await flush();
    onChange.mockClear();
    slobs.emit('ScenesService.sceneSwitched', { id: 's2', name: 'BRB' });
    expect(client.status().scene).toBe('BRB');
    slobs.emit('SourcesService.sourceUpdated', { sourceId: 'mic', name: 'Mic/Aux', muted: true });
    expect(client.status().inputs[0]).toEqual({ name: 'Mic/Aux', muted: true });
    slobs.emit('ScenesService.itemUpdated', {
      sceneItemId: 'i1',
      sceneId: 's1',
      name: 'Cam',
      visible: false,
    });
    expect(client.status().items[0]!.enabled).toBe(false);
    slobs.emit('StreamingService.streamingStatusChange', 'offline');
    expect(client.status().streaming).toBe(false);
    expect(onChange).toHaveBeenCalledTimes(4);
    client.stop();
  });

  it('says the token is wrong, and answers presses without sending them', async () => {
    const slobs = fakeStreamlabs();
    const client = new StreamlabsClient({ token: 'wrong', connect: slobs.connect });
    client.start();
    await flush();
    expect(client.state).toBe('auth-failed');
    const before = slobs.calls.length;
    const result = await client.run({ type: 'stream', mode: 'stop' });
    expect(result).toEqual({
      ok: false,
      message:
        'Streamlabs turned the overlay’s API token down. Copy the overlay link from the Frog Deck page again.',
    });
    expect(slobs.calls.length).toBe(before);
    expect(client.status()).toMatchObject({
      app: 'streamlabs',
      state: 'auth-failed',
      scenes: [],
      inputs: [],
    });
    client.stop();
  });

  it('tries localhost when 127.0.0.1 doesn’t answer, then waits and tries again', async () => {
    vi.useFakeTimers();
    const slobs = fakeStreamlabs({ deadHosts: ['127.0.0.1', 'localhost'] });
    const client = new StreamlabsClient({ token: TOKEN, connect: slobs.connect, port: 59651 });
    client.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(slobs.urls.map((url) => new URL(url.replace(/^ws:/, 'http:')).host)).toEqual([
      '127.0.0.1:59651',
      'localhost:59651',
    ]);
    expect(client.state).toBe('unreachable');
    expect((await client.run({ type: 'scene', scene: 'Live' })).message).toMatch(
      /can’t reach Streamlabs/,
    );
    await vi.advanceTimersByTimeAsync(2_100);
    expect(slobs.urls).toHaveLength(4);
    client.stop();
  });

  it('reconnects when Streamlabs goes away and comes back', async () => {
    vi.useFakeTimers();
    const slobs = fakeStreamlabs();
    const client = new StreamlabsClient({ token: TOKEN, connect: slobs.connect });
    client.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(client.state).toBe('connected');
    slobs.drop();
    expect(client.state).toBe('unreachable');
    expect(client.status().scenes).toEqual([]);
    await vi.advanceTimersByTimeAsync(2_100);
    expect(slobs.urls).toHaveLength(2);
    expect(client.state).toBe('connected');
    expect(client.status().scene).toBe('Live');
    client.stop();
  });

  it('gives up on a socket that never says hello', async () => {
    vi.useFakeTimers();
    const silent = (url: string): StreamlabsSocket => {
      void url;
      return {
        readyState: 0,
        onopen: null,
        onmessage: null,
        onclose: null,
        onerror: null,
        send() {},
        close() {},
      };
    };
    const opened: string[] = [];
    const client = new StreamlabsClient({
      token: TOKEN,
      connect: (url) => {
        opened.push(url);
        return silent(url);
      },
    });
    client.start();
    await vi.advanceTimersByTimeAsync(5_100);
    expect(opened).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(client.state).toBe('unreachable');
    client.stop();
  });
});
