import {
  AudioSample,
  AudioSampleSource,
  BufferTarget,
  EncodedVideoPacketSource,
  Mp4OutputFormat,
  Output,
  StreamTarget,
  VideoSample,
  VideoSampleSource,
  WebMOutputFormat,
  type StreamTargetChunk,
} from 'mediabunny';
import { ClearEncoder } from './clear';
import { asPicture, asStill, drawFrame, fileTime, seenAt, type Picture } from './draw';
import { MediaError, type Frame } from './media';
import { mix, TOO_LOUD } from './mix';
import {
  clock,
  docEnd,
  endOf,
  gainOf,
  RATE,
  SAMPLES_PER_TICK,
  type Asset,
  type Clip,
  type Doc,
} from './model';
import {
  canMake,
  EXPORTS,
  framesOf,
  kindOf,
  madeWith,
  pixels,
  qualityOf,
  SOUND_BITS,
  stepOf,
} from './quality';
import { Missing, Sound, Sources } from './sources';
import { ToYuv } from './yuv';

/**
 * Makes the finished video: every frame through drawFrame and every sample
 * through mix, the same two the preview uses. Runs in a worker
 * (export.worker.ts), so the page stays usable. What can't be read stops it:
 * a video with a hole nobody noticed is worse than none.
 */

export interface ExportJob {
  doc: Doc;
  assets: Asset[];
  /** Files on this computer, by asset. */
  files: [string, File][];
  /** What the address of a saved file starts with; its id follows. */
  url: string;
  /** The name to write it under, in the browser's own storage. */
  store: string;
}

export interface Exported {
  file: Blob;
  /** The first place (in ticks) that is so loud that it distorts. */
  loud: number | null;
}

/** Why it stopped, in words for the person who pressed the button. */
export class ExportProblem extends Error {}

/** Sound is mixed and written this many ticks at a time: a whole number of frames at any speed. */
const BLOCK = 6;

/** One file's pictures in order, for clips that only ever move forward through it. */
class Strip {
  private frames: AsyncGenerator<Frame, void, unknown> | null = null;
  private until = 0;
  private key = '';
  private now: Frame | null = null;
  private next: Frame | null = null;

  constructor(
    private readonly sources: Sources,
    private readonly asset: string,
  ) {}

  /** The picture showing at a file time, the same one the paused preview shows. */
  async at(time: number): Promise<Frame | null> {
    this.sources.touch(this.key);
    for (;;) {
      // Recordings saved in pieces: the next piece is only opened once it is needed.
      if (!this.frames || (!this.next && time >= this.until)) {
        await this.frames?.return();
        const { media, until, key } = await this.sources.at(this.asset, time);
        this.until = until;
        this.key = key;
        this.frames = media.frames(time, until);
        this.next = await this.pull();
      }
      while (this.next && this.next.time <= time) {
        this.now?.sample.close();
        this.now = this.next;
        this.next = await this.pull();
      }
      if (this.next || time < this.until) return this.now;
    }
  }

  private async pull(): Promise<Frame | null> {
    const { value } = (await this.frames?.next()) ?? {};
    return value ?? null;
  }

  async close(): Promise<void> {
    this.now?.sample.close();
    this.next?.sample.close();
    this.now = this.next = null;
    await this.frames?.return();
  }
}

interface Store {
  target: StreamTarget | BufferTarget;
  /** The file once it is written. */
  file(): Promise<Blob>;
  close(): void;
}

/** Only in workers, so the page's types don't know it. */
interface Access {
  write(data: Uint8Array<ArrayBuffer>, options: { at: number }): number;
  truncate(size: number): void;
  flush(): void;
  close(): void;
}

