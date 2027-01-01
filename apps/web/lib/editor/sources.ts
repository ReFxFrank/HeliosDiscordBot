import type { Pcm, ReadPcm } from './mix';
import { stretches } from './loop';
import { Media } from './media';
import { Still } from './still';
import { isComplete, PART_SECONDS, RATE, TICKS, WHOLE, type Asset, type Clip } from './model';

/**
 * Where each file's bytes come from: the file on this computer when it is
 * there, else what the server saved.
 */

/** This part of the file is neither on this computer nor on the server. */
export class Missing extends Error {}

const KEEP_OPEN = 16;

export class Sources {
  assets: ReadonlyMap<string, Asset> = new Map();
  private readonly files = new Map<string, File>();
  private readonly open = new Map<string, Promise<Media>>();
  private readonly pictures = new Map<string, Promise<Still>>();

  constructor(
    private readonly url: (file: string) => string,
    /** A file on this computer went away or changed. */
    private readonly onLost: (asset: string) => void = () => undefined,
  ) {}

  local(asset: string): File | null {
    return this.files.get(asset) ?? null;
  }
  setLocal(asset: string, file: File): void {
    this.files.set(asset, file);
  }

  /** Forgets everything about a file, e.g. once it's deleted. */
  forget(asset: string): void {
    this.files.delete(asset);
    void this.pictures.get(asset)?.then(
      (picture) => picture.close(),
      () => undefined,
    );
    this.pictures.delete(asset);
    for (const [key, media] of this.open) {
      if (!key.startsWith(`${asset}:`)) continue;
      this.open.delete(key);
      void media.then(
        (m) => m.close(),
        () => undefined,
      );
    }
  }

  /** Whether the stretch a clip plays can be read right now. */
  has(clip: Clip): boolean {
    // An effect or a shape needs none.
    if (!clip.asset) return true;
    const asset = this.assets.get(clip.asset);
    if (!asset) return false;
    if (this.files.has(asset.id)) return true;
    if (asset.stored === 'whole') return asset.files.some(isComplete);
    return stretches(clip).every((piece) => {
      const first = Math.floor(piece.in / TICKS / PART_SECONDS);
      const last = Math.floor((piece.in + piece.len - 1) / TICKS / PART_SECONDS);
      for (let cell = first; cell <= last; cell++) {
        if (!asset.files.some((file) => file.cell === cell && isComplete(file))) return false;
      }
      return true;
    });
  }

  /** Still being read: so it isn't closed as the one used longest ago. */
  touch(key: string): void {
    const media = this.open.get(key);
    if (!media) return;
    this.open.delete(key);
    this.open.set(key, media);
  }

  private media(key: string, make: () => Promise<Media>): Promise<Media> {
    const had = this.open.get(key);
    // Taken out and put back, so the ones used longest ago are at the front.
    this.open.delete(key);
    const media = had ?? make();
    this.open.set(key, media);
    if (!had) {
      media.catch(() => this.open.delete(key));
      for (const [old, gone] of this.open) {
        if (this.open.size <= KEEP_OPEN) break;
        this.open.delete(old);
        // Whoever still reads from it gets a moment to finish.
        setTimeout(
          () =>
            void gone.then(
              (m) => m.close(),
              () => undefined,
            ),
          10_000,
        );
      }
    }
    return media;
  }

  /** The file to read a file time from, and up to where it can be read. */
  async at(id: string, time: number): Promise<{ media: Media; until: number; key: string }> {
    const asset = this.assets.get(id);
    if (!asset) throw new Missing();
    const file = this.files.get(id);
    if (file) {
      try {
        // One byte: whether the file is still there and still the same.
        await file.slice(0, 1).arrayBuffer();
        const key = `${id}:local`;
        return { media: await this.media(key, () => Media.open(file)), until: Infinity, key };
      } catch {
        this.forget(id);
        this.onLost(id);
      }
    }
    const cell = asset.stored === 'whole' ? WHOLE : Math.floor(Math.max(0, time) / PART_SECONDS);
    const saved = asset.files.find((each) => each.cell === cell && isComplete(each));
    if (!saved) throw new Missing();
    const from = cell === WHOLE ? undefined : saved.from;
    const key = `${id}:${saved.id}`;
    return {
      key,
      media: await this.media(key, () => Media.open(this.url(saved.id), from)),
      until: cell === WHOLE ? Infinity : (cell + 1) * PART_SECONDS,
    };
  }

  /** All of a small file, from this computer or else the server. */
  async small(id: string): Promise<Blob> {
    const file = this.files.get(id);
    if (file) return file;
    const saved = this.assets.get(id)?.files.find(isComplete);
    if (!saved) throw new Missing();
    const res = await fetch(this.url(saved.id));
    if (!res.ok) throw new Missing();
    return res.blob();
  }

  picture(id: string): Promise<Still> {
    const had = this.pictures.get(id);
    if (had) return had;
    const picture = this.small(id).then((file) => Still.read(file));
    this.pictures.set(id, picture);
    picture.catch(() => this.pictures.delete(id));
    return picture;
  }

  dispose(): void {
    for (const id of new Set([...this.files.keys(), ...this.pictures.keys()])) this.forget(id);
    for (const media of this.open.values())
      void media.then(
        (m) => m.close(),
        () => undefined,
      );
    this.open.clear();
  }
}

/** About 90 MB of sound at most. */
const KEEP_SECONDS = 240;

/** In how many parts a second's loudness is kept. */
const PARTS = 20;

