import type { VideoSample } from 'mediabunny';
import { isBare } from './cutout';
import { edgeOf, type Edge } from './key';
import { asPicture, asStill, drawFrame, fileTime, seenAt, type Picture } from './draw';
import { unrolled } from './loop';
import { mix, TOO_LOUD } from './mix';
import {
  docEnd,
  endOf,
  gainOf,
  isMain,
  RATE,
  SAMPLES_PER_TICK,
  canvasOf,
  TICKS,
  type Clip,
  type Doc,
} from './model';
import type { Frame } from './media';
import { Missing, Sound, type Sources } from './sources';
import type { Still } from './still';

/**
 * Plays a project: the sound sets the pace and the picture follows it. Paused,
 * it shows the exact picture; playing, it may skip one when the computer can't
 * keep up. The picture and the sound come from drawFrame and mix, the same two
 * the export uses.
 */

const BLOCK = RATE / 20;
/** How far ahead sound is handed over. Short, so a volume change is heard at once. */
const AHEAD = RATE / 5;
/** How far ahead files are read. */
const READ_AHEAD = 3 * RATE;
const QUEUE = 6;
/** Paused, a picture that takes longer than this (in ms) gets a loading circle. */
const SLOW = 250;

/** Lets the screen show what was just changed on it, before something that keeps the computer busy. */
const painted = () =>
  new Promise<void>((resolve) => {
    // In a tab that is put away nothing is painted.
    const late = setTimeout(resolve, 100);
    requestAnimationFrame(() =>
      setTimeout(() => {
        clearTimeout(late);
        resolve();
      }),
    );
  });

export interface PlayerState {
  playing: boolean;
  /** Playing, but held up by a file that is still being read. */
  waiting: boolean;
  /** Paused, and the picture that belongs here is still being read or worked out. */
  busy: boolean;
  /** The last place (in ticks) that was too loud, so it distorts. */
  loud: number | null;
  /** Something that should be on the picture is neither here nor on the server. */
  missing: boolean;
}

/** Decodes one clip's pictures a little ahead of when they're shown. */
class Reader {
  private readonly queue: Frame[] = [];
  private wake: (() => void) | null = null;
  private stopped = false;
  done = false;
  missing = false;
  /** When it broke off: the connection went, or its file was found again meanwhile. */
  failed: number | null = null;

  constructor(
    private readonly sources: Sources,
    readonly asset: string,
    /** Clip start minus file start, in ticks: the same while a clip only gets trimmed. */
    readonly offset: number,
    from: number,
    /** What the one before it found, until this one knows better. */
    missing = false,
  ) {
    this.missing = missing;
    void this.run(from);
  }

  private async run(from: number): Promise<void> {
    let time = from;
    try {
      for (;;) {
        const { media, until, key } = await this.sources.at(this.asset, time);
        for await (const frame of media.frames(time, until)) {
          this.sources.touch(key);
          if (this.stopped) {
            frame.sample.close();
            return;
          }
          this.missing = false;
          this.queue.push(frame);
          while (this.queue.length >= QUEUE && !this.stopped) {
            await new Promise<void>((resolve) => (this.wake = resolve));
          }
          if (this.stopped) return;
        }
        if (until === Infinity) break;
        time = until;
      }
    } catch (err) {
      this.missing = err instanceof Missing;
      this.failed = performance.now();
    } finally {
      this.done = true;
    }
  }

  /** The picture showing at a file time; earlier ones are let go. */
  take(time: number): Frame | null {
    while ((this.queue[1]?.time ?? Infinity) <= time) this.queue.shift()?.sample.close();
    if (this.queue.length < QUEUE) {
      this.wake?.();
      this.wake = null;
    }
    const first = this.queue[0];
    return first && first.time <= time ? first : null;
  }

  /** Whether playing can go on at a file time without the picture falling far behind. */
  ready(time: number, slack: number): boolean {
    const last = this.queue.at(-1);
    return (
      this.done || this.queue.length >= QUEUE || (last !== undefined && last.time >= time - slack)
    );
  }

  stop(): void {
    this.stopped = true;
    this.wake?.();
    for (const frame of this.queue.splice(0)) frame.sample.close();
  }
}

