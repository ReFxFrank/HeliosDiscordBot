import { cutOut } from './cutout';
import { measureOf, takeFrom } from './key';
import type { Key } from './model';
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

/** Reads the pictures of a file one by one. Null when it can't move, or this browser can't tell. */
async function decoderOf(file: Blob): Promise<ImageDecoder | null> {
  if (typeof ImageDecoder === 'undefined') return null;
  const start = new Uint8Array(await file.slice(0, SNIFF_BYTES).arrayBuffer());
  const type = sniffMedia(start)?.type;
  if (!type || type === 'image/jpeg' || !(await ImageDecoder.isTypeSupported(type))) return null;
  return new ImageDecoder({ data: await file.arrayBuffer(), type });
}

async function countOf(decoder: ImageDecoder): Promise<number> {
  await decoder.tracks.ready;
  await decoder.completed;
  return decoder.tracks.selectedTrack?.frameCount ?? 1;
}

/** Whether a picture has more than one picture in it, so it moves in the video. Undefined when this browser can't tell. */
export async function moves(file: Blob): Promise<boolean | undefined> {
  if (typeof ImageDecoder === 'undefined') return undefined;
  const decoder = await decoderOf(file).catch(() => null);
  if (!decoder) return false;
  try {
    return (await countOf(decoder)) > 1;
  } catch {
    return false;
  } finally {
    decoder.close();
  }
}

/**
 * Shows a moving picture until `until` is over, from its start and round and
 * round like in the video, and then its first picture again. Only one picture
 * is in memory at a time.
 */
export async function show(
  file: Blob,
  draw: (image: VideoFrame) => void,
  until: AbortSignal,
): Promise<void> {
  const decoder = await decoderOf(file);
  if (!decoder) return;
  const one = async (frameIndex: number) => {
    const { image } = await decoder.decode({ frameIndex });
    try {
      draw(image);
      return showsFor(image.duration);
    } finally {
      image.close();
    }
  };
  try {
    const count = await countOf(decoder);
    let due = performance.now();
    for (let i = 0; !until.aborted; i = (i + 1) % count) {
      // After a hiccup it goes on from there, instead of racing to catch up.
      due = Math.max(due, performance.now() - USUAL_MS) + (await one(i));
      if (until.aborted) break;
      await new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(timer);
          until.removeEventListener('abort', done);
          resolve();
        };
        const timer = setTimeout(done, due - performance.now());
        until.addEventListener('abort', done);
      });
    }
    await one(0);
  } finally {
    decoder.close();
  }
}

/** Without its background a picture is never kept wider or higher than this: working it out has to stay quick. */
const MOST_CUT = 2048;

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
    const decoder = await decoderOf(file);
    if (!decoder) return null;
    const pictures: ImageBitmap[] = [];
    try {
      const count = await countOf(decoder);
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

  /** The picture that shows at a file time, in seconds. With a `key`: without its background. */
  at(time: number, key?: Key | null): ImageBitmap | OffscreenCanvas {
    const i = frameAt(this.ends, time * 1000);
    return key ? this.without(i, key) : this.pictures[i]!;
  }

  /** Without their background, as long as how that is done stays the same. */
  private cut: { mark: string; pictures: (OffscreenCanvas | undefined)[] } | null = null;
  private static mark = ({ colour, by, edges }: Key) => `${colour} ${by} ${edges ?? false}`;
  /** Whether that still has to be worked out for this time. */
  waits(time: number, key: Key): boolean {
    return (
      this.cut?.mark !== Still.mark(key) || !this.cut.pictures[frameAt(this.ends, time * 1000)]
    );
  }
  private without(i: number, key: Key): OffscreenCanvas {
    const mark = Still.mark(key);
    if (this.cut?.mark !== mark) this.cut = { mark, pictures: [] };
    const had = this.cut.pictures[i];
    if (had) return had;
    const picture = this.pictures[i]!;
    const scale = Math.min(1, MOST_CUT / Math.max(picture.width, picture.height));
    const canvas = new OffscreenCanvas(
      Math.max(1, Math.round(picture.width * scale)),
      Math.max(1, Math.round(picture.height * scale)),
    );
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(picture, 0, 0, canvas.width, canvas.height);
    const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
    if (key.edges) cutOut(image.data, canvas.width, canvas.height, key.by);
    else takeFrom(image.data, measureOf(key));
    ctx.putImageData(image, 0, 0);
    this.cut.pictures[i] = canvas;
    return canvas;
  }

  get moves(): boolean {
    return this.pictures.length > 1;
  }

  close(): void {
    for (const picture of this.pictures) picture.close();
  }
}
