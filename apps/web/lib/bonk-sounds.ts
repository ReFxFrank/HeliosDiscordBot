import {
  MEDIA_AUDIO_MAX_BYTES,
  TWITCH_BONK_SOUNDS,
  bonkCustomSoundId,
  bonkSoundPath,
  type TwitchBonkSound,
  type TwitchBonkSoundRef,
} from '@refx/shared';
import type { BonkOverlaySound } from './twitch-bonk-types';

/**
 * Bonk's sound effects: six made on the spot with Web Audio (no files to host
 * or load) plus the sounds a channel uploads (fetched and decoded once, then
 * played from memory). Used by the overlay on every hit (and for !ribbit
 * check-ins) and by the dashboard's ▶ preview buttons. Nothing here ever throws: no audio (a server
 * render, an old browser, sound blocked, a file that won't load) just means
 * no sound, or the default one.
 */

export interface BonkSoundOptions {
  /** Multiplies every pitch (1 = as designed); small random changes keep a barrage lively. */
  pitch?: number;
}

/** A built-in sound that makes a noise. */
export type BonkBuiltinSound = Exclude<TwitchBonkSound, 'none'>;

/** What a hit actually plays; null is silence. */
export type BonkSoundChoice =
  | { kind: 'builtin'; sound: BonkBuiltinSound }
  | { kind: 'file'; sound: BonkOverlaySound }
  | null;

/** The channel's uploaded sounds and its default hit sound. */
export interface BonkSoundLibrary {
  sounds: readonly BonkOverlaySound[];
  /** Used for items set to "default" (and emotes, bit gems, raid emotes). */
  defaultSound: TwitchBonkSoundRef;
}

/** More hits than this sounding at once are skipped (a 100-item barrage stays a clatter, not a roar). */
const MAX_VOICES = 24;
/** An uploaded sound is faded out after this long (a hit sound, not a song). */
const MAX_FILE_SECONDS = 8;
/** A sound that failed to load is tried again on a settings refresh after this long. */
const RETRY_FAILED_MS = 60_000;
/** Give up on a download after this long. */
const FETCH_TIMEOUT_MS = 15_000;
/** Decoded sounds kept in memory (the overlay drops removed ones; previews add a few). */
const MAX_CACHED = 48;

type Synth = (ctx: AudioContext, out: AudioNode, t: number, pitch: number) => number;

let context: AudioContext | null = null;
let bus: AudioNode | null = null;
let noise: AudioBuffer | null = null;
let voices = 0;

/** The page's AudioContext (made on first use), without trying to start it. */
function audioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  if (!context || context.state === 'closed' || !bus) {
    context = new Ctor();
    // A gentle limiter so a pile of hits at once doesn't clip.
    const limiter = context.createDynamicsCompressor();
    limiter.threshold.value = -12;
    limiter.knee.value = 8;
    limiter.ratio.value = 8;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.2;
    limiter.connect(context.destination);
    bus = limiter;
    noise = null;
    voices = 0;
  }
  return context;
}

function audio(): { ctx: AudioContext; out: AudioNode } | null {
  const ctx = audioContext();
  if (!ctx || !bus) return null;
  if (ctx.state === 'suspended') void ctx.resume().catch(() => {});
  return { ctx, out: bus };
}

/**
 * Wake the audio up from a click or key press. Browsers keep sound off until
 * the page has been interacted with (OBS doesn't), so call this from a handler.
 */
export function unlockBonkAudio(): void {
  try {
    audio();
  } catch {
    // No audio.
  }
}

function noiseBuffer(ctx: AudioContext): AudioBuffer {
  if (noise && noise.sampleRate === ctx.sampleRate) return noise;
  const buffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
  const samples = buffer.getChannelData(0);
  for (let i = 0; i < samples.length; i += 1) samples[i] = Math.random() * 2 - 1;
  noise = buffer;
  return buffer;
}

/** A gain node that swells to `peak` in `attack` seconds then dies away over `decay`. */
function envelope(
  ctx: AudioContext,
  out: AudioNode,
  t: number,
  peak: number,
  attack: number,
  decay: number,
): GainNode {
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0.0001, t);
  gain.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), t + attack);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + attack + decay);
  gain.connect(out);
  return gain;
}

