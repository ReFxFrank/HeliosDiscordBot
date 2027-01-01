import {
  ALL_FORMATS,
  AudioSampleSink,
  BlobSource,
  BufferTarget,
  EncodedAudioPacketSource,
  EncodedPacketSink,
  EncodedVideoPacketSource,
  Input,
  MkvOutputFormat,
  Mp4OutputFormat,
  Output,
  UrlSource,
  VideoSampleSink,
  type EncodedPacket,
  type InputAudioTrack,
  type InputVideoTrack,
  type VideoSample,
} from 'mediabunny';
import { resample, type Pcm } from './mix';
import { PART_SECONDS, RATE, WHOLE_MAX_BYTES, type Kind, type Meta } from './model';
import { SNIFF_BYTES, sniffMedia } from './sniff';
import { moves } from './still';

/**
 * Reading videos and sounds in the browser. Only the parts that are asked for
 * are read, so a recording of many gigabytes never sits in memory.
 *
 * "File time" is in seconds and starts at 0 where the file starts playing,
 * also for recordings whose own clock starts elsewhere.
 */

// The library's helper for see-through videos, as a file of our own: the
// site's security rules don't allow the kind it would make up by itself.
Object.assign(globalThis, {
  [Symbol.for('mediabunny:workerUrl')]: new URL(
    '../../node_modules/mediabunny/dist/bundles/mediabunny.worker.js',
    import.meta.url,
  ),
});

/** What a file can't do, in words for the person who picked it. */
export class MediaError extends Error {}

export interface Frame {
  /** File time. */
  time: number;
  sample: VideoSample;
}

/** Room around a decoded stretch of sound: the decoder needs a run-up, the resampler neighbours. */
const RUN_UP = 0.12;

export class Media {
  /** Sound packets all have the same length; this is where one of them starts. */
  private grid: { at: number; size: number } | null = null;

  private constructor(
    private readonly input: Input,
    readonly video: InputVideoTrack | null,
    readonly audio: InputAudioTrack | null,
    /** Add this to a timestamp of the file to get file time. */
    readonly shift: number,
    /** When its first picture comes a little after the file begins: that one shows until then. */
    private readonly lead: number,
  ) {}

  /** `from`: where in the recording a saved piece begins; leave it out for a whole file. */
  static async open(source: Blob | string, from?: number): Promise<Media> {
    const input = new Input({
      formats: ALL_FORMATS,
      source:
        typeof source === 'string'
          ? new UrlSource(source, {
              getRetryDelay: (tries) => (tries < 4 ? 0.5 * 2 ** tries : null),
              handleUnhandledError: () => undefined,
            })
          : new BlobSource(source, { handleUnhandledError: () => undefined }),
    });
    try {
      const video = await input.getPrimaryVideoTrack();
      const audio = (await input.getAudioTracks())[0] ?? null;
      let shift = from ?? 0;
      if (from === undefined) {
        const first = (await (video ?? audio)?.getFirstTimestamp()) ?? 0;
        // A few milliseconds are normal and part of how picture and sound line up.
        if (Math.abs(first) > 0.5) shift = -first;
      }
      const lead = ((await video?.getFirstTimestamp()) ?? 0) + shift;
      return new Media(input, video, audio, shift, lead > 0 && lead <= 0.5 ? lead : 0);
    } catch (err) {
      input.dispose();
      throw err;
    }
  }

  close(): void {
    this.input.dispose();
  }

  async duration(): Promise<number> {
    const tracks = [this.video, this.audio].filter((track) => track !== null);
    return Math.max(0, (await this.input.computeDuration(tracks)) + this.shift);
  }

  /** Frames per second, from the first few seconds; 0 without a picture. */
  async speed(): Promise<number> {
    return this.video ? (await this.video.computePacketStats(120)).averagePacketRate : 0;
  }

  /** The picture that is showing at a file time. */
  async frameAt(time: number): Promise<VideoSample | null> {
    if (!this.video) return null;
    return new VideoSampleSink(this.video).getSample(Math.max(time, this.lead) - this.shift);
  }

  /** The pictures from a file time on, in order. Close each when done with it. */
  async *frames(time: number, until: number): AsyncGenerator<Frame, void, unknown> {
    if (!this.video) return;
    const end = until === Infinity ? undefined : until - this.shift;
    const sink = new VideoSampleSink(this.video);
    let early = time < this.lead;
    for await (const sample of sink.samples(Math.max(time, this.lead) - this.shift, end)) {
      const at = sample.timestamp + this.shift;
      yield { time: early ? Math.min(time, at) : at, sample };
      early = false;
    }
  }

