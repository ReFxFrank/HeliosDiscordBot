import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  OBS_CLOSE_AUTH_FAILED,
  OBS_EVENT_SUBSCRIPTIONS,
  OBS_OP,
  ObsClient,
  obsAuthentication,
  obsCommandRequest,
  obsDoneMessage,
  obsErrorMessage,
  obsIdentifyMessage,
  obsMediaAction,
  obsMediaState,
  obsRequestMessage,
  obsSourceTarget,
  parseObsMessage,
  type ObsSocket,
} from './obs-ws';

/** obs-websocket's documented sign-in, worked out with Node's own crypto. */
function nodeAuth(password: string, salt: string, challenge: string): string {
  const secret = createHash('sha256')
    .update(password + salt)
    .digest('base64');
  return createHash('sha256')
    .update(secret + challenge)
    .digest('base64');
}

describe('signing in to OBS', () => {
  it('builds the authentication string the way obs-websocket 5 expects', async () => {
    const salt = 'lM1GncleQOaCu9lT1yeUZhFYnqhsLLP1G5lAGo3ixaI=';
    const challenge = '+IxH4CnCiqpX1rM9scsNynZzbOe4KhDeYcTNS3PDaeY=';
    expect(await obsAuthentication('supersecretpassword', salt, challenge)).toBe(
      nodeAuth('supersecretpassword', salt, challenge),
    );
    expect(await obsAuthentication('pässwörd 🐸', 'salt', 'challenge')).toBe(
      nodeAuth('pässwörd 🐸', 'salt', 'challenge'),
    );
  });

  it('identifies with the deck’s events, and a password only when OBS asks for one', async () => {
    const withAuth = await obsIdentifyMessage(
      { authentication: { salt: 's', challenge: 'c' } },
      'pw',
    );
    expect(withAuth).toEqual({
      op: OBS_OP.identify,
      d: {
        rpcVersion: 1,
        eventSubscriptions: OBS_EVENT_SUBSCRIPTIONS,
        authentication: nodeAuth('pw', 's', 'c'),
      },
    });
    const open = await obsIdentifyMessage({ obsWebSocketVersion: '5.5.0' }, 'pw');
    expect(open.d).not.toHaveProperty('authentication');
  });

  it('reads OBS messages defensively', () => {
    expect(parseObsMessage('{"op":0,"d":{"rpcVersion":1}}')).toEqual({
      op: 0,
      d: { rpcVersion: 1 },
    });
    expect(parseObsMessage('nope')).toBeNull();
    expect(parseObsMessage('{"op":"0","d":{}}')).toBeNull();
    expect(parseObsMessage(42)).toBeNull();
  });
});

describe('the requests a press makes', () => {
  it('switches scenes, mutes and streams', () => {
    expect(obsCommandRequest({ type: 'scene', scene: 'BRB' })).toEqual({
      requestType: 'SetCurrentProgramScene',
      requestData: { sceneName: 'BRB' },
    });
    expect(obsCommandRequest({ type: 'mute', input: 'Mic/Aux', mode: 'toggle' })).toEqual({
      requestType: 'ToggleInputMute',
      requestData: { inputName: 'Mic/Aux' },
    });
    expect(obsCommandRequest({ type: 'mute', input: 'Mic/Aux', mode: 'unmute' })).toEqual({
      requestType: 'SetInputMute',
      requestData: { inputName: 'Mic/Aux', inputMuted: false },
    });
    expect(obsCommandRequest({ type: 'stream', mode: 'stop' })).toEqual({
      requestType: 'StopStream',
    });
    expect(obsCommandRequest({ type: 'stream', mode: 'start' })).toEqual({
      requestType: 'StartStream',
    });
  });

  it('shows, hides and toggles a source by its id', () => {
    expect(
      obsCommandRequest(
        { type: 'source', scene: 'Live', source: 'Cam', mode: 'toggle' },
        { itemId: 7, itemEnabled: true },
      ),
    ).toEqual({
      requestType: 'SetSceneItemEnabled',
      requestData: { sceneName: 'Live', sceneItemId: 7, sceneItemEnabled: false },
    });
    expect(obsSourceTarget('show', true)).toBe(true);
    expect(obsSourceTarget('hide', null)).toBe(false);
    expect(obsSourceTarget('toggle', false)).toBe(true);
  });

  it('plays, pauses and restarts media', () => {
    expect(obsMediaAction('toggle', 'playing')).toBe('pause');
    expect(obsMediaAction('toggle', 'paused')).toBe('play');
    expect(obsMediaAction('toggle', 'ended')).toBe('restart');
    expect(obsMediaAction('toggle', 'stopped')).toBe('restart');
    expect(obsMediaAction('stop', 'playing')).toBe('stop');
    expect(
      obsCommandRequest({ type: 'media', input: 'BGM', mode: 'toggle' }, { mediaState: 'playing' }),
    ).toEqual({
      requestType: 'TriggerMediaInputAction',
      requestData: { inputName: 'BGM', mediaAction: 'OBS_WEBSOCKET_MEDIA_INPUT_ACTION_PAUSE' },
    });
    expect(obsMediaState('OBS_MEDIA_STATE_PLAYING')).toBe('playing');
    expect(obsMediaState('OBS_MEDIA_STATE_ENDED')).toBe('ended');
    expect(obsMediaState('OBS_MEDIA_STATE_OPENING')).toBe('playing');
    expect(obsMediaState('OBS_MEDIA_STATE_ERROR')).toBe('other');
  });

  it('wraps a request with its id', () => {
    expect(obsRequestMessage({ requestType: 'GetSceneList' }, 'deck-1')).toEqual({
      op: OBS_OP.request,
      d: { requestType: 'GetSceneList', requestId: 'deck-1' },
    });
  });

  it('says what happened in words', () => {
    expect(obsDoneMessage({ type: 'scene', scene: 'Live' })).toBe('Switched to “Live”.');
    expect(
      obsDoneMessage({ type: 'mute', input: 'Mic', mode: 'toggle' }, { inputMuted: true }),
    ).toBe('Mic muted.');
    expect(obsDoneMessage({ type: 'stream', mode: 'stop' })).toBe('Stream ended.');
    expect(obsErrorMessage({ type: 'scene', scene: 'Nope' }, { code: 600 })).toBe(
      'OBS has no scene called “Nope”.',
    );
    expect(obsErrorMessage({ type: 'stream', mode: 'stop' }, { code: 501 })).toBe(
      'You’re not live right now.',
    );
    expect(obsErrorMessage({ type: 'stream', mode: 'start' }, { code: 500 })).toBe(
      'You’re already live.',
    );
    expect(
      obsErrorMessage({ type: 'scene', scene: 'x' }, { code: 999, comment: 'Studio mode' }),
    ).toBe('OBS said: Studio mode');
  });
});