function tone(
  ctx: AudioContext,
  type: OscillatorType,
  from: number,
  to: number,
  t: number,
  glide: number,
  stop: number,
): OscillatorNode {
  const osc = ctx.createOscillator();
  osc.type = type;
  osc.frequency.setValueAtTime(from, t);
  osc.frequency.exponentialRampToValueAtTime(Math.max(to, 1), t + glide);
  osc.start(t);
  osc.stop(t + stop);
  return osc;
}

function burst(ctx: AudioContext, t: number, length: number): AudioBufferSourceNode {
  const src = ctx.createBufferSource();
  src.buffer = noiseBuffer(ctx);
  src.start(t, Math.random() * 0.5, length);
  return src;
}

function filter(
  ctx: AudioContext,
  type: BiquadFilterType,
  from: number,
  to: number,
  q: number,
  t: number,
  glide: number,
): BiquadFilterNode {
  const node = ctx.createBiquadFilter();
  node.type = type;
  node.Q.value = q;
  node.frequency.setValueAtTime(from, t);
  if (to !== from) node.frequency.exponentialRampToValueAtTime(Math.max(to, 1), t + glide);
  return node;
}

/** A hollow cartoon "bonk": a falling tone with a woody knock and a click on top. */
const bonk: Synth = (ctx, out, t, p) => {
  tone(ctx, 'sine', 620 * p, 150 * p, t, 0.16, 0.3).connect(envelope(ctx, out, t, 0.9, 0.002, 0.24));
  tone(ctx, 'triangle', 1300 * p, 420 * p, t, 0.07, 0.12).connect(
    envelope(ctx, out, t, 0.28, 0.001, 0.09),
  );
  const click = burst(ctx, t, 0.03);
  click
    .connect(filter(ctx, 'highpass', 2500, 2500, 0.7, t, 0))
    .connect(envelope(ctx, out, t, 0.45, 0.001, 0.02));
  return 0.3;
};

/** A soft, heavy thump: low noise and a sub-bass drop. */
const thud: Synth = (ctx, out, t, p) => {
  burst(ctx, t, 0.35)
    .connect(filter(ctx, 'lowpass', 900 * p, 140 * p, 0.8, t, 0.14))
    .connect(envelope(ctx, out, t, 1, 0.004, 0.26));
  tone(ctx, 'sine', 115 * p, 48 * p, t, 0.2, 0.34).connect(envelope(ctx, out, t, 0.8, 0.004, 0.3));
  return 0.36;
};

/** A rubber squeak: a rising, wobbling chirp through a nasal filter. */
const squeak: Synth = (ctx, out, t, p) => {
  const osc = ctx.createOscillator();
  osc.type = 'square';
  osc.frequency.setValueAtTime(720 * p, t);
  osc.frequency.exponentialRampToValueAtTime(1550 * p, t + 0.09);
  osc.frequency.exponentialRampToValueAtTime(1250 * p, t + 0.2);
  const wobble = ctx.createOscillator();
  wobble.frequency.value = 32;
  const depth = ctx.createGain();
  depth.gain.value = 45 * p;
  wobble.connect(depth).connect(osc.frequency);
  osc
    .connect(filter(ctx, 'bandpass', 1800 * p, 1800 * p, 1.6, t, 0))
    .connect(filter(ctx, 'lowpass', 4200, 4200, 0.7, t, 0))
    .connect(envelope(ctx, out, t, 0.55, 0.012, 0.22));
  osc.start(t);
  wobble.start(t);
  osc.stop(t + 0.26);
  wobble.stop(t + 0.26);
  return 0.26;
};