  /** A stretch of the sound at 48 kHz in two channels. Silent where the file has none. */
  async sound(time: number, seconds: number): Promise<Pcm> {
    const frames = Math.round(seconds * RATE);
    const silent = () => ({ l: new Float32Array(frames), r: new Float32Array(frames) });
    if (!this.audio) return silent();
    const rate = this.audio.sampleRate;
    const at0 = Math.floor((time - RUN_UP) * rate);
    const size = Math.ceil((seconds + 2 * RUN_UP) * rate);
    const l = new Float32Array(size);
    const r = new Float32Array(size);
    let any = false;
    const sink = new AudioSampleSink(this.audio);
    const begin = time - this.shift;
    for await (const sample of sink.samples(begin - RUN_UP, begin + seconds + RUN_UP)) {
      any = true;
      const n = sample.numberOfFrames;
      const at = this.place((sample.timestamp + this.shift) * rate, n, rate) - at0;
      const from = Math.max(0, -at);
      const count = Math.min(n - from, size - at - from);
      if (count > 0) {
        const plane = new Float32Array(count);
        const copy = (planeIndex: number) => {
          sample.copyTo(plane, {
            planeIndex,
            format: 'f32-planar',
            frameOffset: from,
            frameCount: count,
          });
          return plane;
        };
        l.set(copy(0), at + from);
        r.set(sample.numberOfChannels > 1 ? copy(1) : plane, at + from);
        // Surround sound: the middle one holds the voices, so it goes to both sides.
        if (sample.numberOfChannels >= 6) {
          copy(2).forEach((v, i) => {
            const o = at + from + i;
            l[o] = (l[o] ?? 0) + v * 0.707;
            r[o] = (r[o] ?? 0) + v * 0.707;
          });
        }
      }
      sample.close();
    }
    if (!any) return silent();
    const start = Math.round(time * RATE);
    return {
      l: resample(l, rate, at0, RATE, start, frames),
      r: resample(r, rate, at0, RATE, start, frames),
    };
  }

  /**
   * Some files (MKV) only keep times in whole milliseconds. Put as they say,
   * the packets would leave tiny gaps that click, so they are lined up on the
   * steps they were made in.
   */
  private place(at: number, size: number, rate: number): number {
    if (this.grid?.size !== size) {
      if (this.grid) return Math.round(at);
      this.grid = { at: Math.round(at), size };
    }
    const lined = this.grid.at + Math.round((at - this.grid.at) / size) * size;
    return Math.abs(lined - at) <= rate * 0.0015 ? lined : Math.round(at);
  }
}

/** Finds out what a picked file is and whether this browser can play it. */
export async function probe(file: File): Promise<{ kind: Kind; meta: Meta }> {
  const found = await look(file);
  // The server only takes what it knows; better to hear that now than after editing.
  // Bigger recordings are saved in pieces of our own making.
  if (file.size <= WHOLE_MAX_BYTES) {
    const start = new Uint8Array(await file.slice(0, SNIFF_BYTES).arrayBuffer());
    if (!sniffMedia(start)?.kinds.includes(found.kind)) {
      throw new MediaError(
        `The editor doesn’t take files like “${file.name}”. MP4, MKV, MOV, WebM, MP3, WAV, PNG, JPG and GIF work.`,
      );
    }
  }
  return found;
}

async function look(file: File): Promise<{ kind: Kind; meta: Meta }> {
  const none = new MediaError(
    `“${file.name}” isn’t a video, sound or picture the editor can open.`,
  );
  if (file.type === 'image/svg+xml') throw none;
  if (file.type.startsWith('image/')) {
    const picture = await createImageBitmap(file).catch(() => null);
    if (!picture) throw none;
    const { width, height } = picture;
    picture.close();
    return {
      kind: 'image',
      meta: { duration: 0, width, height, sound: false, moves: await moves(file) },
    };
  }
  const media = await Media.open(file).catch(() => null);
  if (!media) throw none;
  try {
    const { video, audio } = media;
    if (!video && !audio) throw none;
    if (video && !(await video.canDecode())) {
      const codec = (await video.getCodec()) ?? 'unknown';
      throw new MediaError(
        `This browser can’t play “${file.name}” (its video is ${codec.toUpperCase()}). Record or save it as H.264 and try again.`,
      );
    }
    if (audio && !(await audio.canDecode())) {
      throw new MediaError(`This browser can’t play the sound of “${file.name}”.`);
    }
    const duration = await media.duration();
    if (!(duration > 0)) throw new MediaError(`“${file.name}” looks empty.`);
    return {
      kind: video ? 'video' : 'audio',
      meta: {
        duration,
        width: video ? Math.round(video.displayWidth) : 0,
        height: video ? Math.round(video.displayHeight) : 0,
        sound: audio !== null,
      },
    };
  } finally {
    media.close();
  }
}