export class Player {
  readonly sound: Sound;
  private readonly ctx: CanvasRenderingContext2D | null;
  private audio: AudioContext | null = null;
  private volumeNode: GainNode | null = null;
  private volume = 1;

  private state: PlayerState = {
    playing: false,
    waiting: false,
    busy: false,
    loud: null,
    missing: false,
  };
  private at = 0;

  /** While playing: timeline sample `anchor.pos` is heard at `anchor.time`. */
  private anchor = { pos: 0, time: 0 };
  /** Up to which timeline sample sound was handed over. */
  private cursor = 0;
  private handed: { source: AudioBufferSourceNode; pos: number; time: number }[] = [];
  private readonly readers = new Map<string, Reader>();
  private pumping: ReturnType<typeof setInterval> | null = null;
  private drawing = 0;
  private stillWanted = false;
  private stillBusy = false;
  private disposed = false;
  /** What was given, with everything that repeats in pieces. */
  private doc: Doc;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly sources: Sources,
    private given: Doc,
    /** Called with every step of the playhead; it must be cheap. */
    private readonly onTick: (tick: number) => void,
    private readonly onState: (state: PlayerState) => void,
  ) {
    this.doc = unrolled(given);
    this.sound = new Sound(sources);
    // See-through where the project is.
    this.ctx = canvas.getContext('2d');
    this.size();
    this.still();
  }

  get tick(): number {
    return this.at;
  }

  private set(patch: Partial<PlayerState>): void {
    const next = { ...this.state, ...patch };
    if ((Object.keys(patch) as (keyof PlayerState)[]).every((k) => this.state[k] === next[k]))
      return;
    this.state = next;
    this.onState(next);
  }

  private size(): void {
    const { w, h } = canvasOf(this.doc);
    if (this.canvas.width !== w) this.canvas.width = w;
    if (this.canvas.height !== h) this.canvas.height = h;
  }

  /** Also shows the whole recording that is at the playhead, on this small canvas. */
  mirror(canvas: HTMLCanvasElement): () => void {
    this.mirrored = canvas;
    if (!this.state.playing) this.still();
    return () => {
      if (this.mirrored === canvas) this.mirrored = null;
    };
  }
  private mirrored: HTMLCanvasElement | null = null;
  private drawMirror(doc: Doc, tick: number, pictures: ReadonlyMap<string, Picture>): void {
    const canvas = this.mirrored;
    const ctx = canvas?.getContext('2d', { alpha: false });
    if (!canvas || !ctx) return;
    const clip = seenAt(doc, tick).find(isMain);
    const picture = clip && pictures.get(clip.id);
    this.mirroredAsset = null;
    if (!picture?.width || !picture.height) {
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      return;
    }
    const scale = Math.min(1, 800 / Math.max(picture.width, picture.height));
    const w = Math.max(1, Math.round(picture.width * scale));
    const h = Math.max(1, Math.round(picture.height * scale));
    if (canvas.width !== w) canvas.width = w;
    if (canvas.height !== h) canvas.height = h;
    ctx.imageSmoothingQuality = 'high';
    picture.draw(ctx, 0, 0, w, h);
    this.mirroredAsset = clip!.asset;
  }
  private mirroredAsset: string | null = null;
  /** The colour around what the recording at the playhead shows. Known while it is shown by itself. */
  edge(): (Edge & { asset: string }) | null {
    if (!this.mirrored || this.mirroredAsset === null) return null;
    const [w, h] = [64, 64];
    const small = new OffscreenCanvas(w, h).getContext('2d', { alpha: false });
    if (!small) return null;
    small.drawImage(this.mirrored, 0, 0, w, h);
    return { ...edgeOf(small.getImageData(0, 0, w, h).data, w, h), asset: this.mirroredAsset };
  }

  /** The same of whatever is at the playhead, paused. */
  edgeOf(asset: string): (Edge & { bare: boolean }) | null {
    const [w, h] = [64, 64];
    const small = new OffscreenCanvas(w, h).getContext('2d');
    if (!small) return null;
    const still = this.stills.get(asset);
    const sample = [...this.shown].find(([key]) => key.startsWith(`${asset}:`))?.[1];
    if (still) small.drawImage(still.at(0), 0, 0, w, h);
    else if (sample) sample.draw(small, 0, 0, w, h);
    else return null;
    const { data } = small.getImageData(0, 0, w, h);
    return { ...edgeOf(data, w, h), bare: isBare(data, w, h) };
  }

  private plain = false;
  /** Paused, leave out the effects on the videos: their parts are being put somewhere. */
  setPlain(plain: boolean): void {
    if (plain === this.plain) return;
    this.plain = plain;
    if (!this.state.playing) this.still();
  }

  /** The project changed. While playing, the sound that wasn't heard yet is mixed again. */
  setDoc(doc: Doc): void {
    if (doc === this.given) return;
    this.given = doc;
    this.doc = unrolled(doc);
    this.size();
    this.set({ loud: null });
    if (!this.state.playing) {
      this.still();
      return;
    }
    for (const [id, reader] of this.readers) {
      const clip = this.doc.clips.find((each) => each.id === id);
      if (clip?.asset === reader.asset && clip.start - clip.in === reader.offset) continue;
      reader.stop();
      this.readers.delete(id);
    }
    this.takeBack();
    this.pump();
  }

  /** What a file consists of changed (it arrived, or was found again): try again. */
  refresh(asset: string): void {
    this.sound.forget(asset);
    for (const [id, reader] of this.readers) {
      if (reader.asset !== asset) continue;
      reader.stop();
      this.readers.delete(id);
    }
    if (!this.state.playing) this.still();
  }

  /** What is showing, small, as an address for a picture. */
  shot(side: number): string {
    const small = document.createElement('canvas');
    const scale = Math.min(1, side / Math.max(this.canvas.width, this.canvas.height));
    small.width = Math.max(1, Math.round(this.canvas.width * scale));
    small.height = Math.max(1, Math.round(this.canvas.height * scale));
    const ctx = small.getContext('2d');
    if (!ctx) return '';
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(this.canvas, 0, 0, small.width, small.height);
    return small.toDataURL('image/webp', 0.85);
  }

  /** A small JPEG of what is showing; null when that is nothing much, or isn't there yet. */
  async picture(): Promise<Blob | null> {
    const at = Math.min(this.at, docEnd(this.doc) - 1);
    const shows = this.doc.clips.some(
      (clip) =>
        (clip.line === 'video' || this.doc.shape === 'picture') &&
        clip.start <= at &&
        at < endOf(clip),
    );
    if (!shows || this.stillBusy || this.state.waiting || this.state.missing) return null;
    const small = document.createElement('canvas');
    const scale = 320 / Math.max(this.canvas.width, this.canvas.height);
    small.width = Math.round(this.canvas.width * scale);
    small.height = Math.round(this.canvas.height * scale);
    const ctx = small.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(this.canvas, 0, 0, small.width, small.height);
    // A video that fades in is black at its start: that says nothing about it.
    const { data } = ctx.getImageData(0, 0, small.width, small.height);
    let light = 0;
    for (let i = 0; i < data.length; i += 4) light += data[i]! + data[i + 1]! + data[i + 2]!;
    if (light / (data.length / 4) < 3 * 10) return null;
    return new Promise((resolve) => small.toBlob(resolve, 'image/jpeg', 0.8));
  }

  setVolume(volume: number): void {
    this.volume = volume;
    if (this.audio) this.volumeNode?.gain.setTargetAtTime(volume, this.audio.currentTime, 0.01);
  }

  // ── Playing ───────────────────────────────────────────────────────────────

  async play(): Promise<void> {
    if (this.state.playing || this.disposed) return;
    const end = docEnd(this.doc);
    if (end === 0) return;
    if (this.at >= end) this.go(0);
    if (!this.audio) {
      this.audio = new AudioContext({ sampleRate: RATE, latencyHint: 'interactive' });
      this.volumeNode = this.audio.createGain();
      this.volumeNode.gain.value = this.volume;
      this.volumeNode.connect(this.audio.destination);
    }
    this.set({ playing: true, waiting: true, loud: null });
    if (!this.stillBusy) this.letGo(null);
    await this.audio.resume();
    // Pressed twice while the sound was starting: the other press already goes on.
    if (!this.state.playing || this.disposed || this.pumping) return;
    this.cursor = this.at * SAMPLES_PER_TICK;
    this.anchor = { pos: this.cursor, time: this.audio.currentTime };
    this.pumping = setInterval(() => this.pump(), 30);
    this.pump();
    this.drawing = requestAnimationFrame(this.frame);
  }

  pause(): void {
    if (!this.state.playing) return;
    if (this.pumping) clearInterval(this.pumping);
    this.pumping = null;
    cancelAnimationFrame(this.drawing);
    for (const { source } of this.handed.splice(0)) source.stop();
    for (const reader of this.readers.values()) reader.stop();
    this.readers.clear();
    this.set({ playing: false, waiting: false });
    this.still();
  }

  toggle(): void {
    if (this.state.playing) this.pause();
    else void this.play();
  }

  seek(tick: number): void {
    const to = Math.max(0, Math.min(docEnd(this.doc), Math.round(tick)));
    if (this.state.playing) {
      for (const { source } of this.handed.splice(0)) source.stop();
      for (const reader of this.readers.values()) reader.stop();
      this.readers.clear();
      this.cursor = to * SAMPLES_PER_TICK;
      this.anchor = { pos: this.cursor, time: this.audio?.currentTime ?? 0 };
      this.go(to);
      this.pump();
    } else {
      this.go(to);
      this.still();
    }
  }

  private go(tick: number): void {
    this.at = tick;
    this.onTick(tick);
  }

  /** The timeline sample that is heard right now. */
  private heard(): number {
    if (!this.audio) return this.anchor.pos;
    const late = this.audio.outputLatency || 0;
    const passed = Math.max(0, this.audio.currentTime - late - this.anchor.time) * RATE;
    return Math.min(this.cursor, this.anchor.pos + passed);
  }

  /** Takes back sound that was handed over but won't be heard for a moment yet. */
  private takeBack(): void {
    if (!this.audio) return;
    const soon = this.audio.currentTime + 0.02;
    const keep = this.handed.filter((each) => each.time <= soon);
    const back = this.handed.filter((each) => each.time > soon);
    this.handed = keep;
    for (const each of back) {
      each.source.stop();
      this.cursor = Math.min(this.cursor, each.pos);
    }
  }

  /** Whether everything that is heard and seen from a timeline sample on has been read. */
  private ready(pos: number): boolean {
    let ready = true;
    for (const clip of this.doc.clips) {
      if (gainOf(this.doc, clip) === 0) continue;
      const begin = clip.start * SAMPLES_PER_TICK;
      const end = endOf(clip) * SAMPLES_PER_TICK;
      for (let at = pos; at < pos + READ_AHEAD; at += RATE / 2) {
        const a = Math.max(at, begin);
        const b = Math.min(at + RATE / 2, end);
        if (a >= b) continue;
        const from = clip.in * SAMPLES_PER_TICK + (a - begin);
        const ok = this.sound.ready(clip, from, b - a);
        if (!ok && a < pos + BLOCK) ready = false;
      }
    }
    const tick = Math.floor(pos / SAMPLES_PER_TICK);
    // After a hold-up the picture has to be there; while playing it may lag a little.
    const slack = this.state.waiting ? 0.02 : 0.4;
    for (const clip of this.videoAt(tick)) {
      if (!this.reader(clip, tick).ready(fileTime(clip, tick), slack)) ready = false;
    }
    return ready;
  }

  private videoAt(tick: number): Clip[] {
    return seenAt(this.doc, tick).filter(
      (clip) => this.sources.assets.get(clip.asset)?.kind === 'video',
    );
  }

  private reader(clip: Clip, tick: number): Reader {
    const had = this.readers.get(clip.id);
    // One that broke off is tried again after a moment.
    if (had && (had.failed === null || performance.now() - had.failed < 1500)) return had;
    had?.stop();
    const from = fileTime(clip, Math.max(tick, clip.start));
    const reader = new Reader(this.sources, clip.asset, clip.start - clip.in, from, had?.missing);
    this.readers.set(clip.id, reader);
    return reader;
  }

  /** Mixes and hands over the next bits of sound. */
  private pump(): void {
    const { audio, volumeNode } = this;
    if (!audio || !volumeNode || !this.state.playing) return;
    const end = docEnd(this.doc) * SAMPLES_PER_TICK;
    this.handed = this.handed.filter((each) => each.time + BLOCK / RATE > audio.currentTime);
    let heard = this.anchor.pos + (audio.currentTime - this.anchor.time) * RATE;
    while (this.cursor < Math.min(end, heard + AHEAD)) {
      if (!this.ready(this.cursor)) {
        // Only a hold-up once what was handed over has run out.
        if (heard >= this.cursor) this.set({ waiting: true });
        return;
      }
      if (heard > this.cursor || this.state.waiting) {
        // Starting, or going on after a hold-up: from here on, from now.
        this.anchor = { pos: this.cursor, time: audio.currentTime + 0.03 };
        heard = this.cursor;
        this.set({ waiting: false });
      }
      const frames = Math.min(BLOCK, end - this.cursor);
      const buffer = audio.createBuffer(2, frames, RATE);
      const out = { l: buffer.getChannelData(0), r: buffer.getChannelData(1) };
      const peak = mix(this.doc, this.cursor, frames, this.sound.read, out);
      if (peak > TOO_LOUD) this.set({ loud: Math.floor(this.cursor / SAMPLES_PER_TICK) });
      const source = audio.createBufferSource();
      source.buffer = buffer;
      source.connect(volumeNode);
      const time = this.anchor.time + (this.cursor - this.anchor.pos) / RATE;
      source.start(time);
      this.handed.push({ source, pos: this.cursor, time });
      this.cursor += frames;
    }
  }

  private readonly frame = (): void => {
    if (!this.state.playing) return;
    this.drawing = requestAnimationFrame(this.frame);
    const end = docEnd(this.doc);
    const tick = Math.min(end, Math.floor(this.heard() / SAMPLES_PER_TICK));
    if (tick >= end) {
      this.go(end);
      this.pause();
      return;
    }
    if (tick !== this.at) this.go(tick);
    if (this.state.waiting) return;

    for (const clip of this.doc.clips) {
      const kind = this.sources.assets.get(clip.asset)?.kind;
      if (kind === 'audio' || clip.figure) continue;
      // The next one starts reading a second before its turn, so a cut plays through.
      const soon = clip.start - tick;
      if (endOf(clip) <= tick || soon > TICKS) {
        this.readers.get(clip.id)?.stop();
        this.readers.delete(clip.id);
      } else if (soon > 0 && kind === 'video') this.reader(clip, tick);
      else if (soon > 0 && kind === 'image' && !this.stills.has(clip.asset)) {
        void this.loadStill(clip.asset);
      }
    }
    if (!this.ctx) return;
    let late = false;
    let missing = false;
    const pictures = new Map<string, Picture>();
    for (const clip of seenAt(this.doc, tick)) {
      if (clip.figure) continue;
      const kind = this.sources.assets.get(clip.asset)?.kind;
      if (kind === 'video') {
        const reader = this.reader(clip, tick);
        const frame = reader.take(fileTime(clip, tick));
        if (frame) pictures.set(clip.id, asPicture(frame.sample));
        else if (!reader.done && !reader.missing) late = true;
        missing ||= reader.missing && !frame;
      } else if (kind === 'image') {
        const still = this.stills.get(clip.asset);
        const key = this.doc.keys?.[clip.asset];
        if (still) pictures.set(clip.id, asStill(still, fileTime(clip, tick), key));
        else void this.loadStill(clip.asset);
      } else if (!kind) missing = true;
    }
    // Rather the last picture a moment longer than a black flash.
    if (!late) {
      drawFrame(this.ctx, this.doc, tick, (clip) => pictures.get(clip.id) ?? null);
      this.drawMirror(this.doc, tick, pictures);
    }
    this.set({ missing });
  };

  private readonly stills = new Map<string, Still>();
  private async loadStill(asset: string): Promise<Still | null> {
    try {
      const still = await this.sources.picture(asset);
      this.stills.set(asset, still);
      return still;
    } catch {
      return null;
    }
  }
  forget(asset: string): void {
    this.stills.delete(asset);
    this.letGo(asset);
    this.refresh(asset);
  }

  // ── Paused ────────────────────────────────────────────────────────────────

  /**
   * The videos' pictures that were drawn last, by file and time: while a sticker
   * is dragged over a paused video, that doesn't have to be read again and again.
   */
  private readonly shown = new Map<string, VideoSample>();
  /** Lets go of the ones of a file, or of all but `keep`. */
  private letGo(asset: string | null, keep: ReadonlySet<string> = new Set()): void {
    for (const [key, sample] of this.shown) {
      if (keep.has(key) || (asset !== null && !key.startsWith(`${asset}:`))) continue;
      this.shown.delete(key);
      sample.close();
    }
  }

  /** Says so when it takes long. Every picture that does come starts the count again: nothing flickers while dragging. */
  private slow: ReturnType<typeof setTimeout> | null = null;
  private drawn = false;
  private watchSlow(): void {
    if (this.slow) clearTimeout(this.slow);
    this.slow = setTimeout(
      () => {
        if (this.stillBusy && !this.state.playing && !this.disposed) this.set({ busy: true });
      },
      // Until the first one there is nothing but black.
      this.drawn ? SLOW : 0,
    );
  }
  private readonly waitingFor: (() => void)[] = [];
  /** Once the picture at the playhead is there. */
  settled(): Promise<void> {
    if (!this.stillBusy) return Promise.resolve();
    return new Promise((resolve) => this.waitingFor.push(resolve));
  }

  /** Draws the exact picture at the playhead. While that is busy, only the latest wish counts. */
  private still(): void {
    this.stillWanted = true;
    if (this.stillBusy) return;
    this.stillBusy = true;
    this.watchSlow();
    void (async () => {
      while (this.stillWanted && !this.state.playing && !this.disposed) {
        this.stillWanted = false;
        try {
          await this.drawStill(this.doc, Math.min(this.at, Math.max(0, docEnd(this.doc) - 1)));
        } catch {
          // A file was deleted while it was being drawn; that asks for a new picture itself.
        }
        this.drawn = true;
        if (this.stillWanted) this.watchSlow();
      }
      this.stillBusy = false;
      if (this.slow) clearTimeout(this.slow);
      this.set({ busy: false });
      for (const resolve of this.waitingFor.splice(0)) resolve();
    })();
  }

  private async drawStill(doc: Doc, tick: number): Promise<void> {
    let missing = false;
    const pictures = new Map<string, Picture>();
    const used = new Set<string>();
    await Promise.all(
      seenAt(doc, tick).map(async (clip) => {
        if (clip.figure) return;
        const kind = this.sources.assets.get(clip.asset)?.kind;
        try {
          if (kind === 'video') {
            const time = fileTime(clip, tick);
            const key = `${clip.asset}:${time}`;
            const { media } = await this.sources.at(clip.asset, time);
            let sample = this.shown.get(key) ?? null;
            if (!sample) {
              sample = await media.frameAt(time);
              if (!sample) return;
              // Asked for twice at once: one is enough.
              const other = this.shown.get(key);
              if (other) {
                sample.close();
                sample = other;
              } else this.shown.set(key, sample);
            }
            used.add(key);
            pictures.set(clip.id, asPicture(sample));
          } else if (kind === 'image') {
            const still = await this.loadStill(clip.asset);
            if (!still) {
              missing = true;
              return;
            }
            const time = fileTime(clip, tick);
            const key = doc.keys?.[clip.asset];
            if (key && still.waits(time, key)) await painted();
            pictures.set(clip.id, asStill(still, time, key));
          } else if (!kind) missing = true;
        } catch (err) {
          missing ||= err instanceof Missing;
        }
      }),
    );
    if (this.ctx && !this.state.playing && !this.disposed) {
      drawFrame(this.ctx, doc, tick, (clip) => pictures.get(clip.id) ?? null, this.plain);
      this.drawMirror(doc, tick, pictures);
      this.set({ missing });
    }
    this.letGo(null, this.state.playing || this.disposed ? undefined : used);
  }

  dispose(): void {
    this.pause();
    this.disposed = true;
    if (this.slow) clearTimeout(this.slow);
    if (!this.stillBusy) this.letGo(null);
    void this.audio?.close();
  }
}