/** A springy "boing": a rising tone with a fast wobble that settles. */
const boing: Synth = (ctx, out, t, p) => {
  const osc = ctx.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(150 * p, t);
  osc.frequency.exponentialRampToValueAtTime(330 * p, t + 0.45);
  const lfo = ctx.createOscillator();
  lfo.frequency.setValueAtTime(15, t);
  lfo.frequency.linearRampToValueAtTime(9, t + 0.6);
  const depth = ctx.createGain();
  depth.gain.setValueAtTime(110 * p, t);
  depth.gain.exponentialRampToValueAtTime(4 * p, t + 0.6);
  lfo.connect(depth).connect(osc.frequency);
  osc.connect(envelope(ctx, out, t, 0.75, 0.006, 0.62));
  const over = ctx.createOscillator();
  over.type = 'triangle';
  over.frequency.setValueAtTime(300 * p, t);
  over.frequency.exponentialRampToValueAtTime(660 * p, t + 0.45);
  depth.connect(over.frequency);
  over.connect(envelope(ctx, out, t, 0.18, 0.006, 0.5));
  for (const node of [osc, lfo, over]) {
    node.start(t);
    node.stop(t + 0.66);
  }
  return 0.66;
};

/** A wet splat: a noise burst whose brightness drops fast, over a soft thump. */
const splat: Synth = (ctx, out, t, p) => {
  burst(ctx, t, 0.4)
    .connect(filter(ctx, 'bandpass', 2400 * p, 380 * p, 1.1, t, 0.2))
    .connect(envelope(ctx, out, t, 1, 0.002, 0.3));
  burst(ctx, t, 0.15)
    .connect(filter(ctx, 'lowpass', 500 * p, 500 * p, 0.7, t, 0))
    .connect(envelope(ctx, out, t, 0.7, 0.002, 0.12));
  tone(ctx, 'sine', 150 * p, 60 * p, t, 0.12, 0.16).connect(envelope(ctx, out, t, 0.45, 0.002, 0.13));
  return 0.4;
};

/** How far a held syllable sags (from its peak) by the time it lets go. */
const SAG = 0.8;

/**
 * A gain node that swells to `peak` in `attack` seconds, holds (sagging a
 * little, like a breath running out) and lets go over the last `release`
 * seconds of `length`: a held syllable rather than a hit that dies away.
 */
function held(
  ctx: AudioContext,
  out: AudioNode,
  t: number,
  peak: number,
  attack: number,
  length: number,
  release: number,
): GainNode {
  const gain = ctx.createGain();
  gain.gain.value = 0;
  gain.gain.setValueAtTime(0, t);
  gain.gain.linearRampToValueAtTime(peak, t + attack);
  gain.gain.linearRampToValueAtTime(peak * SAG, t + length - release);
  gain.gain.exponentialRampToValueAtTime(0.0001, t + length);
  gain.connect(out);
  return gain;
}

/** One croak's shape: how long, its pitch (start → end) and its mouth (band-pass centre, start → end). */
interface Croak {
  start: number;
  length: number;
  pitch: [number, number];
  mouth: [number, number];
  peak: number;
}

/**
 * One throaty croak: a low buzz chopped in volume about 40 times a second
 * (the rattle of a frog's throat rather than a clean tone). The buzz goes out
 * twice: low-passed, so its deep fundamental carries, and through a wide
 * band-pass that moves like a mouth shaping "ri" or "bi".
 */
function croak(ctx: AudioContext, out: AudioNode, t: number, p: number, shape: Croak): void {
  const start = t + shape.start;
  const { length } = shape;
  const osc = ctx.createOscillator();
  osc.type = 'sawtooth';
  osc.frequency.setValueAtTime(shape.pitch[0] * p, start);
  osc.frequency.exponentialRampToValueAtTime(shape.pitch[1] * p, start + length);
  // The rattle: the gain flips between 0.25 and 1 (a pulse, not a tremolo).
  const rattle = ctx.createGain();
  rattle.gain.value = 0.625;
  const lfo = ctx.createOscillator();
  lfo.type = 'square';
  lfo.frequency.setValueAtTime(40, start);
  const depth = ctx.createGain();
  depth.gain.value = 0.375;
  lfo.connect(depth).connect(rattle.gain);
  osc.connect(rattle);
  const body = held(ctx, out, start, shape.peak, 0.008, length, 0.035);
  rattle.connect(filter(ctx, 'lowpass', 1000 * p, 1000 * p, -3, start, 0)).connect(body);
  const mouth = ctx.createGain();
  mouth.gain.value = 0.7;
  rattle
    .connect(filter(ctx, 'bandpass', shape.mouth[0] * p, shape.mouth[1] * p, 1.2, start, length))
    .connect(mouth)
    .connect(body);
  for (const node of [osc, lfo]) {
    node.start(start);
    node.stop(start + length + 0.02);
  }
}