function peaksOf(pcm: Pcm): Float32Array {
  const peaks = new Float32Array(PARTS);
  const size = pcm.l.length / PARTS;
  for (const side of [pcm.l, pcm.r]) {
    for (let i = 0; i < side.length; i++) {
      const part = Math.floor(i / size);
      const v = Math.abs(side[i] ?? 0);
      if (v > (peaks[part] ?? 0)) peaks[part] = v;
    }
  }
  return peaks;
}

/** Decoded sound, second by second, of what is playing or about to. */
export class Sound {
  private readonly seconds = new Map<string, Pcm>();
  private readonly loading = new Map<string, Promise<void>>();
  /** Couldn't be read, since when and why; tried again after a while. */
  private readonly failed = new Map<string, { at: number; why: unknown }>();
  /** The loudest level of each twentieth of every second that was ever decoded. */
  private readonly peaks = new Map<string, Float32Array>();

  constructor(private readonly sources: Sources) {}

  forget(asset: string): void {
    for (const map of [this.seconds, this.failed, this.peaks]) {
      for (const key of map.keys()) if (key.startsWith(`${asset}:`)) map.delete(key);
    }
  }

  private isFailed(key: string): boolean {
    const failed = this.failed.get(key);
    return failed !== undefined && performance.now() - failed.at < 5000;
  }

  private silent(clip: Clip): boolean {
    return this.sources.assets.get(clip.asset)?.meta.sound === false;
  }

  load(asset: string, second: number): Promise<void> {
    const key = `${asset}:${second}`;
    if (this.seconds.has(key) || this.isFailed(key)) return Promise.resolve();
    const had = this.loading.get(key);
    if (had) return had;
    const load = this.sources
      .at(asset, second)
      .then(({ media }) => media.sound(second, 1))
      .then(
        (pcm) => {
          this.failed.delete(key);
          this.seconds.set(key, pcm);
          this.peaks.set(key, peaksOf(pcm));
          for (const old of this.seconds.keys()) {
            if (this.seconds.size <= KEEP_SECONDS) break;
            this.seconds.delete(old);
          }
        },
        (why: unknown) => void this.failed.set(key, { at: performance.now(), why }),
      )
      .finally(() => this.loading.delete(key));
    this.loading.set(key, load);
    return load;
  }

  /** Which seconds of its file a stretch of a clip needs. `from` and `frames` in samples of the file. */
  private static span(from: number, frames: number): [number, number] {
    return [Math.floor(from / RATE), Math.floor((from + frames - 1) / RATE)];
  }

  /** Asks for what a stretch needs; true once it can be played (what can't be read is silent). */
  ready(clip: Clip, from: number, frames: number): boolean {
    if (this.silent(clip)) return true;
    const [first, last] = Sound.span(from, frames);
    let ready = true;
    for (let second = first; second <= last; second++) {
      const key = `${clip.asset}:${second}`;
      if (this.seconds.has(key) || this.isFailed(key)) continue;
      void this.load(clip.asset, second);
      ready = false;
    }
    return ready;
  }

  /** Waits until a stretch is there. Throws when it can't be read: an export may not go silent. */
  async need(clip: Clip, from: number, frames: number): Promise<void> {
    if (this.silent(clip)) return;
    const [first, last] = Sound.span(from, frames);
    for (let second = first; second <= last; second++) {
      const key = `${clip.asset}:${second}`;
      await this.load(clip.asset, second);
      if (!this.seconds.has(key)) throw this.failed.get(key)?.why ?? new Missing();
    }
  }

  readonly read: ReadPcm = (clip, from, frames) => {
    if (this.silent(clip)) return null;
    const out = { l: new Float32Array(frames), r: new Float32Array(frames) };
    const [first, last] = Sound.span(from, frames);
    let any = false;
    for (let second = first; second <= last; second++) {
      const key = `${clip.asset}:${second}`;
      const pcm = this.seconds.get(key);
      if (!pcm) continue;
      any = true;
      this.seconds.delete(key);
      this.seconds.set(key, pcm);
      const base = second * RATE;
      const a = Math.max(from, base);
      const b = Math.min(from + frames, base + RATE);
      out.l.set(pcm.l.subarray(a - base, b - base), a - from);
      out.r.set(pcm.r.subarray(a - base, b - base), a - from);
    }
    return any ? out : null;
  };

  /**
   * Goes through a clip's sound and reports the loudest level so far, and in
   * which second of the file. What it decodes isn't kept, so it doesn't push out
   * what is about to be played. `most`: stop after this many seconds.
   */
  async loudest(
    clip: Clip,
    signal: AbortSignal,
    report: (peak: number, second: number) => void,
    most = Infinity,
  ): Promise<void> {
    if (this.silent(clip)) return;
    let peak = 0;
    const end = clip.in + clip.len;
    const first = Math.floor(clip.in / TICKS);
    const last = Math.min(Math.floor((end - 1) / TICKS), first + most - 1);
    for (let second = first; second <= last; second++) {
      const key = `${clip.asset}:${second}`;
      let peaks = this.peaks.get(key);
      if (!peaks) {
        try {
          const { media } = await this.sources.at(clip.asset, second);
          peaks = peaksOf(await media.sound(second, 1));
        } catch {
          return;
        }
        this.peaks.set(key, peaks);
      }
      if (signal.aborted) return;
      for (let i = 0; i < PARTS; i++) {
        // Only what the clip plays, not what is next to it in the file.
        const from = second * TICKS + (i * TICKS) / PARTS;
        if (from + TICKS / PARTS <= clip.in || from >= end) continue;
        const here = peaks[i] ?? 0;
        if (here > peak) report((peak = here), second);
      }
    }
  }
}
