import { EncodedPacket, type EncodedVideoPacketSource } from 'mediabunny';

/** The two pictures of one frame of a see-through video. */
export interface Halves {
  colour: VideoFrame;
  /** How solid every pixel is, as brightness. */
  solid: VideoFrame;
}

/**
 * Encodes see-through video. In a WebM that is two videos in one: the colours,
 * and with each of its frames one that says how solid they are. mediabunny can
 * do this too, but with a worker made from a blob, which the site doesn't allow.
 */
export class ClearEncoder {
  private readonly encoders: VideoEncoder[];
  private readonly colours: { chunk: EncodedVideoChunk; meta?: EncodedVideoChunkMetadata }[] = [];
  private readonly solids: EncodedVideoChunk[] = [];
  private written: Promise<void> = Promise.resolve();
  private problem: unknown = null;

  constructor(
    private readonly to: EncodedVideoPacketSource,
    config: VideoEncoderConfig,
    /** This many frames from one that stands on its own to the next. */
    private readonly keys: number,
  ) {
    const error = (err: unknown) => (this.problem ??= err);
    this.encoders = [
      new VideoEncoder({
        output: (chunk, meta) => {
          this.colours.push({ chunk, meta });
          this.write();
        },
        error,
      }),
      new VideoEncoder({
        output: (chunk) => {
          this.solids.push(chunk);
          this.write();
        },
        error,
      }),
    ];
    for (const encoder of this.encoders) encoder.configure(config);
  }

  /** Writes what has both halves. They come out in the order they went in. */
  private write(): void {
    while (this.colours.length && this.solids.length) {
      const { chunk, meta } = this.colours.shift()!;
      const solid = this.solids.shift()!;
      const alpha = new Uint8Array(solid.byteLength);
      solid.copyTo(alpha);
      const packet = EncodedPacket.fromEncodedChunk(chunk, { alpha });
      this.written = this.written
        .then(() => this.to.add(packet, meta))
        .catch((err: unknown) => void (this.problem ??= err));
    }
  }

  async add({ colour, solid }: Halves, n: number): Promise<void> {
    const keyFrame = n % this.keys === 0;
    try {
      if (this.problem) throw this.problem;
      this.encoders[0]!.encode(colour, { keyFrame });
      this.encoders[1]!.encode(solid, { keyFrame });
    } finally {
      colour.close();
      solid.close();
    }
    for (const encoder of this.encoders) {
      while (encoder.encodeQueueSize >= 4 && encoder.state === 'configured') {
        await new Promise((resolve) =>
          encoder.addEventListener('dequeue', resolve, { once: true }),
        );
      }
    }
    await this.written;
  }

  async finish(): Promise<void> {
    await Promise.all(this.encoders.map((encoder) => encoder.flush()));
    await this.written;
    if (this.problem) throw this.problem;
    if (this.colours.length || this.solids.length) throw new Error('A frame lost its other half');
  }

  close(): void {
    for (const encoder of this.encoders) if (encoder.state !== 'closed') encoder.close();
  }
}