/** The loudest a croak can get, whatever goes into it (just under full scale). */
const CROAK_CEILING = 0.95;
/** How hard the soft clipper bends (tanh); higher is louder and grittier. */
const CROAK_DRIVE = 2;
let croakCurve: Float32Array<ArrayBuffer> | null = null;

/**
 * A soft clipper for the croaks: it rounds off their spikes so the whole
 * croak can sit as loud as a bonk (and sound a little gritty, like a throat)
 * without a sample ever passing CROAK_CEILING, at any pitch.
 */
function grit(ctx: AudioContext, out: AudioNode): AudioNode {
  if (!croakCurve) {
    const points = 1025;
    croakCurve = new Float32Array(points);
    for (let k = 0; k < points; k += 1) {
      const x = (k / (points - 1)) * 2 - 1;
      croakCurve[k] = CROAK_CEILING * Math.tanh(CROAK_DRIVE * x);
    }
  }
  const shaper = ctx.createWaveShaper();
  shaper.curve = croakCurve;
  shaper.connect(out);
  return shaper;
}

/**
 * A frog's "rib-bit": two held croaks, about 0.33 s in all, the second
 * sliding down. Driven into the soft clipper, it peaks around 0.9 and is as
 * loud as the bonk (checked by rendering both in bonk-sounds.test.ts).
 */
const ribbit: Synth = (ctx, out, t, p) => {
  const throat = grit(ctx, out);
  croak(ctx, throat, t, p, { start: 0, length: 0.13, pitch: [200, 230], mouth: [700, 1100], peak: 0.85 });
  croak(ctx, throat, t, p, { start: 0.17, length: 0.16, pitch: [235, 190], mouth: [1100, 750], peak: 0.85 });
  return 0.38;
};

const SYNTHS: Record<BonkBuiltinSound, Synth> = { bonk, thud, squeak, boing, splat, ribbit };

const level0to1 = (volume0to100: number) => Math.min(Math.max(Number(volume0to100) || 0, 0), 100) / 100;

/** Play one of Bonk's built-in sounds at a 0–100 volume. Never throws. */
export function playBonkSound(
  sound: TwitchBonkSound,
  volume0to100: number,
  options: BonkSoundOptions = {},
): void {
  try {
    if (sound === 'none' || !Object.prototype.hasOwnProperty.call(SYNTHS, sound)) return;
    const synth = SYNTHS[sound as BonkBuiltinSound];
    const level = level0to1(volume0to100);
    if (!synth || level <= 0 || voices >= MAX_VOICES) return;
    const ready = audio();
    if (!ready) return;
    const { ctx, out } = ready;
    const pitch = Math.min(Math.max(Number(options.pitch) || 1, 0.25), 4);
    // Loudness feels closer to linear on a curve.
    const voice = ctx.createGain();
    voice.gain.value = level * level * 0.9;
    voice.connect(out);
    const t = ctx.currentTime + 0.005;
    const length = synth(ctx, voice, t, pitch);
    voices += 1;
    setTimeout(
      () => {
        voices = Math.max(0, voices - 1);
        try {
          voice.disconnect();
        } catch {
          // Already gone.
        }
      },
      (length + 0.1) * 1000,
    );
  } catch {
    // No sound this time.
  }
}

// ── Choosing a sound ────────────────────────────────────────────────────────

const isBuiltin = (ref: string): ref is TwitchBonkSound =>
  (TWITCH_BONK_SOUNDS as readonly string[]).includes(ref);

