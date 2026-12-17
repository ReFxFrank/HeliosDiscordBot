import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BONK_OFF_VERIFY_MS, bonkTimedStorageKey } from '../../../../lib/bonk-hotkeys';
import type * as SoundsModule from '../../../../lib/bonk-sounds';
import {
  BonkEngine,
  describeBonkEvent,
  pickDeckApp,
  readBonkSettings,
  readBonkSoundEvent,
  type DeckAppClient,
} from './bonker';

/** Type-H4's hotkeys as VTube Studio lists them (ids after a re-import differ from the .vtube.json). */
const HEAD_PAT = {
  name: 'Anim Head Pat',
  type: 'TriggerAnimation',
  file: 'Anim Head Pat.motion3.json',
  hotkeyID: 'b'.repeat(32),
};
const HAIR_OFF = {
  name: 'EXP - Hair OFF',
  type: 'ToggleExpression',
  file: 'EXP - Hair OFF.exp3.json',
  hotkeyID: '59905eb600ae413b83355a62c5a0aa09',
};

const sounds = vi.hoisted(() => ({ playBonkHit: vi.fn() }));
vi.mock('../../../../lib/bonk-sounds', async (importOriginal) => ({
  ...(await importOriginal<typeof SoundsModule>()),
  playBonkHit: sounds.playBonkHit,
}));

/**
 * The overlay engine against a fake dashboard (fetch) and a fake VTube Studio
 * (WebSocket), on fake timers. Covers what has to survive the page closing:
 * the kept calibration pose, the goodbye heartbeat, and what each poll reports.
 */

type Message = { messageType: string; requestID: string; data?: Record<string, unknown> };
type Pose = { positionX: number; positionY: number; rotation: number; size: number };

const KEPT_POSE_KEY = 'refx-bonk:calibration-pose';
const URL = '/api/bonk/key';

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
  };
}

/** A fake VTube Studio with one model, which really moves when asked. */
class FakeVts {
  model: Pose = { positionX: 0, positionY: 0, rotation: 0, size: 0 };
  moves: Record<string, unknown>[] = [];
  sockets: { close: () => void }[] = [];
  /** Refuse new connections (VTube Studio closed). */
  down = false;
  /** The model's hotkeys, as HotkeysInCurrentModelRequest lists them. */
  hotkeys: Record<string, unknown>[] = [];
  /** Hotkey presses and expression switches, in order. */
  presses: { type: string; data: Record<string, unknown> }[] = [];
  /** The model's expressions, as ExpressionStateRequest lists them. */
  expressions: Record<string, unknown>[] = [];
  /** ExpressionStateRequests answered. */
  stateReads = 0;

  impl(): typeof WebSocket {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const vts = this;
    return class {
      readonly OPEN = 1;
      readyState = 0;
      onopen: ((event: Event) => void) | null = null;
      onmessage: ((event: MessageEvent) => void) | null = null;
      onclose: ((event: CloseEvent) => void) | null = null;
      onerror: ((event: Event) => void) | null = null;

      constructor(readonly url: string) {
        vts.sockets.push(this);
        setTimeout(() => {
          if (vts.down) {
            this.readyState = 3;
            this.onclose?.({} as CloseEvent);
          } else {
            this.readyState = 1;
            this.onopen?.({} as Event);
          }
        }, 1);
      }

      send(raw: string) {
        const message = JSON.parse(raw) as Message;
        const reply = vts.answer(message);
        if (reply === undefined) return;
        setTimeout(
          () =>
            this.onmessage?.({
              data: JSON.stringify({ requestID: message.requestID, messageType: reply[0], data: reply[1] }),
            } as MessageEvent),
          1,
        );
      }

      close() {
        if (this.readyState === 3) return;
        this.readyState = 3;
        setTimeout(() => this.onclose?.({} as CloseEvent), 1);
      }
    } as unknown as typeof WebSocket;
  }

  answer(message: Message): [string, Record<string, unknown>] | undefined {
    switch (message.messageType) {
      case 'AuthenticationRequest':
        return ['AuthenticationResponse', { authenticated: true }];
      case 'CurrentModelRequest':
        return [
          'CurrentModelResponse',
          { modelLoaded: true, modelID: 'abc123', modelName: 'Hopps', modelPosition: { ...this.model } },
        ];
      case 'MoveModelRequest': {
        this.moves.push(message.data ?? {});
        const data = message.data ?? {};
        for (const key of ['positionX', 'positionY', 'rotation', 'size'] as const) {
          if (typeof data[key] === 'number') this.model[key] = data[key] as number;
        }
        return ['MoveModelResponse', {}];
      }
      case 'InjectParameterDataRequest':
        return undefined;
      case 'HotkeysInCurrentModelRequest':
        return [
          'HotkeysInCurrentModelResponse',
          { modelLoaded: true, modelID: 'abc123', availableHotkeys: this.hotkeys },
        ];
      case 'ExpressionStateRequest':
        this.stateReads += 1;
        return ['ExpressionStateResponse', { modelLoaded: true, modelID: 'abc123', expressions: this.expressions }];
      case 'HotkeyTriggerRequest':
      case 'ExpressionActivationRequest':
        this.presses.push({ type: message.messageType, data: message.data ?? {} });
        return [`${message.messageType.replace(/Request$/, '')}Response`, {}];
      default:
        return [`${message.messageType.replace(/Request$/, '')}Response`, {}];
    }
  }
}

/** A fake dashboard API: hand out queued events, record every poll. */
class FakeApi {
  seq = 1;
  /** Bonk switched on (the poll's `on`). */
  on = true;
  /** Uploaded sounds in the settings. */
  sounds: Record<string, unknown>[] = [];
  queue: Record<string, unknown>[] = [];
  polls: Record<string, unknown>[] = [];
  saved: Record<string, unknown>[] = [];
  /** Frog Deck press ids already claimed (by any copy). */
  claims = new Set<string>();
  /** The poll's `holder`. */
  holder = true;

  push(event: Record<string, unknown>) {
    this.seq += 1;
    this.queue.push({ ...event, seq: this.seq, at: Date.now() });
  }