/** Which pieces of a recording a stretch needs, with a few seconds to spare on both sides. */
export function cellsFor(from: number, to: number, duration: number, spare = 3): number[] {
  const first = Math.floor(Math.max(0, from - spare) / PART_SECONDS);
  const last = Math.floor(Math.max(0, Math.min(duration, to + spare) - 1e-6) / PART_SECONDS);
  return Array.from({ length: Math.max(0, last - first + 1) }, (_, i) => first + i);
}

/**
 * Copies one piece out of a big recording, exactly as it is (nothing is
 * compressed again). A little more than the piece itself, because a video can
 * only be entered at its key frames.
 */
export async function cutPiece(file: File, cell: number): Promise<{ data: Blob; from: number }> {
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(file) });
  const whole = await Media.open(file);
  try {
    const { shift } = whole;
    const begin = cell * PART_SECONDS - shift;
    const end = begin + PART_SECONDS;
    const video = await input.getPrimaryVideoTrack();
    const sounds = await input.getAudioTracks();
    if (!video) throw new MediaError('That recording has no picture.');

    interface Lane {
      next: EncodedPacket | null;
      sink: EncodedPacketSink;
      add: (packet: EncodedPacket) => Promise<void>;
    }
    const codecs = [video.codec, ...sounds.map((track) => track.codec)];
    const mp4 = new Mp4OutputFormat({ fastStart: 'in-memory' });
    const fits = codecs.every((codec) => codec && mp4.getSupportedCodecs().includes(codec));
    const target = new BufferTarget();
    const output = new Output({ format: fits ? mp4 : new MkvOutputFormat(), target });

    const lanes: Lane[] = [];
    let base = Infinity;
    const videoSink = new EncodedPacketSink(video);
    const key =
      (await videoSink.getKeyPacket(begin - 0.3, { verifyKeyPackets: true })) ??
      (await videoSink.getFirstKeyPacket({ verifyKeyPackets: true }));
    if (!key || !video.codec) throw new MediaError('That recording can’t be read.');
    base = key.timestamp;
    {
      const source = new EncodedVideoPacketSource(video.codec);
      output.addVideoTrack(source, { rotation: video.rotation });
      const decoderConfig = (await video.getDecoderConfig()) ?? undefined;
      lanes.push({
        next: key,
        sink: videoSink,
        add: (packet) =>
          // Pictures that lean on ones before the key frame can't be shown.
          packet.timestamp < key.timestamp
            ? Promise.resolve()
            : source.add(packet.clone({ timestamp: packet.timestamp - base }), { decoderConfig }),
      });
    }
    for (const track of sounds) {
      if (!track.codec) continue;
      const sink = new EncodedPacketSink(track);
      const first = (await sink.getPacket(begin - 0.3)) ?? (await sink.getFirstPacket());
      if (!first || first.timestamp >= end) continue;
      base = Math.min(base, first.timestamp);
      const source = new EncodedAudioPacketSource(track.codec);
      output.addAudioTrack(source);
      const decoderConfig = (await track.getDecoderConfig()) ?? undefined;
      lanes.push({
        next: first,
        sink,
        add: (packet) =>
          source.add(packet.clone({ timestamp: packet.timestamp - base }), { decoderConfig }),
      });
    }

    await output.start();
    for (;;) {
      const open = lanes.filter((lane) => lane.next);
      const lane = open.sort((a, b) => a.next!.timestamp - b.next!.timestamp)[0];
      if (!lane?.next) break;
      // A second more, so nothing that leans on a later picture is missing.
      if (lane.next.timestamp >= end + 1) {
        lane.next = null;
        continue;
      }
      await lane.add(lane.next);
      lane.next = await lane.sink.getNextPacket(lane.next);
    }
    await output.finalize();
    if (!target.buffer) throw new MediaError('That piece couldn’t be made.');
    return { data: new Blob([target.buffer]), from: base + shift };
  } finally {
    whole.close();
    input.dispose();
  }
}