/** A ref other than "default"; undefined when it can't be played (an uploaded sound that isn't there). */
function direct(
  ref: string,
  sounds: readonly BonkOverlaySound[],
  random: () => number,
): BonkSoundChoice | undefined {
  if (ref === 'none') return null;
  if (isBuiltin(ref)) return { kind: 'builtin', sound: ref as BonkBuiltinSound };
  if (ref === 'random') {
    // None ready: the caller falls back to the default sound, then the built-in bonk.
    if (sounds.length === 0) return undefined;
    const roll = Number(random());
    const index = Number.isFinite(roll)
      ? Math.min(Math.max(Math.floor(roll * sounds.length), 0), sounds.length - 1)
      : 0;
    return { kind: 'file', sound: sounds[index]! };
  }
  const id = bonkCustomSoundId(ref);
  const sound = id === null ? undefined : sounds.find((entry) => entry.id === id);
  return sound ? { kind: 'file', sound } : undefined;
}

/**
 * What a sound choice plays, from the uploaded sounds that can be played:
 * - a built-in sound plays itself ("none" is silence, null);
 * - "default" plays the library's default sound;
 * - "random" plays one of the uploaded sounds (the default sound when none can
 *   be played, then the built-in bonk);
 * - "custom:<id>" plays that upload, or the default sound when it isn't there
 *   (deleted, or it wouldn't load), or the built-in bonk when that isn't either.
 */
export function resolveBonkSound(
  ref: TwitchBonkSoundRef,
  library: BonkSoundLibrary,
  random: () => number = Math.random,
): BonkSoundChoice {
  const fallback = library.defaultSound === 'default' ? 'bonk' : library.defaultSound;
  const first = direct(ref === 'default' ? fallback : ref, library.sounds, random);
  if (first !== undefined) return first;
  const second = direct(fallback, library.sounds, random);
  return second !== undefined ? second : { kind: 'builtin', sound: 'bonk' };
}

/** The pitch for one hit: a little higher or lower each time when varied, else as recorded. */
export function bonkPitch(varyPitch: boolean, random: () => number = Math.random): number {
  if (!varyPitch) return 1;
  const roll = Number(random());
  return 0.92 + (Number.isFinite(roll) ? Math.min(Math.max(roll, 0), 1) : 0.5) * 0.16;
}

/** An uploaded sound's gain: the overlay volume times the sound's own (both 0–100), on a loudness curve. */
export function bonkFileGain(volume0to100: number, soundVolume0to100: number): number {
  const level = level0to1(volume0to100) * level0to1(soundVolume0to100);
  return level * level;
}

/** Only sounds uploaded here (same-origin /media/<id>.mp3|ogg|wav), with their path tidied. */
function usableSounds(sounds: readonly BonkOverlaySound[] | undefined): BonkOverlaySound[] {
  const out: BonkOverlaySound[] = [];
  for (const sound of sounds ?? []) {
    if (!sound || typeof sound.id !== 'string' || typeof sound.url !== 'string') continue;
    const url = bonkSoundPath(sound.url);
    if (!url) continue;
    const volume = Number(sound.volume);
    out.push({ id: sound.id, url, volume: Number.isFinite(volume) ? volume : 100 });
  }
  return out;
}

// ── Uploaded sounds ─────────────────────────────────────────────────────────

type BankEntry =
  | { state: 'loading'; wait: Promise<AudioBuffer | null> }
  | { state: 'ok'; buffer: AudioBuffer }
  | { state: 'failed'; at: number };

/**
 * Decoded uploaded sounds by address. Each is loaded once; a failure is
 * remembered (and only tried again on request, after a while). Exported for tests.
 */
export class BonkSoundBank {
  private readonly entries = new Map<string, BankEntry>();

  constructor(
    private readonly loader: (url: string) => Promise<AudioBuffer>,
    private readonly now: () => number = Date.now,
    private readonly max: number = MAX_CACHED,
  ) {}

  state(url: string): BankEntry['state'] | undefined {
    return this.entries.get(url)?.state;
  }

  buffer(url: string): AudioBuffer | null {
    const entry = this.entries.get(url);
    return entry?.state === 'ok' ? entry.buffer : null;
  }