  fetch = async (_url: string, init: { body: string }) => {
    const body = JSON.parse(init.body) as Record<string, unknown>;
    let reply: unknown = {};
    if (body.action === 'poll') {
      this.polls.push(body);
      const events = body.after === null ? [] : this.queue.splice(0);
      reply = { on: this.on, seq: this.seq, events, settingsVersion: 'v1', holder: this.holder };
    } else if (body.action === 'deck-claim') {
      const id = String(body.id);
      reply = { claimed: !this.claims.has(id) };
      this.claims.add(id);
    } else if (body.action === 'settings') {
      reply = {
        version: 'v1',
        on: this.on,
        vtsPort: 8001,
        items: [],
        sounds: this.sounds,
        defaultSound: 'thud',
        calibrations: {},
      };
    } else if (body.action === 'calibration') {
      this.saved.push(body);
      reply = { ok: true };
    }
    return { ok: true, status: 200, json: async () => reply } as Response;
  };

  lastStatus() {
    return this.polls.at(-1)?.status as
      | {
          vts: string;
          instance?: string;
          calibration: { step: string; message: string | null; rev?: number };
          hotkeys?: Record<string, unknown>[];
          hotkeysTruncated?: boolean;
          queued?: number;
        }
      | undefined;
  }
}

let storage: ReturnType<typeof memoryStorage>;
let vts: FakeVts;
let api: FakeApi;
let beacons: { url: string; body: string }[];
let windowListeners: Map<string, (event: unknown) => void>;
let engine: BonkEngine | null;

function makeEngine(): BonkEngine {
  const layer = { clientWidth: 1920, clientHeight: 1080, appendChild: () => {} } as unknown as HTMLDivElement;
  engine = new BonkEngine({ layer, url: URL, debug: false, onView: () => {} });
  return engine;
}

beforeEach(() => {
  vi.useFakeTimers();
  storage = memoryStorage();
  // A token from an earlier Allow, so the engine logs straight in.
  storage.setItem('refx-bonk:vts-token', 'tok');
  vts = new FakeVts();
  api = new FakeApi();
  beacons = [];
  windowListeners = new Map();
  engine = null;
  vi.stubGlobal('window', {
    localStorage: storage,
    innerWidth: 1920,
    innerHeight: 1080,
    addEventListener: (type: string, listener: (event: unknown) => void) => windowListeners.set(type, listener),
    removeEventListener: (type: string) => windowListeners.delete(type),
  });
  vi.stubGlobal('document', { addEventListener: () => {}, removeEventListener: () => {} });
  vi.stubGlobal('navigator', {
    sendBeacon: (url: string, body: string) => {
      beacons.push({ url, body });
      return true;
    },
  });
  vi.stubGlobal('fetch', api.fetch);
  vi.stubGlobal('WebSocket', vts.impl());
  vi.stubGlobal(
    'Image',
    class {
      decoding = '';
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_url: string) {
        setTimeout(() => this.onload?.(), 1);
      }
    },
  );
  vi.stubGlobal('requestAnimationFrame', () => 0);
  vi.stubGlobal('cancelAnimationFrame', () => {});
});