// ── The client against a fake OBS ───────────────────────────────────────────

type Answer = Record<string, unknown> | { error: number; comment?: string };

function fakeObs(answers: Record<string, (data: Record<string, unknown>) => Answer>, auth = true) {
  const sent: {
    requestType?: string;
    requestData?: Record<string, unknown>;
    op: number;
    d: Record<string, unknown>;
  }[] = [];
  let socket: (ObsSocket & { closeWith(code: number): void }) | null = null;
  const connect = (url: string): ObsSocket => {
    expect(url).toBe('ws://127.0.0.1:4455');
    const fake: ObsSocket & { closeWith(code: number): void } = {
      readyState: 1,
      onopen: null,
      onmessage: null,
      onclose: null,
      onerror: null,
      send(data: string) {
        const message = JSON.parse(data) as { op: number; d: Record<string, unknown> };
        sent.push({
          ...message,
          requestType: message.d.requestType as string,
          requestData: message.d.requestData as Record<string, unknown>,
        });
        if (message.op === OBS_OP.identify) {
          queueMicrotask(() =>
            fake.onmessage?.({
              data: JSON.stringify({ op: OBS_OP.identified, d: { negotiatedRpcVersion: 1 } }),
            }),
          );
          return;
        }
        if (message.op !== OBS_OP.request) return;
        const type = message.d.requestType as string;
        const answer = answers[type]?.(
          (message.d.requestData as Record<string, unknown>) ?? {},
        ) ?? { error: 204 };
        const failed = 'error' in answer && typeof answer.error === 'number';
        queueMicrotask(() =>
          fake.onmessage?.({
            data: JSON.stringify({
              op: OBS_OP.requestResponse,
              d: {
                requestType: type,
                requestId: message.d.requestId,
                requestStatus: failed
                  ? {
                      result: false,
                      code: answer.error,
                      comment: (answer as { comment?: string }).comment,
                    }
                  : { result: true, code: 100 },
                responseData: failed ? undefined : answer,
              },
            }),
          }),
        );
      },
      close() {},
      closeWith(code: number) {
        fake.onclose?.({ code });
      },
    };
    socket = fake;
    queueMicrotask(() =>
      fake.onmessage?.({
        data: JSON.stringify({
          op: OBS_OP.hello,
          d: {
            rpcVersion: 1,
            ...(auth ? { authentication: { salt: 'salt', challenge: 'challenge' } } : {}),
          },
        }),
      }),
    );
    return fake;
  };
  return { sent, connect, socket: () => socket };
}