/** Writes to the browser's own storage on disk, so a long video never has to fit in memory. */
async function openStore(name: string): Promise<Store> {
  let handle: FileSystemFileHandle & { createSyncAccessHandle(): Promise<Access> };
  let access: Access;
  try {
    const folder = await (
      await navigator.storage.getDirectory()
    ).getDirectoryHandle(EXPORTS, { create: true });
    handle = (await folder.getFileHandle(name, { create: true })) as typeof handle;
    access = await handle.createSyncAccessHandle();
    // A second try writes to the same file.
    access.truncate(0);
  } catch {
    // Private windows may not have it.
    const target = new BufferTarget();
    return {
      target,
      file: () =>
        Promise.resolve(
          new Blob([target.buffer!], { type: name.endsWith('webm') ? 'video/webm' : 'video/mp4' }),
        ),
      close: () => undefined,
    };
  }
  let open = true;
  const close = () => {
    if (open) access.close();
    open = false;
  };
  const writable = new WritableStream<StreamTargetChunk>({
    write({ data, position }) {
      for (let at = 0; at < data.length;) {
        const wrote = access.write(data.subarray(at), { at: position + at });
        if (!wrote) throw new DOMException('Nothing written', 'QuotaExceededError');
        at += wrote;
      }
    },
  });
  return {
    target: new StreamTarget(writable, { chunked: true }),
    file: async () => {
      access.flush();
      close();
      return handle.getFile();
    },
    close,
  };
}

const isFull = (err: unknown): boolean =>
  err instanceof DOMException && err.name === 'QuotaExceededError';

const FULL = new ExportProblem(
  'There isn’t enough free space on this computer for the video. Make some room and try again.',
);