afterEach(() => {
  engine?.stop();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const ORIGINAL: Pose = { positionX: 0.4, positionY: -0.5, rotation: 5, size: -20 };

describe('BonkEngine calibration pose', () => {
  it('keeps the pose in storage while calibrating, and puts it back after the connection returns', async () => {
    vts.model = { ...ORIGINAL };
    makeEngine().start();
    await vi.advanceTimersByTimeAsync(1_500);
    expect(api.lastStatus()?.vts).toBe('connected');

    api.push({ type: 'calibrate', step: 'start' });
    await vi.advanceTimersByTimeAsync(1_500);
    expect(api.lastStatus()?.calibration.step).toBe('step1');
    expect(vts.model.size).toBe(-100);
    expect(JSON.parse(storage.map.get(KEPT_POSE_KEY)!)).toEqual({ modelId: 'abc123', pose: ORIGINAL });

    // VTube Studio's API drops mid-calibration.
    vts.down = true;
    for (const socket of vts.sockets) socket.close();
    await vi.advanceTimersByTimeAsync(1_500);
    expect(api.lastStatus()?.calibration.step).toBe('failed');
    expect(vts.model.size).toBe(-100);
    expect(storage.map.has(KEPT_POSE_KEY)).toBe(true);

    // It comes back: the model goes back where it was.
    vts.down = false;
    await vi.advanceTimersByTimeAsync(4_000);
    expect(vts.model).toEqual(ORIGINAL);
    expect(storage.map.has(KEPT_POSE_KEY)).toBe(false);
  });

  it('puts the model back after a reload mid-calibration', async () => {
    storage.setItem(KEPT_POSE_KEY, JSON.stringify({ modelId: 'abc123', pose: ORIGINAL }));
    vts.model = { positionX: 0.1, positionY: 0.2, rotation: 0, size: 100 };
    makeEngine().start();
    await vi.advanceTimersByTimeAsync(1_500);
    expect(vts.model).toEqual(ORIGINAL);
    expect(storage.map.has(KEPT_POSE_KEY)).toBe(false);
  });

  it('leaves a model alone that has already been put back', async () => {
    storage.setItem(KEPT_POSE_KEY, JSON.stringify({ modelId: 'abc123', pose: ORIGINAL }));
    vts.model = { positionX: 0.3, positionY: 0.3, rotation: 0, size: 10 };
    makeEngine().start();
    await vi.advanceTimersByTimeAsync(1_500);
    expect(vts.moves).toHaveLength(0);
    expect(storage.map.has(KEPT_POSE_KEY)).toBe(false);
  });

  it('keeps the pose for another model until that one is loaded', async () => {
    storage.setItem(KEPT_POSE_KEY, JSON.stringify({ modelId: 'other', pose: ORIGINAL }));
    vts.model = { positionX: 0, positionY: 0, rotation: 0, size: -100 };
    makeEngine().start();
    await vi.advanceTimersByTimeAsync(1_500);
    expect(vts.moves).toHaveLength(0);
    expect(storage.map.has(KEPT_POSE_KEY)).toBe(true);
  });

  it('cancelling puts the model back and forgets the pose', async () => {
    vts.model = { ...ORIGINAL };
    makeEngine().start();
    await vi.advanceTimersByTimeAsync(1_500);
    api.push({ type: 'calibrate', step: 'start' });
    await vi.advanceTimersByTimeAsync(1_500);
    api.push({ type: 'calibrate', step: 'cancel' });
    await vi.advanceTimersByTimeAsync(1_500);
    expect(vts.model).toEqual(ORIGINAL);
    expect(storage.map.has(KEPT_POSE_KEY)).toBe(false);
    expect(api.lastStatus()?.calibration.step).toBe('idle');
  });
});

describe('BonkEngine polls', () => {
  it('reports the same instance id on every poll, and a fresh one per page', async () => {
    makeEngine().start();
    await vi.advanceTimersByTimeAsync(3_500);
    const ids = new Set(api.polls.map((poll) => (poll.status as { instance?: string }).instance));
    expect(ids.size).toBe(1);
    const [id] = [...ids];
    expect(typeof id).toBe('string');
    expect(id!.length).toBeGreaterThan(8);

    engine!.stop();
    const before = api.polls.length;
    makeEngine().start();
    await vi.advanceTimersByTimeAsync(1_500);
    const next = (api.polls[before]!.status as { instance?: string }).instance;
    expect(next).not.toBe(id);
  });

  it('bumps calibration.rev for every handled step, even a repeated answer', async () => {
    vts.model = { ...ORIGINAL };
    makeEngine().start();
    await vi.advanceTimersByTimeAsync(1_500);
    expect(api.lastStatus()?.calibration.rev).toBe(0);

    // "Next" while idle has nothing to do, but still counts as handled.
    api.push({ type: 'calibrate', step: 'next' });
    await vi.advanceTimersByTimeAsync(1_500);
    expect(api.lastStatus()?.calibration).toMatchObject({ step: 'idle', rev: 1 });

    api.push({ type: 'calibrate', step: 'start' });
    await vi.advanceTimersByTimeAsync(1_500);
    expect(api.lastStatus()?.calibration).toMatchObject({ step: 'step1', rev: 2 });

    // Resized in VTube Studio, twice: the same step and message both times.
    vts.model.size = -50;
    api.push({ type: 'calibrate', step: 'next' });
    await vi.advanceTimersByTimeAsync(1_500);
    const first = api.lastStatus()!.calibration;
    vts.model.size = -50;
    api.push({ type: 'calibrate', step: 'next' });
    await vi.advanceTimersByTimeAsync(1_500);
    const second = api.lastStatus()!.calibration;
    expect(second.step).toBe(first.step);
    expect(second.message).toBe(first.message);
    expect(second.rev).toBe(first.rev! + 1);
  });
});

describe('BonkEngine goodbye', () => {
  it('sends an offline heartbeat for this instance when the page is hidden', async () => {
    makeEngine().start();
    await vi.advanceTimersByTimeAsync(1_500);
    const instance = api.lastStatus()?.instance;
    windowListeners.get('pagehide')?.({ persisted: false });
    expect(beacons).toHaveLength(1);
    expect(beacons[0]!.url).toBe(URL);
    const body = JSON.parse(beacons[0]!.body) as { action: string; status: { vts: string; instance?: string } };
    expect(body.action).toBe('poll');
    expect(body.status.vts).toBe('offline');
    expect(body.status.instance).toBe(instance);
  });

  it('sends one on stop too', async () => {
    makeEngine().start();
    await vi.advanceTimersByTimeAsync(1_500);
    engine!.stop();
    expect(beacons).toHaveLength(1);
    expect(JSON.parse(beacons[0]!.body).status.vts).toBe('offline');
    expect(windowListeners.has('pagehide')).toBe(false);
  });

  it('closing mid-calibration sends the model back and keeps the pose in case that got lost', async () => {
    vts.model = { ...ORIGINAL };
    makeEngine().start();
    await vi.advanceTimersByTimeAsync(1_500);
    api.push({ type: 'calibrate', step: 'start' });
    await vi.advanceTimersByTimeAsync(1_500);
    expect(vts.model.size).toBe(-100);
    windowListeners.get('pagehide')?.({ persisted: false });
    await vi.advanceTimersByTimeAsync(10);
    expect(vts.model).toEqual(ORIGINAL);
    expect(storage.map.has(KEPT_POSE_KEY)).toBe(true);
  });
});

describe('readBonkSettings sounds', () => {
  const ID = 'a'.repeat(24);
  const base = { version: 'v1', on: true, items: [], calibrations: {} };

  it('keeps uploaded sounds served here, with their volume', () => {
    const settings = readBonkSettings({
      ...base,
      items: [
        { id: 'duck', name: 'Duck', url: '/bonk/duck.svg', weight: 1, scale: 1, sound: 'custom:yay' },
        { id: 'boot', name: 'Boot', url: '/bonk/boot.svg', weight: 1, scale: 1, sound: 'default' },
        { id: 'fish', name: 'Fish', url: '/bonk/fish.svg', weight: 1, scale: 1, sound: 'loud!' },
      ],
      sounds: [
        { id: 'yay', url: `/media/${ID}.mp3`, volume: 70 },
        { id: 'abs', url: `https://dash.example/media/${ID}.ogg`, volume: 500 },
        { id: 'yay', url: `/media/${ID}.wav`, volume: 10 },
        { id: 'evil', url: 'https://evil.example/x.mp3', volume: 100 },
        { id: 'img', url: `/media/${ID}.png`, volume: 100 },
        'junk',
      ],
      defaultSound: 'custom:yay',
      varyPitch: false,
    });
    expect(settings?.items.map((item) => item.sound)).toEqual(['custom:yay', 'default', 'bonk']);
    expect(settings?.sounds).toEqual([
      { id: 'yay', url: `/media/${ID}.mp3`, volume: 70 },
      { id: 'abs', url: `/media/${ID}.ogg`, volume: 100 },
    ]);
    expect(settings?.defaultSound).toBe('custom:yay');
    expect(settings?.varyPitch).toBe(false);
  });

  it('defaults to the built-in bonk with pitch variation, from older settings', () => {
    const settings = readBonkSettings(base);
    expect(settings?.sounds).toEqual([]);
    expect(settings?.defaultSound).toBe('bonk');
    expect(settings?.varyPitch).toBe(true);
    expect(readBonkSettings({ ...base, defaultSound: 'default' })?.defaultSound).toBe('bonk');
  });
});

describe('BonkEngine sound events (!ribbit check-ins)', () => {
  const ID = 'c'.repeat(24);

  beforeEach(() => {
    sounds.playBonkHit.mockClear();
  });

  it('plays the sound at its own volume, without pitch changes, even while Bonk is off', async () => {
    api.on = false;
    api.sounds = [{ id: 'croak', url: `/media/${ID}.mp3`, volume: 90 }];
    makeEngine().start();
    await vi.advanceTimersByTimeAsync(1_500);
    api.push({ type: 'sound', sound: 'custom:croak', volume: 55, source: 'checkin', by: 'Hopper' });
    await vi.advanceTimersByTimeAsync(1_500);
    expect(sounds.playBonkHit).toHaveBeenCalledTimes(1);
    const [ref, library, options] = sounds.playBonkHit.mock.calls[0]!;
    expect(ref).toBe('custom:croak');
    expect(library).toMatchObject({
      sounds: [{ id: 'croak', url: `/media/${ID}.mp3`, volume: 90 }],
      defaultSound: 'thud',
    });
    expect(options).toEqual({ volume: 55, varyPitch: false });
  });

  it('skips junk, silent and muted sound events', async () => {
    makeEngine().start();
    await vi.advanceTimersByTimeAsync(1_500);
    api.push({ type: 'sound', sound: 'loud!', volume: 80, source: 'checkin', by: 'x' });
    api.push({ type: 'sound', sound: 'none', volume: 80, source: 'checkin', by: 'x' });
    api.push({ type: 'sound', sound: 'ribbit', volume: 0, source: 'test', by: 'Test' });
    await vi.advanceTimersByTimeAsync(1_500);
    expect(sounds.playBonkHit).not.toHaveBeenCalled();
  });
});

describe('readBonkSoundEvent and describeBonkEvent', () => {
  it('reads a sound event defensively', () => {
    expect(readBonkSoundEvent({ sound: 'ribbit', volume: 80 })).toEqual({ sound: 'ribbit', volume: 80 });
    expect(readBonkSoundEvent({ sound: 'default', volume: 500 })).toEqual({ sound: 'default', volume: 100 });
    expect(readBonkSoundEvent({ sound: 'ribbit' })).toEqual({ sound: 'ribbit', volume: 80 });
    expect(readBonkSoundEvent({ sound: 'none', volume: 80 })).toBeNull();
    expect(readBonkSoundEvent({ sound: 'https://evil.example/x.mp3', volume: 80 })).toBeNull();
    expect(readBonkSoundEvent(null)).toBeNull();
  });

  it('describes sound events for the debug chip', () => {
    expect(
      describeBonkEvent({ type: 'sound', sound: 'ribbit', volume: 80, source: 'checkin', by: 'Hopper', seq: 7, at: 0 }),
    ).toBe('#7 sound ribbit at 80% (checkin, Hopper)');
    expect(describeBonkEvent({ type: 'calibrate', step: 'next', seq: 8, at: 0 })).toBe('#8 calibrate next');
    expect(describeBonkEvent({ type: 'reload', seq: 9, at: 0 })).toBe('#9 reload');
  });
});

describe('BonkEngine model actions (hotkey events)', () => {
  beforeEach(() => {
    vts.hotkeys = [HEAD_PAT, HAIR_OFF];
  });

  const headPat = {
    type: 'hotkey',
    hotkey: { id: '95a039be1f72460c898e426fe7818a12', name: 'Anim Head Pat' },
    kind: 'animation',
    source: 'command',
    by: 'Hopper',
  };
  const hairOff = {
    type: 'hotkey',
    hotkey: { id: HAIR_OFF.hotkeyID, name: 'EXP - Hair OFF' },
    kind: 'expression',
    expression: { mode: 'timed', seconds: 30 },
    source: 'dashboard',
    by: 'Dashboard',
  };

  it('reports the model’s hotkeys on each poll, and none in the goodbye', async () => {
    makeEngine().start();
    await vi.advanceTimersByTimeAsync(1_500);
    expect(api.lastStatus()?.hotkeys).toEqual([
      { id: HEAD_PAT.hotkeyID, name: 'Anim Head Pat', type: 'TriggerAnimation', file: HEAD_PAT.file },
      { id: HAIR_OFF.hotkeyID, name: 'EXP - Hair OFF', type: 'ToggleExpression', file: HAIR_OFF.file },
    ]);
    windowListeners.get('pagehide')?.({ persisted: false });
    expect(JSON.parse(beacons[0]!.body).status.hotkeys).toBeUndefined();
  });

  it('says when the reported hotkey list was cut short, and still presses the rest', async () => {
    makeEngine().start();
    await vi.advanceTimersByTimeAsync(1_500);
    expect(api.lastStatus()).not.toHaveProperty('hotkeysTruncated');
    engine?.stop();

    vts.hotkeys = [
      ...Array.from({ length: 250 }, (_, i) => ({
        hotkeyID: (i + 1).toString(16).padStart(32, '1'),
        name: `Filler ${i}`,
        type: 'ToggleExpression',
        file: '',
      })),
      HEAD_PAT,
    ];
    makeEngine().start();
    await vi.advanceTimersByTimeAsync(1_500);
    expect(api.lastStatus()?.hotkeys).toHaveLength(200);
    expect(api.lastStatus()?.hotkeysTruncated).toBe(true);
  });

  it('presses the hotkey even while Bonk is off, found by name after a re-import', async () => {
    api.on = false;
    makeEngine().start();
    await vi.advanceTimersByTimeAsync(1_500);
    api.push(headPat);
    await vi.advanceTimersByTimeAsync(1_500);
    expect(vts.presses).toEqual([{ type: 'HotkeyTriggerRequest', data: { hotkeyID: HEAD_PAT.hotkeyID } }]);
  });

  it('switches Hair off on, then back off after its seconds', async () => {
    makeEngine().start();
    await vi.advanceTimersByTimeAsync(1_500);
    api.push(hairOff);
    await vi.advanceTimersByTimeAsync(1_500);
    expect(vts.presses).toEqual([
      { type: 'ExpressionActivationRequest', data: { expressionFile: HAIR_OFF.file, active: true } },
    ]);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(vts.presses.at(-1)).toEqual({
      type: 'ExpressionActivationRequest',
      data: { expressionFile: HAIR_OFF.file, active: false },
    });
  });

  it('still switches Hair off back after VTube Studio drops the connection for a moment', async () => {
    makeEngine().start();
    await vi.advanceTimersByTimeAsync(1_500);
    api.push(hairOff);
    await vi.advanceTimersByTimeAsync(1_500);
    // VTube Studio closes the socket (a hitch, a restart of its API).
    vts.down = true;
    for (const socket of vts.sockets) socket.close();
    await vi.advanceTimersByTimeAsync(1_000);
    vts.down = false;
    await vi.advanceTimersByTimeAsync(40_000);
    expect(vts.presses.map((press) => press.data.active)).toEqual([true, false]);
  });

  it('switches a timed expression back off when the browser source closes', async () => {
    makeEngine().start();
    await vi.advanceTimersByTimeAsync(1_500);
    api.push(hairOff);
    await vi.advanceTimersByTimeAsync(1_500);
    windowListeners.get('pagehide')?.({ persisted: false });
    await vi.advanceTimersByTimeAsync(10);
    expect(vts.presses.map((press) => press.data.active)).toEqual([true, false]);
  });

  describe('Hair off across a reload', () => {
    const TIMED_KEY = bonkTimedStorageKey(URL);
    const keep = (over: Record<string, unknown>) =>
      storage.setItem(
        TIMED_KEY,
        JSON.stringify([
          { modelId: 'abc123', hotkeyId: HAIR_OFF.hotkeyID, name: HAIR_OFF.name, file: HAIR_OFF.file, ...over },
        ]),
      );
    const switches = () => vts.presses.map((press) => press.data.active);

    it('pressed as a bare hotkey (Play on the Model page), it switches back after 15 s', async () => {
      makeEngine().start();
      await vi.advanceTimersByTimeAsync(1_500);
      api.push({ ...hairOff, kind: 'other', expression: undefined });
      await vi.advanceTimersByTimeAsync(1_000);
      expect(switches()).toEqual([true]);
      expect(storage.map.has(TIMED_KEY)).toBe(true);
      // Switched on within a poll of the push, so off no sooner than 16.5 s in.
      await vi.advanceTimersByTimeAsync(12_000);
      expect(switches()).toEqual([true]);
      await vi.advanceTimersByTimeAsync(3_500);
      expect(switches()).toEqual([true, false]);
      expect(storage.map.has(TIMED_KEY)).toBe(false);
    });

    it('switches off at once one that came due while the overlay was closed', async () => {
      keep({ offAt: Date.now() - 5_000 });
      makeEngine().start();
      await vi.advanceTimersByTimeAsync(1_500);
      expect(vts.presses).toEqual([
        { type: 'ExpressionActivationRequest', data: { expressionFile: HAIR_OFF.file, active: false } },
      ]);
      expect(storage.map.has(TIMED_KEY)).toBe(false);
    });

    it('switches one not due yet off when it is due', async () => {
      keep({ offAt: Date.now() + 8_000 });
      makeEngine().start();
      await vi.advanceTimersByTimeAsync(6_000);
      expect(vts.presses).toEqual([]);
      await vi.advanceTimersByTimeAsync(3_000);
      expect(switches()).toEqual([false]);
      expect(storage.map.has(TIMED_KEY)).toBe(false);
    });

    it('drops one kept for another model', async () => {
      keep({ modelId: 'another-model', offAt: Date.now() - 5_000 });
      makeEngine().start();
      await vi.advanceTimersByTimeAsync(1_500);
      expect(vts.presses).toEqual([]);
      expect(storage.map.has(TIMED_KEY)).toBe(false);
    });

    it('a reload right after the source closed sends the switch-off again', async () => {
      makeEngine().start();
      await vi.advanceTimersByTimeAsync(1_500);
      api.push(hairOff);
      await vi.advanceTimersByTimeAsync(1_500);
      windowListeners.get('pagehide')?.({ persisted: false });
      engine?.stop();
      await vi.advanceTimersByTimeAsync(100);
      expect(switches()).toEqual([true, false]);
      // In case that one didn't get out before the page went.
      expect(storage.map.has(TIMED_KEY)).toBe(true);
      makeEngine().start();
      await vi.advanceTimersByTimeAsync(1_500);
      expect(switches()).toEqual([true, false, false]);
      expect(storage.map.has(TIMED_KEY)).toBe(false);
    });

    it('a toggle-only one kept is switched off by its expression’s file, only while it’s on', async () => {
      keep({ file: null, offAt: Date.now() - 5_000 });
      vts.expressions = [{ name: 'Hair OFF', file: HAIR_OFF.file, active: false }];
      makeEngine().start();
      await vi.advanceTimersByTimeAsync(1_500);
      // Off already: nothing is pressed (a press would switch it on).
      expect(vts.presses).toEqual([]);
      expect(storage.map.has(TIMED_KEY)).toBe(false);
      engine?.stop();

      keep({ file: null, offAt: Date.now() - 5_000 });
      vts.expressions = [{ name: 'Hair OFF', file: HAIR_OFF.file, active: true }];
      makeEngine().start();
      while (vts.presses.length === 0) await vi.advanceTimersByTimeAsync(10);
      expect(vts.presses).toEqual([
        { type: 'ExpressionActivationRequest', data: { expressionFile: HAIR_OFF.file, active: false } },
      ]);
      expect(storage.map.has(TIMED_KEY)).toBe(false);
    });

    it('still switches Hair off back when storage refuses', async () => {
      const { getItem, setItem } = storage;
      storage.getItem = (key: string) => {
        if (key === TIMED_KEY) throw new Error('SecurityError');
        return getItem(key);
      };
      storage.setItem = (key: string, value: string) => {
        if (key === TIMED_KEY) throw new Error('QuotaExceededError');
        setItem(key, value);
      };
      makeEngine().start();
      await vi.advanceTimersByTimeAsync(1_500);
      api.push(hairOff);
      await vi.advanceTimersByTimeAsync(1_500);
      expect(switches()).toEqual([true]);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(switches()).toEqual([true, false]);
    });

    it('sends the switch-off again while VTube Studio still says it’s on', async () => {
      makeEngine().start();
      await vi.advanceTimersByTimeAsync(1_500);
      api.push(hairOff);
      await vi.advanceTimersByTimeAsync(1_500);
      vts.expressions = [{ name: HAIR_OFF.name, file: HAIR_OFF.file, active: true }];
      while (switches().length < 2) await vi.advanceTimersByTimeAsync(10);
      expect(switches()).toEqual([true, false]);
      await vi.advanceTimersByTimeAsync(BONK_OFF_VERIFY_MS + 50);
      expect(switches()).toEqual([true, false, false]);
      // It took this time.
      vts.expressions = [{ name: HAIR_OFF.name, file: HAIR_OFF.file, active: false }];
      await vi.advanceTimersByTimeAsync(BONK_OFF_VERIFY_MS * 4);
      expect(switches()).toEqual([true, false, false]);
    });
  });

  it('reads the list again for a hotkey added since, and skips unknown ones', async () => {
    makeEngine().start();
    // A list read moments ago (as the model loaded) isn't read again straight away.
    await vi.advanceTimersByTimeAsync(4_000);
    vts.hotkeys = [...vts.hotkeys, { name: 'Anim Gift', type: 'TriggerAnimation', file: 'Anim Gift.motion3.json', hotkeyID: 'c'.repeat(32) }];
    api.push({ ...headPat, hotkey: { id: '', name: 'anim gift' } });
    await vi.advanceTimersByTimeAsync(1_500);
    expect(vts.presses).toEqual([{ type: 'HotkeyTriggerRequest', data: { hotkeyID: 'c'.repeat(32) } }]);
    api.push({ ...headPat, hotkey: { id: '', name: 'Anim Moonwalk' } });
    await vi.advanceTimersByTimeAsync(5_000);
    expect(vts.presses).toHaveLength(1);
  });

  it('skips hotkeys while calibrating', async () => {
    vts.model = { ...ORIGINAL };
    makeEngine().start();
    await vi.advanceTimersByTimeAsync(1_500);
    api.push({ type: 'calibrate', step: 'start' });
    await vi.advanceTimersByTimeAsync(1_500);
    api.push(headPat);
    await vi.advanceTimersByTimeAsync(1_500);
    expect(vts.presses).toEqual([]);
  });

  it('describes hotkey events for the debug chip', () => {
    expect(describeBonkEvent({ ...hairOff, seq: 4, at: 0 } as never)).toBe(
      '#4 hotkey “EXP - Hair OFF” expression for 30s (dashboard, Dashboard)',
    );
    expect(describeBonkEvent({ ...headPat, seq: 5, at: 0 } as never)).toBe(
      '#5 hotkey “Anim Head Pat” animation (command, Hopper)',
    );
  });
});

describe('BonkEngine model actions, one at a time', () => {
  const SHAKE = { name: 'Anim Shake', type: 'TriggerAnimation', file: 'Anim Shake.motion3.json', hotkeyID: 'd'.repeat(32) };
  const SQUEEZE = {
    name: 'INTERACT - Squeeze',
    type: 'ToggleExpression',
    file: 'INTERACT - Squeeze.exp3.json',
    hotkeyID: 'e'.repeat(32),
  };

  beforeEach(() => {
    vts.hotkeys = [HEAD_PAT, HAIR_OFF, SHAKE, SQUEEZE];
  });

  const animation = (hotkey: { name: string; hotkeyID: string }, length: number) => ({
    type: 'hotkey',
    hotkey: { id: hotkey.hotkeyID, name: hotkey.name },
    kind: 'animation',
    length,
    source: 'command',
    by: 'Hopper',
  });
  const pressed = () => vts.presses.map((press) => (press.data.hotkeyID ?? `${String(press.data.expressionFile)} ${press.data.active ? 'on' : 'off'}`) as string);

  it('plays animations one after another and reports how many wait', async () => {
    makeEngine().start();
    await vi.advanceTimersByTimeAsync(1_500);
    api.push(animation(SHAKE, 8));
    api.push(animation(HEAD_PAT, 5));
    api.push(animation(SHAKE, 8));
    await vi.advanceTimersByTimeAsync(1_000);
    // Shake plays; Pat waits; the second Shake isn't queued while the first plays.
    expect(pressed()).toEqual([SHAKE.hotkeyID]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(api.lastStatus()?.queued).toBe(1);
    await vi.advanceTimersByTimeAsync(8_000);
    expect(pressed()).toEqual([SHAKE.hotkeyID, HEAD_PAT.hotkeyID]);
    await vi.advanceTimersByTimeAsync(1_500);
    expect(api.lastStatus()?.queued).toBe(0);
    windowListeners.get('pagehide')?.({ persisted: false });
    expect(JSON.parse(beacons[0]!.body).status.queued).toBe(0);
  });

  it('a squeeze pressed as a bare hotkey switches itself back off after 3 s', async () => {
    makeEngine().start();
    await vi.advanceTimersByTimeAsync(1_500);
    api.push({ ...animation(SQUEEZE, 5), kind: 'other' });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(pressed()).toEqual([`${SQUEEZE.file} on`]);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(pressed()).toEqual([`${SQUEEZE.file} on`, `${SQUEEZE.file} off`]);
  });

  it('Reset model clears the queue and switches every expression off', async () => {
    makeEngine().start();
    await vi.advanceTimersByTimeAsync(1_500);
    api.push(animation(SHAKE, 8));
    api.push(animation(HEAD_PAT, 5));
    api.push({
      type: 'hotkey',
      hotkey: { id: HAIR_OFF.hotkeyID, name: HAIR_OFF.name },
      kind: 'expression',
      expression: { mode: 'timed', seconds: 60 },
      source: 'dashboard',
      by: 'Dashboard',
    });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(pressed()).toEqual([SHAKE.hotkeyID]);
    vts.expressions = [
      { name: 'EXP - Hair OFF', file: HAIR_OFF.file, active: true },
      { name: 'INTERACT - Squeeze', file: SQUEEZE.file, active: true },
      { name: 'EXP - Blush', file: 'EXP - Blush.exp3.json', active: false },
    ];
    api.push({ type: 'model-reset', by: 'Dashboard' });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(vts.stateReads).toBe(1);
    expect(pressed()).toEqual([SHAKE.hotkeyID, `${HAIR_OFF.file} off`, `${SQUEEZE.file} off`]);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(api.lastStatus()?.queued).toBe(0);
    // Pat and Hair off were waiting: they never play.
    await vi.advanceTimersByTimeAsync(70_000);
    expect(pressed()).toHaveLength(3);
  });

  it('describes a reset for the debug chip', () => {
    expect(describeBonkEvent({ type: 'model-reset', by: 'Dashboard', seq: 3, at: 0 })).toBe('#3 model-reset (Dashboard)');
  });
});

describe('BonkEngine Frog Deck (OBS)', () => {
  /** A fake OBS WebSocket server without a password that records requests. */
  function fakeObs() {
    const requests: { requestType: string; requestData?: Record<string, unknown> }[] = [];
    const connect = (url: string) => {
      expect(url).toBe('ws://127.0.0.1:4460');
      const socket = {
        readyState: 1,
        onopen: null,
        onmessage: null as ((event: { data: unknown }) => void) | null,
        onclose: null,
        onerror: null,
        send(raw: string) {
          const message = JSON.parse(raw) as { op: number; d: Record<string, unknown> };
          const reply = (op: number, d: Record<string, unknown>) =>
            setTimeout(() => socket.onmessage?.({ data: JSON.stringify({ op, d }) }), 1);
          if (message.op === 1) return reply(2, { negotiatedRpcVersion: 1 });
          const requestType = message.d.requestType as string;
          requests.push({ requestType, requestData: message.d.requestData as Record<string, unknown> });
          const data: Record<string, unknown> =
            requestType === 'GetSceneList'
              ? { currentProgramSceneName: 'Live', scenes: [{ sceneName: 'BRB' }, { sceneName: 'Live' }] }
              : requestType === 'GetInputList'
                ? { inputs: [] }
                : requestType === 'GetStreamStatus'
                  ? { outputActive: true }
                  : requestType === 'GetSceneItemList'
                    ? { sceneItems: [] }
                    : {};
          reply(7, {
            requestType,
            requestId: message.d.requestId,
            requestStatus: { result: true, code: 100 },
            responseData: data,
          });
        },
        close() {},
      };
      setTimeout(() => socket.onmessage?.({ data: JSON.stringify({ op: 0, d: { rpcVersion: 1 } }) }), 1);
      return socket;
    };
    return { requests, connect };
  }

  const lastObs = () => (api.polls.at(-1)?.status as { obs?: Record<string, unknown> } | undefined)?.obs;

  it('reports OBS as off, and skips deck presses, without an OBS part in its link', async () => {
    makeEngine().start();
    await vi.advanceTimersByTimeAsync(1_500);
    api.push({ type: 'deck', id: 'press-0001', obs: { type: 'stream', mode: 'stop' }, by: 'MossyMod (mod)' });
    await vi.advanceTimersByTimeAsync(1_500);
    expect(lastObs()).toMatchObject({ state: 'off', results: [] });
  });

  it('carries out a press in OBS and reports the answer under its id', async () => {
    const obs = fakeObs();
    const layer = { clientWidth: 1920, clientHeight: 1080, appendChild: () => {} } as unknown as HTMLDivElement;
    engine = new BonkEngine({
      layer,
      url: URL,
      debug: false,
      onView: () => {},
      hash: '#obs=&obsport=4460',
      obsConnect: obs.connect as never,
    });
    engine.start();
    await vi.advanceTimersByTimeAsync(1_500);
    expect(lastObs()).toMatchObject({ state: 'connected', scene: 'Live', scenes: ['Live', 'BRB'], streaming: true });

    api.push({ type: 'deck', id: 'press-0002', obs: { type: 'scene', scene: 'BRB' }, by: 'Dashboard' });
    await vi.advanceTimersByTimeAsync(1_500);
    expect(obs.requests).toContainEqual({ requestType: 'SetCurrentProgramScene', requestData: { sceneName: 'BRB' } });
    expect(lastObs()).toMatchObject({
      scene: 'BRB',
      results: [{ id: 'press-0002', ok: true, message: 'Switched to “BRB”.' }],
    });

    // A command it can't read is answered, not sent.
    const before = obs.requests.length;
    api.push({ type: 'deck', id: 'press-0003', obs: { type: 'CallVendorRequest' }, by: 'Dashboard' });
    await vi.advanceTimersByTimeAsync(1_500);
    expect(obs.requests.length).toBe(before);
    expect((lastObs()?.results as { id: string; ok: boolean }[]).at(-1)).toMatchObject({ id: 'press-0003', ok: false });
  });

  function obsEngine() {
    const obs = fakeObs();
    const layer = { clientWidth: 1920, clientHeight: 1080, appendChild: () => {} } as unknown as HTMLDivElement;
    engine = new BonkEngine({
      layer,
      url: URL,
      debug: false,
      onView: () => {},
      hash: '#obs=&obsport=4460',
      obsConnect: obs.connect as never,
    });
    engine.start();
    return obs;
  }

  it('leaves a press another open copy claimed alone, so a toggle never runs twice', async () => {
    const obs = obsEngine();
    await vi.advanceTimersByTimeAsync(1_500);
    api.claims.add('press-0004');
    const before = obs.requests.length;
    api.push({ type: 'deck', id: 'press-0004', obs: { type: 'scene', scene: 'BRB' }, by: 'Dashboard' });
    await vi.advanceTimersByTimeAsync(1_500);
    expect(obs.requests.slice(before)).not.toContainEqual(
      expect.objectContaining({ requestType: 'SetCurrentProgramScene' }),
    );
    expect(lastObs()).toMatchObject({ results: [] });
  });

  it('waits a moment before claiming when another copy holds the heartbeat', async () => {
    api.holder = false;
    const obs = obsEngine();
    await vi.advanceTimersByTimeAsync(1_500);
    api.push({ type: 'deck', id: 'press-0005', obs: { type: 'scene', scene: 'BRB' }, by: 'Dashboard' });
    await vi.advanceTimersByTimeAsync(1_100);
    expect(api.claims.has('press-0005')).toBe(false);
    await vi.advanceTimersByTimeAsync(1_500);
    expect(api.claims.has('press-0005')).toBe(true);
    expect(obs.requests).toContainEqual({ requestType: 'SetCurrentProgramScene', requestData: { sceneName: 'BRB' } });
  });

  it('describes deck presses for the debug chip', () => {
    expect(
      describeBonkEvent({ type: 'deck', id: 'press-0001', obs: { type: 'stream', mode: 'stop' }, by: 'MossyMod (mod)', seq: 4, at: 0 }),
    ).toContain('#4');
  });
});

describe('BonkEngine Frog Deck (Streamlabs)', () => {
  const TOKEN = 'slobs-SECRET-7f3a';

  /** A fake Streamlabs Desktop Remote Control API (SockJS frames around JSON-RPC) that records calls. */
  function fakeStreamlabs(port = 59650) {
    const calls: { resource: string; method: string; args: unknown[] }[] = [];
    let active = 's1';
    const scenes = [
      { id: 's1', name: 'Live', resourceId: 'Scene["s1"]' },
      { id: 's2', name: 'BRB', resourceId: 'Scene["s2"]' },
    ];
    const connect = (url: string) => {
      expect(url).toMatch(new RegExp(`^ws://127\\.0\\.0\\.1:${port}/api/\\d{3}/[a-z0-9]{8}/websocket$`));
      const socket = {
        readyState: 1,
        onopen: null,
        onmessage: null as ((event: { data: unknown }) => void) | null,
        onclose: null,
        onerror: null,
        send(raw: string) {
          const [text] = JSON.parse(raw) as [string];
          const request = JSON.parse(text) as { id: number; method: string; params: { resource: string; args: unknown[] } };
          const { resource, args } = request.params;
          const { method } = request;
          calls.push({ resource, method, args });
          let result: unknown = null;
          let error: string | null = null;
          if (method === 'auth') {
            if (args[0] !== TOKEN) error = 'Invalid token';
            else result = true;
          } else if (resource === 'ScenesService' && method === 'getScenes') result = scenes;
          else if (method === 'activeSceneId') result = active;
          else if (method === 'makeSceneActive') {
            active = String(args[0]);
            result = true;
          } else if (method === 'getModel') result = { streamingStatus: 'live' };
          else if (method === 'getSources' || method === 'getItems') result = [];
          else result = { _type: 'SUBSCRIPTION', resourceId: `${resource}.${method}`, emitter: 'STREAM' };
          const body = error
            ? { jsonrpc: '2.0', id: request.id, error: { code: -32600, message: error } }
            : { jsonrpc: '2.0', id: request.id, result };
          setTimeout(() => socket.onmessage?.({ data: `a${JSON.stringify([JSON.stringify(body)])}` }), 1);
        },
        close() {},
      };
      setTimeout(() => socket.onmessage?.({ data: 'o' }), 1);
      return socket;
    };
    return { calls, connect };
  }

  const lastObs = () => (api.polls.at(-1)?.status as { obs?: Record<string, unknown> } | undefined)?.obs;
  const layer = () => ({ clientWidth: 1920, clientHeight: 1080, appendChild: () => {} }) as unknown as HTMLDivElement;

  it('carries out presses through Streamlabs with #slobs, and never reports the token', async () => {
    const slobs = fakeStreamlabs(59651);
    engine = new BonkEngine({
      layer: layer(),
      url: URL,
      debug: false,
      onView: () => {},
      hash: `#slobs=${TOKEN}&slport=59651`,
      slobsConnect: slobs.connect as never,
    });
    engine.start();
    await vi.advanceTimersByTimeAsync(1_500);
    expect(slobs.calls[0]).toEqual({ resource: 'TcpServerService', method: 'auth', args: [TOKEN] });
    expect(lastObs()).toMatchObject({
      app: 'streamlabs',
      state: 'connected',
      scene: 'Live',
      scenes: ['Live', 'BRB'],
      media: [],
      streaming: true,
    });

    api.push({ type: 'deck', id: 'press-0101', obs: { type: 'scene', scene: 'BRB' }, by: 'Dashboard' });
    await vi.advanceTimersByTimeAsync(1_500);
    expect(slobs.calls).toContainEqual({ resource: 'ScenesService', method: 'makeSceneActive', args: ['s2'] });
    expect(lastObs()).toMatchObject({
      scene: 'BRB',
      results: [{ id: 'press-0101', ok: true, message: 'Switched to “BRB”.' }],
    });

    api.push({ type: 'deck', id: 'press-0102', obs: { type: 'media', input: 'BGM', mode: 'toggle' }, by: 'Dashboard' });
    await vi.advanceTimersByTimeAsync(1_500);
    expect((lastObs()?.results as { id: string; ok: boolean; message: string }[]).at(-1)).toEqual({
      id: 'press-0102',
      ok: false,
      message: 'Streamlabs Desktop can’t control media from outside.',
    });

    // The token stays in the page: not in any heartbeat, poll or claim.
    expect(JSON.stringify(api.polls)).not.toContain(TOKEN);
    engine.stop();
    expect(JSON.stringify(beacons)).not.toContain(TOKEN);
  });

  it('reports a wrong token as auth-failed', async () => {
    const slobs = fakeStreamlabs();
    engine = new BonkEngine({
      layer: layer(),
      url: URL,
      debug: false,
      onView: () => {},
      hash: '#slobs=WRONG-SECRET-55aa',
      slobsConnect: slobs.connect as never,
    });
    engine.start();
    await vi.advanceTimersByTimeAsync(1_500);
    expect(lastObs()).toMatchObject({ app: 'streamlabs', state: 'auth-failed', scenes: [] });
    expect(JSON.stringify(api.polls)).not.toContain('WRONG-SECRET-55aa');
    engine.stop();
    expect(JSON.stringify(beacons)).not.toContain('WRONG-SECRET-55aa');
  });

  it('picks one app when a link has both parts: the connected one, else Streamlabs', () => {
    const client = (app: 'obs' | 'streamlabs', connected: boolean) =>
      ({ app, connected, state: connected ? 'connected' : 'unreachable', status: () => ({}), run: async () => ({ ok: true, message: '' }) }) as unknown as DeckAppClient;
    const obsOn = client('obs', true);
    const obsOff = client('obs', false);
    const slOn = client('streamlabs', true);
    const slOff = client('streamlabs', false);
    expect(pickDeckApp(null, null)).toBeNull();
    expect(pickDeckApp(obsOff, null)).toBe(obsOff);
    expect(pickDeckApp(null, slOff)).toBe(slOff);
    expect(pickDeckApp(obsOn, slOff)).toBe(obsOn);
    expect(pickDeckApp(obsOff, slOn)).toBe(slOn);
    expect(pickDeckApp(obsOff, slOff)).toBe(slOff);
    expect(pickDeckApp(obsOn, slOn)).toBe(slOn);
  });

  it('uses Streamlabs for a link with both parts while neither is connected', async () => {
    const slobs = fakeStreamlabs();
    const obsOpened: string[] = [];
    engine = new BonkEngine({
      layer: layer(),
      url: URL,
      debug: false,
      onView: () => {},
      hash: `#obs=OBS-SECRET-91c2&slobs=${TOKEN}`,
      // OBS isn't running: its socket never answers.
      obsConnect: ((url: string) => {
        obsOpened.push(url);
        return { readyState: 0, onopen: null, onmessage: null, onclose: null, onerror: null, send() {}, close() {} };
      }) as never,
      slobsConnect: slobs.connect as never,
    });
    engine.start();
    await vi.advanceTimersByTimeAsync(1_500);
    expect(obsOpened).toHaveLength(1);
    expect(lastObs()).toMatchObject({ app: 'streamlabs', state: 'connected' });
    // Neither secret is reported anywhere.
    for (const secret of ['OBS-SECRET-91c2', TOKEN]) {
      expect(JSON.stringify(api.polls)).not.toContain(secret);
    }
    engine.stop();
    for (const secret of ['OBS-SECRET-91c2', TOKEN]) {
      expect(JSON.stringify(beacons)).not.toContain(secret);
    }
  });
});