  /** The decoded sound, or null when it won't load. Never rejects. */
  load(url: string, retryFailed = false): Promise<AudioBuffer | null> {
    const known = this.entries.get(url);
    if (known?.state === 'ok') return Promise.resolve(known.buffer);
    if (known?.state === 'loading') return known.wait;
    if (known?.state === 'failed' && !(retryFailed && this.now() - known.at >= RETRY_FAILED_MS)) {
      return Promise.resolve(null);
    }
    const run = async (): Promise<AudioBuffer | null> => {
      try {
        return (await this.loader(url)) ?? null;
      } catch {
        return null;
      }
    };
    const entry: BankEntry = {
      state: 'loading',
      wait: run().then((buffer) => {
        // Dropped (or replaced) while loading: leave it out.
        if (this.entries.get(url) === entry) {
          this.entries.set(url, buffer ? { state: 'ok', buffer } : { state: 'failed', at: this.now() });
        }
        return buffer;
      }),
    };
    this.entries.delete(url);
    this.entries.set(url, entry);
    for (const key of this.entries.keys()) {
      if (this.entries.size <= this.max) break;
      if (key !== url) this.entries.delete(key);
    }
    return entry.wait;
  }

  /** Forget every sound but these (removed from the settings). */
  keepOnly(urls: Iterable<string>): void {
    const keep = new Set(urls);
    for (const key of [...this.entries.keys()]) {
      if (!keep.has(key)) this.entries.delete(key);
    }
  }
}

function decode(ctx: AudioContext, data: ArrayBuffer): Promise<AudioBuffer> {
  return new Promise((resolve, reject) => {
    try {
      // Old Safari only has the callback form; everything else returns a promise too.
      const done = ctx.decodeAudioData(data, resolve, reject) as Promise<AudioBuffer> | undefined;
      if (done && typeof done.then === 'function') done.then(resolve, reject);
    } catch (error) {
      reject(error);
    }
  });
}

