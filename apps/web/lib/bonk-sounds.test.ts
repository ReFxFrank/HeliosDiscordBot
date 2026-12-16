import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TWITCH_BONK_SOUNDS } from '@refx/shared';
import {
  BonkSoundBank,
  bonkFileGain,
  bonkPitch,
  resolveBonkSound,
  type BonkSoundLibrary,
} from './bonk-sounds';
import type * as SoundsModule from './bonk-sounds';
import type { BonkOverlaySound } from './twitch-bonk-types';

const ID_A = 'a'.repeat(24);
const ID_B = 'b'.repeat(24);
const ID_C = 'c'.repeat(24);
const A: BonkOverlaySound = { id: 'yay', url: `/media/${ID_A}.mp3`, volume: 80 };
const B: BonkOverlaySound = { id: 'oof', url: `/media/${ID_B}.ogg`, volume: 100 };
/** Its file is broken. */
const C: BonkOverlaySound = { id: 'bad', url: `/media/${ID_C}.wav`, volume: 100 };

const lib = (sounds: BonkOverlaySound[], defaultSound: BonkSoundLibrary['defaultSound'] = 'bonk') => ({
  sounds,
  defaultSound,
});

describe('resolveBonkSound', () => {
  it('plays built-in sounds as themselves, and none as silence', () => {
    expect(resolveBonkSound('thud', lib([A]))).toEqual({ kind: 'builtin', sound: 'thud' });
    expect(resolveBonkSound('none', lib([A]))).toBeNull();
  });

  it('plays an uploaded sound by id', () => {
    expect(resolveBonkSound('custom:oof', lib([A, B]))).toEqual({ kind: 'file', sound: B });
  });

  it('"default" plays the default sound, whatever it is', () => {
    expect(resolveBonkSound('default', lib([A], 'squeak'))).toEqual({ kind: 'builtin', sound: 'squeak' });
    expect(resolveBonkSound('default', lib([A], 'custom:yay'))).toEqual({ kind: 'file', sound: A });
    expect(resolveBonkSound('default', lib([A], 'none'))).toBeNull();
    expect(resolveBonkSound('default', lib([A, B], 'random'), () => 0.9)).toEqual({ kind: 'file', sound: B });
  });

  it('a missing upload falls back to the default sound, then to the built-in bonk', () => {
    expect(resolveBonkSound('custom:gone', lib([A], 'boing'))).toEqual({ kind: 'builtin', sound: 'boing' });
    expect(resolveBonkSound('custom:gone', lib([A], 'custom:yay'))).toEqual({ kind: 'file', sound: A });
    expect(resolveBonkSound('custom:gone', lib([A], 'none'))).toBeNull();
    expect(resolveBonkSound('custom:gone', lib([A], 'custom:also-gone'))).toEqual({
      kind: 'builtin',
      sound: 'bonk',
    });
    expect(resolveBonkSound('default', lib([], 'custom:gone'))).toEqual({ kind: 'builtin', sound: 'bonk' });
  });

  it('"random" picks among the uploads, or the default sound when there are none', () => {
    expect(resolveBonkSound('random', lib([A, B]), () => 0)).toEqual({ kind: 'file', sound: A });
    expect(resolveBonkSound('random', lib([A, B]), () => 0.99)).toEqual({ kind: 'file', sound: B });
    // A random() of exactly 1 (or junk) still lands on a sound.
    expect(resolveBonkSound('random', lib([A, B]), () => 1)).toEqual({ kind: 'file', sound: B });
    expect(resolveBonkSound('random', lib([A, B]), () => Number.NaN)).toEqual({ kind: 'file', sound: A });
    expect(resolveBonkSound('random', lib([], 'thud'))).toEqual({ kind: 'builtin', sound: 'thud' });
    expect(resolveBonkSound('random', lib([], 'none'))).toBeNull();
    // The default being "random" too still ends on a sound.
    expect(resolveBonkSound('random', lib([], 'random'))).toEqual({ kind: 'builtin', sound: 'bonk' });
  });

  it('a default sound of "default" (never valid) means the built-in bonk', () => {
    expect(resolveBonkSound('default', lib([A], 'default'))).toEqual({ kind: 'builtin', sound: 'bonk' });
  });
});