async function make(
  job: ExportJob,
  graphicsCard: boolean,
  progress: (done: number) => void,
): Promise<Exported> {
  const { doc, assets } = job;
  const quality = qualityOf(doc);
  const sources = new Sources((file) => job.url + file);
  sources.assets = new Map(assets.map((asset) => [asset.id, asset]));
  for (const [id, file] of job.files) sources.setLocal(id, file);
  const sound = new Sound(sources);

  /** Anything that goes wrong with a file is told with its name and place. */
  const read = async <T>(clip: Clip, tick: number, work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (err) {
      const name = sources.assets.get(clip.asset)?.name;
      if (!name) throw new ExportProblem(`A file at ${clock(tick)} was deleted.`);
      throw new ExportProblem(
        err instanceof Missing
          ? `Part of “${name}” isn’t on this computer or on the server (at ${clock(tick)}).`
          : err instanceof MediaError
            ? err.message
            : `“${name}” couldn’t be read at ${clock(tick)}. Check your connection, or that the file is still there.`,
      );
    }
  };

  const { w, h, scale } = pixels(doc.shape, quality.side);
  const canvas = new OffscreenCanvas(w, h);
  // MP4s can't be see-through, so then it is a WebM.
  const clear = kindOf(doc) === 'webm';
  const ctx = canvas.getContext('2d', { alpha: clear });
  if (!ctx) throw new Error('No canvas');
  ctx.scale(scale, scale);

  const { bits, codec } = madeWith(quality, clear);
  const store = await openStore(job.store);
  const output = new Output({
    // The index goes first, so the video starts playing before it is loaded whole.
    format: clear ? new WebMOutputFormat() : new Mp4OutputFormat({ fastStart: 'reserve' }),
    target: store.target,
  });
  const hardwareAcceleration = graphicsCard ? 'prefer-hardware' : 'no-preference';
  const video = clear
    ? new EncodedVideoPacketSource('vp9')
    : new VideoSampleSource({
        codec: 'avc',
        fullCodecString: codec,
        bitrate: bits,
        keyFrameInterval: 1,
        hardwareAcceleration,
      });
  const audio = new AudioSampleSource({ codec: clear ? 'opus' : 'aac', bitrate: SOUND_BITS });
  const total = framesOf(doc);
  const step = stepOf(quality);
  const end = docEnd(doc);
  output.addVideoTrack(video, {
    frameRate: quality.fps,
    maximumPacketCount: total + 8,
  });
  output.addAudioTrack(audio, {
    maximumPacketCount: Math.ceil((end * SAMPLES_PER_TICK) / 1024) + 16,
  });

  const yuv = ToYuv.make(w, h, clear);
  if (clear && !yuv) {
    store.close();
    throw new ExportProblem(
      'This browser can’t make a transparent video. Choose another background under Layout.',
    );
  }
  let through: ClearEncoder | null = null;
  const strips = new Map<string, Strip>();
  let loud: number | null = null;
  try {
    await output.start();
    if (video instanceof EncodedVideoPacketSource) {
      const config: VideoEncoderConfig = {
        codec,
        width: w,
        height: h,
        bitrate: bits,
        framerate: quality.fps,
        hardwareAcceleration,
      };
      through = new ClearEncoder(video, config, quality.fps);
    }
    for (let n = 0; n < total; n++) {
      const tick = n * step;

      if (tick % BLOCK === 0) {
        const from = tick * SAMPLES_PER_TICK;
        const frames = Math.min(BLOCK, end - tick) * SAMPLES_PER_TICK;
        for (const clip of doc.clips) {
          const a = Math.max(tick, clip.start);
          const b = Math.min(tick + BLOCK, endOf(clip));
          if (a >= b || gainOf(doc, clip) === 0) continue;
          const inFile = (clip.in + a - clip.start) * SAMPLES_PER_TICK;
          await read(clip, a, () => sound.need(clip, inFile, (b - a) * SAMPLES_PER_TICK));
        }
        const data = new Float32Array(frames * 2);
        const out = { l: data.subarray(0, frames), r: data.subarray(frames) };
        if (mix(doc, from, frames, sound.read, out) > TOO_LOUD) loud ??= tick;
        const sample = new AudioSample({
          data,
          format: 'f32-planar',
          numberOfChannels: 2,
          sampleRate: RATE,
          timestamp: from / RATE,
        });
        await audio.add(sample).finally(() => sample.close());
      }

      const pictures = new Map<string, Picture>();
      const used = new Set<string>();
      for (const clip of seenAt(doc, tick)) {
        if (clip.figure) continue;
        const kind = sources.assets.get(clip.asset)?.kind;
        if (kind === 'audio') continue;
        await read(clip, tick, async () => {
          if (!kind) throw new Missing();
          if (kind === 'image') {
            const still = await sources.picture(clip.asset);
            pictures.set(clip.id, asStill(still, fileTime(clip, tick), doc.keys?.[clip.asset]));
            return;
          }
          // The same for pieces that play on after a cut, so they are read in one go.
          const key = `${clip.asset}:${clip.start - clip.in}`;
          used.add(key);
          let strip = strips.get(key);
          if (!strip) strips.set(key, (strip = new Strip(sources, clip.asset)));
          const frame = await strip.at(fileTime(clip, tick));
          if (frame) pictures.set(clip.id, asPicture(frame.sample));
        });
      }
      for (const [key, strip] of strips) {
        if (used.has(key)) continue;
        strips.delete(key);
        await strip.close();
      }
      drawFrame(ctx, doc, tick, (clip) => pictures.get(clip.id) ?? null);
      const time = [n / quality.fps, 1 / quality.fps] as const;
      if (video instanceof EncodedVideoPacketSource) {
        await through!.add(yuv!.halves(canvas, ...time), n);
      } else {
        const frame =
          yuv?.sample(canvas, ...time) ??
          new VideoSample(canvas, { timestamp: time[0], duration: time[1] });
        await video.add(frame).finally(() => frame.close());
      }
      progress((n + 1) / total);
    }
    await through?.finish();
    await output.finalize();
    return { file: await store.file(), loud };
  } catch (err) {
    await output.cancel().catch(() => undefined);
    throw err;
  } finally {
    store.close();
    yuv?.close();
    through?.close();
    for (const strip of strips.values()) await strip.close().catch(() => undefined);
    sources.dispose();
  }
}

export async function exportVideo(
  job: ExportJob,
  progress: (done: number) => void,
): Promise<Exported> {
  const how = await canMake(job.doc.shape, qualityOf(job.doc), kindOf(job.doc) === 'webm');
  if (!how) {
    throw new ExportProblem(
      'This browser can’t make a video of this quality. Choose a lower one under Quality, or use Chrome, Edge or Opera on a computer.',
    );
  }
  try {
    try {
      return await make(job, how === 'hardware', progress);
    } catch (err) {
      if (how !== 'hardware' || err instanceof ExportProblem || isFull(err)) throw err;
      // The graphics card gave up, e.g. because something else is using it: slower, but it works.
      progress(0);
      return await make(job, false, progress);
    }
  } catch (err) {
    throw isFull(err) ? FULL : err;
  }
}
