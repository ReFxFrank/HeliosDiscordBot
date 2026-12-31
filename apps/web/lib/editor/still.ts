import { SNIFF_BYTES, sniffMedia } from './sniff';

/**
 * A sticker's picture, or the pictures of one that moves (GIF, WebP, PNG). They
 * are all read at once, so which one shows only depends on the time: the
 * preview and the export can't differ.
 */

/** The most memory one moving sticker may take; bigger ones are kept a bit smaller. */
const MOST_BYTES = 160 * 1024 ** 2;
/** Browsers show a picture without a (real) length of its own for this long. */
const USUAL_MS = 100;

/** How many milliseconds a picture of a moving sticker shows. */
export const showsFor = (microseconds: number | null | undefined): number => {
  const ms = (microseconds ?? 0) / 1000;
  return ms > 10 ? ms : USUAL_MS;
};

/** Which picture shows at a time, when each one is gone at its place in `ends`. It goes round. */
export function frameAt(ends: readonly number[], ms: number): number {
  const total = ends.at(-1) ?? 0;
  if (!(total > 0)) return 0;
  const at = ((ms % total) + total) % total;
  let low = 0;
  let high = ends.length - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (ends[middle]! > at) high = middle;
    else low = middle + 1;
  }
  return low;
}

export class Still {
  private constructor(
    private readonly pictures: readonly ImageBitmap[],
    /** When each picture makes room for the next, in milliseconds. */
    private readonly ends: readonly number[],
    /** The size of the file itself, also when its pictures are kept smaller. */
    readonly width: number,
    readonly height: number,
  ) {}

  static async read(file: Blob): Promise<Still> {
    return (await Still.moving(file).catch(() => null)) ?? Still.one(file);
  }

  private static async one(file: Blob): Promise<Still> {
    const picture = await createImageBitmap(file);
    return new Still([picture], [0], picture.width, picture.height);
  }

  /** Null when it doesn't move, or this browser can't tell. */
  private static async moving(file: Blob): Promise<Still | null> {
    if (typeof ImageDecoder === 'undefined') return null;
    const start = new Uint8Array(await file.slice(0, SNIFF_BYTES).arrayBuffer());
    const type = sniffMedia(start)?.type;
    if (!type || type === 'image/jpeg' || !(await ImageDecoder.isTypeSupported(type))) return null;
    const decoder = new ImageDecoder({ data: await file.arrayBuffer(), type });
    const pictures: ImageBitmap[] = [];
    try {
      await decoder.tracks.ready;
      await decoder.completed;
      const count = decoder.tracks.selectedTrack?.frameCount ?? 1;
      if (count < 2) return null;
      const ends: number[] = [];
      let end = 0;
      const size = { w: 0, h: 0 };
      for (let frameIndex = 0; frameIndex < count; frameIndex++) {
        const { image } = await decoder.decode({ frameIndex });
        try {
          const { displayWidth: w, displayHeight: h } = image;
          if (!frameIndex) Object.assign(size, { w, h });
          const scale = Math.min(1, Math.sqrt(MOST_BYTES / (w * h * 4 * count)));
          pictures.push(
            await createImageBitmap(
              image,
              scale < 1
                ? {
                    resizeWidth: Math.max(1, Math.round(w * scale)),
                    resizeHeight: Math.max(1, Math.round(h * scale)),
                    resizeQuality: 'high',
                  }
                : {},
            ),
          );
          ends.push((end += showsFor(image.duration)));
        } finally {
          image.close();
        }
      }
      return new Still(pictures, ends, size.w, size.h);
    } catch (err) {
      for (const picture of pictures) picture.close();
      throw err;
    } finally {
      decoder.close();
    }
  }

  /** The picture that shows at a file time, in seconds. */
  at(time: number): ImageBitmap {
    return this.pictures[frameAt(this.ends, time * 1000)]!;
  }

  get moves(): boolean {
    return this.pictures.length > 1;
  }

  close(): void {
    for (const picture of this.pictures) picture.close();
  }
}