describe('bonkPitch and bonkFileGain', () => {
  it('varies the pitch only when asked', () => {
    expect(bonkPitch(false, () => 0)).toBe(1);
    expect(bonkPitch(true, () => 0)).toBeCloseTo(0.92);
    expect(bonkPitch(true, () => 1)).toBeCloseTo(1.08);
    expect(bonkPitch(true, () => Number.NaN)).toBeCloseTo(1);
  });

  it('multiplies the overlay volume by the sound volume, on a curve', () => {
    expect(bonkFileGain(100, 100)).toBe(1);
    expect(bonkFileGain(50, 80)).toBeCloseTo(0.16);
    expect(bonkFileGain(0, 100)).toBe(0);
    expect(bonkFileGain(150, -5)).toBe(0);
  });
});

describe('BonkSoundBank', () => {
  const buffer = (tag: string) => ({ tag }) as unknown as AudioBuffer;

  it('loads each sound once and remembers a failure', async () => {
    const loader = vi.fn(async (url: string) => {
      if (url === 'bad') throw new Error('nope');
      return buffer(url);
    });
    let now = 0;
    const bank = new BonkSoundBank(loader, () => now);
    const [one, two] = await Promise.all([bank.load('good'), bank.load('good')]);
    expect(one).toBe(two);
    expect(bank.state('good')).toBe('ok');
    expect(bank.buffer('good')).toBe(one);
    expect(await bank.load('bad')).toBeNull();
    expect(bank.state('bad')).toBe('failed');
    expect(await bank.load('bad', true)).toBeNull();
    expect(loader).toHaveBeenCalledTimes(2);
    // Tried again only on request, and only after a while.
    now = 61_000;
    expect(await bank.load('bad')).toBeNull();
    expect(loader).toHaveBeenCalledTimes(2);
    await bank.load('bad', true);
    expect(loader).toHaveBeenCalledTimes(3);
  });

  it('forgets dropped sounds, even one still loading', async () => {
    let finish: (value: AudioBuffer) => void = () => {};
    const bank = new BonkSoundBank((url) =>
      url === 'slow' ? new Promise<AudioBuffer>((resolve) => (finish = resolve)) : Promise.resolve(buffer(url)),
    );
    await bank.load('kept');
    const slow = bank.load('slow');
    bank.keepOnly(['kept']);
    finish(buffer('slow'));
    expect(await slow).not.toBeNull();
    expect(bank.state('slow')).toBeUndefined();
    expect(bank.state('kept')).toBe('ok');
  });

  it('keeps at most `max` sounds', async () => {
    const bank = new BonkSoundBank(async (url) => buffer(url), Date.now, 2);
    await bank.load('1');
    await bank.load('2');
    await bank.load('3');
    expect(bank.state('1')).toBeUndefined();
    expect(bank.state('2')).toBe('ok');
    expect(bank.state('3')).toBe('ok');
  });
});

// ── Playing, against a fake Web Audio and a fake dashboard ──────────────────

interface FakeNode {
  kind: string;
  buffer: { tag?: string } | null;
  gain: { value: number };
  playbackRate: { value: number };
  started: number | null;
}