const flush = async () => {
  for (let i = 0; i < 30; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
};

const OBS_STATE = {
  GetSceneList: () => ({
    currentProgramSceneName: 'Live',
    // OBS lists scenes bottom first.
    scenes: [{ sceneName: 'BRB' }, { sceneName: 'Live' }, { sceneName: 'Starting Soon' }],
  }),
  GetInputList: () => ({
    inputs: [
      { inputName: 'Mic/Aux', inputKind: 'wasapi_input_capture' },
      { inputName: 'BGM', inputKind: 'ffmpeg_source', unversionedInputKind: 'ffmpeg_source' },
      { inputName: 'Cam', inputKind: 'dshow_input' },
    ],
  }),
  GetStreamStatus: () => ({ outputActive: true }),
  GetInputMute: (data: Record<string, unknown>) =>
    data.inputName === 'Mic/Aux'
      ? { inputMuted: false }
      : data.inputName === 'BGM'
        ? { inputMuted: false }
        : { error: 604 },
  GetMediaInputStatus: () => ({ mediaState: 'OBS_MEDIA_STATE_PLAYING' }),
  GetSceneItemList: (data: Record<string, unknown>) =>
    data.sceneName === 'Live'
      ? { sceneItems: [{ sourceName: 'Cam', sceneItemId: 3, sceneItemEnabled: true }] }
      : { sceneItems: [] },
};

describe('ObsClient', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('signs in, reads OBS and presses buttons', async () => {
    const obs = fakeObs({
      ...OBS_STATE,
      SetCurrentProgramScene: (data) => (data.sceneName === 'Nope' ? { error: 600 } : {}),
      ToggleInputMute: () => ({ inputMuted: true }),
      StopStream: () => ({}),
      GetSceneItemEnabled: () => ({ sceneItemEnabled: true }),
      SetSceneItemEnabled: () => ({}),
    });
    const onChange = vi.fn();
    const client = new ObsClient({ password: 'pw', connect: obs.connect, onChange });
    client.start();
    await flush();

    const identify = obs.sent.find((message) => message.op === OBS_OP.identify);
    expect(identify?.d.authentication).toBe(nodeAuth('pw', 'salt', 'challenge'));
    expect(client.state).toBe('connected');
    expect(client.status()).toEqual({
      app: 'obs',
      state: 'connected',
      scene: 'Live',
      scenes: ['Starting Soon', 'Live', 'BRB'],
      inputs: [
        { name: 'Mic/Aux', muted: false },
        { name: 'BGM', muted: false },
      ],
      media: [{ name: 'BGM', state: 'playing' }],
      items: [{ scene: 'Live', source: 'Cam', id: 3, enabled: true }],
      streaming: true,
    });
    expect(onChange).toHaveBeenCalled();

    expect(await client.run({ type: 'scene', scene: 'BRB' })).toEqual({
      ok: true,
      message: 'Switched to “BRB”.',
    });
    expect(client.status().scene).toBe('BRB');
    expect(await client.run({ type: 'scene', scene: 'Nope' })).toEqual({
      ok: false,
      message: 'OBS has no scene called “Nope”.',
    });
    expect(await client.run({ type: 'mute', input: 'Mic/Aux', mode: 'toggle' })).toEqual({
      ok: true,
      message: 'Mic/Aux muted.',
    });
    expect(client.status().inputs[0]).toEqual({ name: 'Mic/Aux', muted: true });

    expect(
      await client.run({ type: 'source', scene: 'Live', source: 'Cam', mode: 'toggle' }),
    ).toEqual({
      ok: true,
      message: '“Cam” hidden.',
    });
    const set = obs.sent.find((message) => message.requestType === 'SetSceneItemEnabled');
    expect(set?.requestData).toEqual({
      sceneName: 'Live',
      sceneItemId: 3,
      sceneItemEnabled: false,
    });

    expect(await client.run({ type: 'stream', mode: 'stop' })).toEqual({
      ok: true,
      message: 'Stream ended.',
    });
    expect(obs.sent.filter((message) => message.requestType === 'StopStream')).toHaveLength(1);

    // OBS's own events keep the state in step.
    obs.socket()?.onmessage?.({
      data: JSON.stringify({
        op: OBS_OP.event,
        d: { eventType: 'StreamStateChanged', eventData: { outputActive: false } },
      }),
    });
    expect(client.status().streaming).toBe(false);
    client.stop();
  });

  it('says the password is wrong when OBS closes with 4009, and answers presses without sending them', async () => {
    const obs = fakeObs(OBS_STATE);
    const client = new ObsClient({ password: 'wrong', connect: obs.connect });
    client.start();
    await flush();
    obs.socket()?.closeWith(OBS_CLOSE_AUTH_FAILED);
    expect(client.state).toBe('auth-failed');
    const before = obs.sent.length;
    const result = await client.run({ type: 'stream', mode: 'stop' });
    expect(result.ok).toBe(false);
    expect(result.message).toMatch(/password/);
    expect(obs.sent.length).toBe(before);
    expect(client.status()).toMatchObject({ state: 'auth-failed', scenes: [], inputs: [] });
    client.stop();
  });

  it('is unreachable when OBS goes away, and tries again', async () => {
    vi.useFakeTimers();
    let opened = 0;
    const obs = fakeObs(OBS_STATE, false);
    const client = new ObsClient({
      password: '',
      connect: (url) => {
        opened += 1;
        return obs.connect(url);
      },
    });
    client.start();
    await vi.advanceTimersByTimeAsync(0);
    expect(client.state).toBe('connected');
    obs.socket()?.closeWith(1006);
    expect(client.state).toBe('unreachable');
    expect((await client.run({ type: 'scene', scene: 'Live' })).ok).toBe(false);
    await vi.advanceTimersByTimeAsync(2_100);
    expect(opened).toBe(2);
    client.stop();
  });
});