async function fetchSound(url: string): Promise<AudioBuffer> {
  const ctx = audioContext();
  if (!ctx) throw new Error('No audio');
  const controller = typeof AbortController === 'undefined' ? null : new AbortController();
  const timer = setTimeout(() => controller?.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, controller ? { signal: controller.signal } : undefined);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.arrayBuffer();
    // Uploads are capped well below this; anything bigger isn't one.
    if (data.byteLength === 0 || data.byteLength > MEDIA_AUDIO_MAX_BYTES * 4) throw new Error('Bad size');
    return trimBuffer(ctx, await decode(ctx, data));
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Keep only the part of a sound that can ever play (a hit stops after
 * MAX_FILE_SECONDS, at up to half speed), so a long, low-bitrate upload
 * doesn't sit in the OBS browser source as hundreds of MB of decoded audio.
 */
function trimBuffer(ctx: AudioContext, decoded: AudioBuffer): AudioBuffer {
  const keep = Math.ceil(MAX_FILE_SECONDS * 2 * decoded.sampleRate);
  if (!(decoded.length > keep)) return decoded;
  try {
    const out = ctx.createBuffer(decoded.numberOfChannels, keep, decoded.sampleRate);
    for (let channel = 0; channel < decoded.numberOfChannels; channel += 1) {
      out.getChannelData(channel).set(decoded.getChannelData(channel).subarray(0, keep));
    }
    return out;
  } catch {
    return decoded;
  }
}

const bank = new BonkSoundBank(fetchSound);

/**
 * Load the channel's uploaded sounds ahead of the first hit, and forget ones
 * no longer listed. Call when settings arrive. Never throws.
 */
export function preloadBonkSounds(sounds: readonly BonkOverlaySound[]): void {
  try {
    const list = usableSounds(sounds);
    bank.keepOnly(list.map((sound) => sound.url));
    for (const sound of list) void bank.load(sound.url, true);
  } catch {
    // They'll load on their first hit instead.
  }
}

function playBuffer(buffer: AudioBuffer, gain: number, pitch: number): void {
  if (!(gain > 0) || voices >= MAX_VOICES) return;
  const ready = audio();
  if (!ready) return;
  const { ctx, out } = ready;
  const rate = Math.min(Math.max(Number(pitch) || 1, 0.5), 2);
  const t = ctx.currentTime + 0.005;
  const voice = ctx.createGain();
  voice.gain.value = gain;
  voice.gain.setValueAtTime(gain, t);
  voice.connect(out);
  const src = ctx.createBufferSource();
  src.buffer = buffer;
  src.playbackRate.value = rate;
  src.connect(voice);
  const full = (Number(buffer.duration) || 0) / rate;
  const length = Math.min(full, MAX_FILE_SECONDS);
  src.start(t);
  if (full > MAX_FILE_SECONDS) {
    // A long upload: fade it out rather than let it run on.
    voice.gain.setValueAtTime(gain, t + MAX_FILE_SECONDS - 0.3);
    voice.gain.linearRampToValueAtTime(0.0001, t + MAX_FILE_SECONDS);
    src.stop(t + MAX_FILE_SECONDS);
  }
  voices += 1;
  let ended = false;
  const finish = () => {
    if (ended) return;
    ended = true;
    voices = Math.max(0, voices - 1);
    try {
      src.disconnect();
      voice.disconnect();
    } catch {
      // Already gone.
    }
  };
  src.onended = finish;
  setTimeout(finish, (length + 0.25) * 1000);
}

export interface BonkHitOptions {
  /** The overlay volume, 0–100. */
  volume: number;
  /** Play each hit slightly higher or lower. */
  varyPitch: boolean;
  /** Extra pitch for the built-in sounds only (bit gems ring higher). */
  synthPitch?: number;
  random?: () => number;
}

function play(choice: BonkSoundChoice, options: BonkHitOptions, random: () => number): void {
  if (!choice) return;
  const pitch = bonkPitch(options.varyPitch, random);
  if (choice.kind === 'builtin') {
    playBonkSound(choice.sound, options.volume, { pitch: pitch * (Number(options.synthPitch) || 1) });
    return;
  }
  const buffer = bank.buffer(choice.sound.url);
  if (buffer) playBuffer(buffer, bonkFileGain(options.volume, choice.sound.volume), pitch);
}

/**
 * The overlay's hit sound, played straight away from what has loaded: an
 * uploaded sound that hasn't loaded (yet, or ever) plays the default sound
 * this time, then the built-in bonk. Never throws.
 */
export function playBonkHit(
  ref: TwitchBonkSoundRef,
  library: BonkSoundLibrary,
  options: BonkHitOptions,
): void {
  try {
    const random = options.random ?? Math.random;
    const sounds = usableSounds(library.sounds);
    // Not preloaded, or a load that failed a while ago: start now, for the next
    // hit (the bank tries a failed sound again at most once a minute).
    for (const sound of sounds) {
      const state = bank.state(sound.url);
      if (state === undefined || state === 'failed') void bank.load(sound.url, true);
    }
    const ready = sounds.filter((sound) => bank.state(sound.url) === 'ok');
    play(resolveBonkSound(ref, { sounds: ready, defaultSound: library.defaultSound }, random), options, random);
  } catch {
    // No sound this time.
  }
}

export interface BonkPreviewOptions {
  sounds: readonly BonkOverlaySound[];
  defaultSound: TwitchBonkSoundRef;
  /** The overlay volume, 0–100. */
  volume: number;
  varyPitch?: boolean;
}

export interface BonkPreviewResult {
  /** What played (null: silence). */
  played: BonkSoundChoice;
  /** An uploaded sound it should have played wouldn't load, so something else played. */
  failed: boolean;
}

/**
 * Preview a sound choice on a normal page (the dashboard's ▶ buttons): call it
 * from the click handler, so the browser lets the sound start. An uploaded
 * sound is downloaded on demand; one that won't load falls back like on stream
 * (and `failed` says so). Never rejects.
 */
export async function playBonkSoundRef(
  ref: TwitchBonkSoundRef,
  options: BonkPreviewOptions,
): Promise<BonkPreviewResult> {
  const hit: BonkHitOptions = { volume: options.volume, varyPitch: options.varyPitch === true };
  let failed = false;
  try {
    unlockBonkAudio();
    let sounds = usableSounds(options.sounds);
    for (;;) {
      const choice = resolveBonkSound(ref, { sounds, defaultSound: options.defaultSound });
      if (choice?.kind !== 'file' || (await bank.load(choice.sound.url, true))) {
        play(choice, hit, Math.random);
        return { played: choice, failed };
      }
      failed = true;
      sounds = sounds.filter((sound) => sound.url !== choice.sound.url);
    }
  } catch {
    return { played: null, failed: true };
  }
}