function fakeAudio() {
  const sources: FakeNode[] = [];
  const gains: FakeNode[] = [];
  const param = () => ({
    value: 0,
    setValueAtTime() {},
    exponentialRampToValueAtTime() {},
    linearRampToValueAtTime() {},
  });
  const node = (kind: string): FakeNode & Record<string, unknown> => {
    const n: FakeNode & Record<string, unknown> = {
      kind,
      buffer: null,
      started: null,
      gain: param(),
      playbackRate: param(),
      frequency: param(),
      Q: param(),
      threshold: param(),
      knee: param(),
      ratio: param(),
      attack: param(),
      release: param(),
      connect: (to: unknown) => to,
      disconnect() {},
      start(t: number) {
        n.started = t;
      },
      stop() {},
    };
    return n;
  };
  class Ctx {
    state = 'running';
    currentTime = 0;
    sampleRate = 8000;
    destination = node('destination');
    createGain() {
      const n = node('gain');
      gains.push(n);
      return n;
    }
    createBufferSource() {
      const n = node('source');
      sources.push(n);
      return n;
    }
    createDynamicsCompressor = () => node('compressor');
    createOscillator = () => node('oscillator');
    createBiquadFilter = () => node('filter');
    createWaveShaper = () => node('shaper');
    createBuffer(_channels: number, length: number, rate: number) {
      return { sampleRate: rate, getChannelData: () => new Float32Array(length) };
    }
    resume = () => Promise.resolve();
    decodeAudioData(data: ArrayBuffer) {
      const tag = new TextDecoder().decode(data);
      return tag === 'broken' ? Promise.reject(new Error('bad file')) : Promise.resolve({ duration: 0.5, tag });
    }
  }
  /** Uploaded sounds the uploaded files hold. */
  const files: Record<string, string> = { [A.url]: 'yay', [B.url]: 'oof', [C.url]: 'broken' };
  const fetch = vi.fn(async (url: string) => {
    const body = files[url];
    if (body === undefined) return { ok: false, status: 404 } as Response;
    return {
      ok: true,
      status: 200,
      arrayBuffer: async () => new TextEncoder().encode(body).buffer,
    } as unknown as Response;
  });
  /** The uploaded sounds played, by file. */
  const played = () => sources.filter((s) => s.buffer?.tag).map((s) => s.buffer!.tag);
  /** Built-in synth hits (their noise bursts; every synth but squeak, boing and ribbit uses one). */
  const synthBursts = () => sources.filter((s) => !s.buffer?.tag).length;
  return { Ctx, fetch, sources, gains, played, synthBursts };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('playing sounds', () => {
  let fake: ReturnType<typeof fakeAudio>;
  let sounds: typeof SoundsModule;

  beforeEach(async () => {
    fake = fakeAudio();
    vi.stubGlobal('window', { AudioContext: fake.Ctx });
    vi.stubGlobal('fetch', fake.fetch);
    vi.resetModules();
    sounds = await import('./bonk-sounds');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('previews an uploaded sound, downloading it once, at overlay × sound volume', async () => {
    const options = { sounds: [A, B], defaultSound: 'bonk' as const, volume: 50 };
    const result = await sounds.playBonkSoundRef('custom:yay', options);
    expect(result).toEqual({ played: { kind: 'file', sound: A }, failed: false });
    expect(fake.played()).toEqual(['yay']);
    const source = fake.sources.at(-1)!;
    expect(source.playbackRate.value).toBe(1);
    expect(source.started).not.toBeNull();
    expect(fake.gains.at(-1)!.gain.value).toBeCloseTo(bonkFileGain(50, 80));

    await sounds.playBonkSoundRef('custom:yay', options);
    expect(fake.played()).toEqual(['yay', 'yay']);
    expect(fake.fetch).toHaveBeenCalledTimes(1);
  });

  it('varies an uploaded sound’s pitch only when asked', async () => {
    const random = vi.spyOn(Math, 'random').mockReturnValue(1);
    await sounds.playBonkSoundRef('custom:yay', { sounds: [A], defaultSound: 'bonk', volume: 50, varyPitch: true });
    random.mockRestore();
    expect(fake.sources.at(-1)!.playbackRate.value).toBeCloseTo(1.08);
  });

  it('a sound that won’t load falls back to the default and says so', async () => {
    const result = await sounds.playBonkSoundRef('custom:bad', {
      sounds: [A, C],
      defaultSound: 'custom:yay',
      volume: 60,
    });
    expect(result).toEqual({ played: { kind: 'file', sound: A }, failed: true });
    expect(fake.played()).toEqual(['yay']);

    const builtin = await sounds.playBonkSoundRef('custom:bad', { sounds: [C], defaultSound: 'thud', volume: 60 });
    expect(builtin).toEqual({ played: { kind: 'builtin', sound: 'thud' }, failed: true });
    expect(fake.synthBursts()).toBeGreaterThan(0);
    // Its failure was remembered.
    expect(fake.fetch.mock.calls.filter(([url]) => url === C.url)).toHaveLength(1);
  });

  it('plays nothing for "none" and ignores sounds that aren’t uploads', async () => {
    expect(await sounds.playBonkSoundRef('none', { sounds: [A], defaultSound: 'bonk', volume: 60 })).toEqual({
      played: null,
      failed: false,
    });
    const elsewhere = { id: 'x', url: 'https://evil.example/x.mp3', volume: 100 };
    const result = await sounds.playBonkSoundRef('custom:x', { sounds: [elsewhere], defaultSound: 'thud', volume: 60 });
    expect(result.played).toEqual({ kind: 'builtin', sound: 'thud' });
    expect(fake.fetch).not.toHaveBeenCalled();
    expect(fake.played()).toEqual([]);
  });

  it('the overlay plays the default until an upload has loaded, then the upload', async () => {
    const library = { sounds: [A], defaultSound: 'thud' as const };
    sounds.playBonkHit('custom:yay', library, { volume: 60, varyPitch: false });
    expect(fake.played()).toEqual([]);
    expect(fake.synthBursts()).toBe(1);
    await settle();
    sounds.playBonkHit('custom:yay', library, { volume: 60, varyPitch: false });
    expect(fake.played()).toEqual(['yay']);
    expect(fake.fetch).toHaveBeenCalledTimes(1);
  });

  it('preloading fetches every sound and drops removed ones', async () => {
    sounds.preloadBonkSounds([A, B]);
    await settle();
    expect(fake.fetch).toHaveBeenCalledTimes(2);
    sounds.playBonkHit('random', { sounds: [A, B], defaultSound: 'bonk' }, { volume: 60, varyPitch: false, random: () => 0.9 });
    expect(fake.played()).toEqual(['oof']);

    // B is removed, then comes back: it's downloaded again.
    sounds.preloadBonkSounds([A]);
    sounds.preloadBonkSounds([A, B]);
    await settle();
    expect(fake.fetch).toHaveBeenCalledTimes(3);
  });

  it('plays every built-in sound, the ribbit croak included, and nothing for "none" or volume 0', () => {
    for (const sound of TWITCH_BONK_SOUNDS) {
      const before = fake.gains.length;
      expect(() => sounds.playBonkSound(sound, 80)).not.toThrow();
      if (sound === 'none') expect(fake.gains.length).toBe(before);
      else expect(fake.gains.length).toBeGreaterThan(before);
    }
    const before = fake.gains.length;
    sounds.playBonkSound('ribbit', 0);
    expect(fake.gains.length).toBe(before);
  });

  it('never throws without audio', async () => {
    vi.stubGlobal('window', {});
    vi.resetModules();
    const bare = await import('./bonk-sounds');
    expect(() => bare.playBonkSound('bonk', 60)).not.toThrow();
    expect(() => bare.playBonkHit('custom:yay', { sounds: [A], defaultSound: 'bonk' }, { volume: 60, varyPitch: true })).not.toThrow();
    expect(await bare.playBonkSoundRef('custom:yay', { sounds: [A], defaultSound: 'bonk', volume: 60 })).toEqual({
      played: { kind: 'builtin', sound: 'bonk' },
      failed: true,
    });
  });
});

// ── How loud the built-ins are, rendered offline with Web Audio's own maths ──
//
// A tiny stand-in for an AudioContext that actually computes the samples:
// band-limited oscillators (the Fourier series the Web Audio spec defines,
// normalised to a peak of 1 like browsers do), RBJ-cookbook biquads exactly as
// the spec words them (low/high-pass Q in dB), and set/linear/exponential
// automation. The limiter is left out, so these are the levels going into it.

const RATE = 48_000;

/** Sine-series coefficient n of each built-in oscillator wave. */
const SERIES: Record<string, (n: number) => number> = {
  sine: (n) => (n === 1 ? 1 : 0),
  square: (n) => (n % 2 ? 4 / (n * Math.PI) : 0),
  sawtooth: (n) => (n % 2 ? 2 : -2) / (n * Math.PI),
  triangle: (n) => (n % 2 ? (8 * ((n - 1) / 2 % 2 ? -1 : 1)) / (n * Math.PI) ** 2 : 0),
};

const norms = new Map<string, number>();
/** Browsers scale each built-in wave so its full-band peak is exactly 1. */
function waveNorm(type: string): number {
  let norm = norms.get(type);
  if (norm === undefined) {
    let peak = 0;
    for (let k = 0; k < 4096; k += 1) {
      const theta = (2 * Math.PI * k) / 4096;
      let sum = 0;
      for (let n = 1; n <= 512; n += 1) sum += SERIES[type]!(n) * Math.sin(n * theta);
      peak = Math.max(peak, Math.abs(sum));
    }
    norm = 1 / peak;
    norms.set(type, norm);
  }
  return norm;
}

interface AutomationEvent {
  kind: 'set' | 'linear' | 'exp';
  time: number;
  value: number;
}

class RParam {
  readonly events: AutomationEvent[] = [];
  readonly inputs: RNode[] = [];
  constructor(public value: number) {}
  setValueAtTime(value: number, time: number) {
    this.add({ kind: 'set', value, time });
  }
  linearRampToValueAtTime(value: number, time: number) {
    this.add({ kind: 'linear', value, time });
  }
  exponentialRampToValueAtTime(value: number, time: number) {
    this.add({ kind: 'exp', value, time });
  }
  private add(event: AutomationEvent) {
    this.events.push(event);
    this.events.sort((a, b) => a.time - b.time);
  }
  /** The automated value at sample i, plus whatever is connected to the param. */
  at(i: number): number {
    const time = i / RATE;
    let value = this.value;
    let from = 0;
    for (const event of this.events) {
      if (time < event.time) {
        if (event.kind === 'set') break;
        const f = (time - from) / (event.time - from);
        value = event.kind === 'linear' ? value + (event.value - value) * f : value * (event.value / value) ** f;
        break;
      }
      value = event.value;
      from = event.time;
    }
    for (const node of this.inputs) value += node.out(i);
    return value;
  }
}

class RNode {
  readonly inputs: RNode[] = [];
  private last = -1;
  private cached = 0;
  connect<T>(to: T): T {
    (to as unknown as { inputs: RNode[] }).inputs.push(this);
    return to;
  }
  disconnect() {}
  /** Pulled once per sample, in order (every node's state moves one sample per pull). */
  out(i: number): number {
    if (this.last !== i) {
      this.cached = this.compute(i);
      this.last = i;
    }
    return this.cached;
  }
  protected input(i: number): number {
    let sum = 0;
    for (const node of this.inputs) sum += node.out(i);
    return sum;
  }
  protected compute(i: number): number {
    return this.input(i);
  }
}

class RGain extends RNode {
  readonly gain = new RParam(1);
  protected override compute(i: number): number {
    return this.input(i) * this.gain.at(i);
  }
}

class ROscillator extends RNode {
  type = 'sine';
  readonly frequency = new RParam(440);
  readonly detune = new RParam(0);
  private from = Infinity;
  private until = Infinity;
  private phase = 0;
  start(t = 0) {
    this.from = t;
  }
  stop(t = 0) {
    this.until = t;
  }
  protected override compute(i: number): number {
    const freq = this.frequency.at(i);
    const time = i / RATE;
    if (time < this.from || time >= this.until) return 0;
    const series = SERIES[this.type]!;
    const theta = 2 * Math.PI * this.phase;
    let sum = 0;
    for (let n = 1; n * Math.abs(freq) < RATE / 2; n += 1) {
      const b = series(n);
      if (b) sum += b * Math.sin(n * theta);
    }
    this.phase = (this.phase + freq / RATE) % 1;
    return sum * waveNorm(this.type);
  }
}

class RBiquad extends RNode {
  type = 'lowpass';
  readonly frequency = new RParam(350);
  readonly Q = new RParam(1);
  readonly gain = new RParam(0);
  readonly detune = new RParam(0);
  private x1 = 0;
  private x2 = 0;
  private y1 = 0;
  private y2 = 0;
  protected override compute(i: number): number {
    const w0 = (2 * Math.PI * Math.min(this.frequency.at(i), RATE / 2)) / RATE;
    const q = this.Q.at(i);
    const cos = Math.cos(w0);
    let b0: number;
    let b1: number;
    let b2: number;
    let alpha: number;
    if (this.type === 'bandpass') {
      alpha = Math.sin(w0) / (2 * q);
      [b0, b1, b2] = [alpha, 0, -alpha];
    } else {
      alpha = Math.sin(w0) / (2 * 10 ** (q / 20));
      [b0, b1, b2] =
        this.type === 'highpass' ? [(1 + cos) / 2, -(1 + cos), (1 + cos) / 2] : [(1 - cos) / 2, 1 - cos, (1 - cos) / 2];
    }
    const [a0, a1, a2] = [1 + alpha, -2 * cos, 1 - alpha];
    const x = this.input(i);
    const y = (b0 * x + b1 * this.x1 + b2 * this.x2 - a1 * this.y1 - a2 * this.y2) / a0;
    [this.x2, this.x1, this.y2, this.y1] = [this.x1, x, this.y1, y];
    return y;
  }
}

/** A WaveShaperNode without oversampling: the curve spans inputs −1…1, read with linear interpolation. */
class RShaper extends RNode {
  curve: Float32Array | null = null;
  oversample = 'none';
  protected override compute(i: number): number {
    const x = this.input(i);
    const curve = this.curve;
    if (!curve) return x;
    const v = ((curve.length - 1) / 2) * (x + 1);
    if (v <= 0) return curve[0]!;
    if (v >= curve.length - 1) return curve[curve.length - 1]!;
    const k = Math.floor(v);
    return curve[k]! + (curve[k + 1]! - curve[k]!) * (v - k);
  }
}

class RSource extends RNode {
  buffer: { getChannelData(channel: number): Float32Array } | null = null;
  readonly playbackRate = new RParam(1);
  private from = Infinity;
  private offset = 0;
  private until = Infinity;
  start(t = 0, offset = 0, duration = Infinity) {
    this.from = t;
    this.offset = offset;
    this.until = t + duration;
  }
  stop(t = 0) {
    this.until = Math.min(this.until, t);
  }
  protected override compute(i: number): number {
    const time = i / RATE;
    if (!this.buffer || time < this.from || time >= this.until) return 0;
    const data = this.buffer.getChannelData(0);
    return data[Math.floor((this.offset + time - this.from) * RATE)] ?? 0;
  }
}

class RenderContext {
  static last: RenderContext | null = null;
  state = 'running';
  currentTime = 0;
  sampleRate = RATE;
  readonly destination = new RNode();
  constructor() {
    RenderContext.last = this;
  }
  createGain = () => new RGain();
  createOscillator = () => new ROscillator();
  createBiquadFilter = () => new RBiquad();
  createBufferSource = () => new RSource();
  createWaveShaper = () => new RShaper();
  /** Passes straight through: these numbers are what goes into the limiter. */
  createDynamicsCompressor = () =>
    Object.assign(new RNode(), {
      threshold: new RParam(-24),
      knee: new RParam(30),
      ratio: new RParam(12),
      attack: new RParam(0.003),
      release: new RParam(0.25),
    });
  createBuffer(_channels: number, length: number, rate: number) {
    const data = new Float32Array(length);
    return { sampleRate: rate, length, duration: length / rate, getChannelData: () => data };
  }
  resume = () => Promise.resolve();
}

/** A built-in sound's samples at full volume, scaled to a voice gain of 1. */
async function render(sound: TwitchBonkSoundName, pitch = 1, seconds = 0.8): Promise<Float64Array> {
  vi.stubGlobal('window', { AudioContext: RenderContext });
  vi.resetModules();
  const { playBonkSound } = await import('./bonk-sounds');
  // The same noise every run.
  let seed = 12345;
  const random = vi.spyOn(Math, 'random').mockImplementation(() => (seed = (seed * 16807) % 2147483647) / 2147483647);
  playBonkSound(sound, 100, { pitch });
  random.mockRestore();
  const ctx = RenderContext.last!;
  const samples = new Float64Array(Math.round(seconds * RATE));
  // playBonkSound plays volume 100 at a voice gain of 0.9.
  for (let i = 0; i < samples.length; i += 1) samples[i] = ctx.destination.out(i) / 0.9;
  return samples;
}

type TwitchBonkSoundName = Exclude<(typeof TWITCH_BONK_SOUNDS)[number], 'none'>;

const dB = (level: number) => 20 * Math.log10(Math.max(level, 1e-9));

/** RMS of each 10 ms window, hopping 1 ms at a time. */
function windowRms(samples: Float64Array): number[] {
  const size = Math.round(0.01 * RATE);
  const hop = Math.round(0.001 * RATE);
  const out: number[] = [];
  for (let start = 0; start + size <= samples.length; start += hop) {
    let sum = 0;
    for (let i = start; i < start + size; i += 1) sum += samples[i]! ** 2;
    out.push(Math.sqrt(sum / size));
  }
  return out;
}

function loudness(samples: Float64Array) {
  const rms = windowRms(samples);
  const loudest = Math.max(...rms);
  return {
    peak: samples.reduce((max, s) => Math.max(max, Math.abs(s)), 0),
    loudest,
    /** Milliseconds within 10 dB of the loudest moment. */
    bodyMs: rms.filter((level) => level >= loudest / Math.sqrt(10)).length,
    rms,
  };
}

describe('built-in sound levels', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('the ribbit is about as loud as the bonk, and never clips, at any pitch', async () => {
    const bonk = loudness(await render('bonk'));
    // The check-in plays it a little higher or lower each time.
    for (const pitch of [0.92, 1, 1.08]) {
      const ribbit = loudness(await render('ribbit', pitch));
      expect(ribbit.peak).toBeLessThanOrEqual(0.95);
      expect(dB(ribbit.loudest)).toBeGreaterThan(dB(bonk.loudest) - 3);
    }
  });

  it('the ribbit is two held croaks, not two ticks', async () => {
    const { rms, loudest, bodyMs } = loudness(await render('ribbit'));
    // Most of its ~0.33 s stays near full loudness...
    expect(bodyMs).toBeGreaterThan(150);
    // ...with a clear break between the "rib" and the "bit".
    const loud = rms.map((level, k) => (level >= loudest / Math.sqrt(10) ? k : -1)).filter((k) => k >= 0);
    const between = rms.slice(loud[0], loud.at(-1));
    expect(Math.min(...between)).toBeLessThan(loudest / 10);
  });
});
