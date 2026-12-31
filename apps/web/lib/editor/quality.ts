import { boxOf, fill, fit } from './draw';
import { isClear, layoutOf } from './layouts';
import { docEnd, SIDES, SIZE, TICKS, USUAL, type Asset, type Doc, type Quality } from './model';

/** What the finished video is made like: its size in pixels, its data rate, its length. */

/** The folder in the browser's own storage where finished videos wait to be downloaded. */
export const EXPORTS = 'video-editor-exports';

export const qualityOf = (doc: Doc): Quality => doc.quality ?? USUAL;

export const sideName = (side: number): string => (side === 2160 ? '4K' : `${side}p`);

export function pixels(shape: Doc['shape'], side: number): { w: number; h: number; scale: number } {
  const { w, h } = SIZE[shape];
  const scale = side / Math.min(w, h);
  return { w: Math.round(w * scale), h: Math.round(h * scale), scale };
}

/**
 * The project's most detailed video: its own resolution, and the lowest one of
 * ours that shows all its detail. A wide recording in a tall video is drawn
 * small, so there that is more than its own.
 */
export function originalOf(
  doc: Doc,
  assets: ReadonlyMap<string, Asset>,
): { side: number; enough: number } {
  const best = { side: 0, enough: 0 };
  for (const clip of doc.clips) {
    const meta = clip.line === 'video' ? assets.get(clip.asset)?.meta : null;
    if (!meta?.width || !meta.height) continue;
    const layout = layoutOf(doc, clip);
    const drawn = layout?.areas.length
      ? Math.max(
          ...layout.areas.map((area) => {
            const box = boxOf(area, doc.shape);
            return box.w / fill(meta, layout.cuts[area.of], box).w;
          }),
        )
      : fit(meta, SIZE[doc.shape], 1, true).w / meta.width;
    const enough =
      SIDES.find((side) => drawn * pixels(doc.shape, side).scale > 0.99) ?? SIDES.at(-1)!;
    best.side = Math.max(best.side, Math.min(meta.width, meta.height));
    best.enough = Math.max(best.enough, enough);
  }
  return best;
}

/**
 * Bits per second: a little over what YouTube asks for, because both sites
 * compress the video again. The code says what a player must be able to do for it.
 */
const MADE: Record<Quality['side'], Record<Quality['fps'], { bits: number; codec: string }>> = {
  720: {
    30: { bits: 6_000_000, codec: 'avc1.64001f' },
    60: { bits: 9_000_000, codec: 'avc1.640020' },
  },
  1080: {
    30: { bits: 10_000_000, codec: 'avc1.640028' },
    60: { bits: 14_000_000, codec: 'avc1.64002a' },
  },
  1440: {
    30: { bits: 18_000_000, codec: 'avc1.640032' },
    60: { bits: 27_000_000, codec: 'avc1.640033' },
  },
  2160: {
    30: { bits: 45_000_000, codec: 'avc1.640033' },
    60: { bits: 66_000_000, codec: 'avc1.640034' },
  },
};
/** The same for a see-through video, which MP4 can't be: VP9 in a WebM file. */
const CLEAR: Record<Quality['side'], Record<Quality['fps'], string>> = {
  720: { 30: 'vp09.00.31.08', 60: 'vp09.00.40.08' },
  1080: { 30: 'vp09.00.40.08', 60: 'vp09.00.41.08' },
  1440: { 30: 'vp09.00.50.08', 60: 'vp09.00.50.08' },
  2160: { 30: 'vp09.00.50.08', 60: 'vp09.00.51.08' },
};
export const madeWith = ({ side, fps }: Quality, clear = false) =>
  clear ? { bits: MADE[side][fps].bits, codec: CLEAR[side][fps] } : MADE[side][fps];
export type FileKind = 'mp4' | 'webm';
export const kindOf = (doc: Doc): FileKind => (isClear(doc) ? 'webm' : 'mp4');
export const SOUND_BITS = 192_000;

/** How many ticks one frame of the export lasts. */
export const stepOf = (quality: Quality): number => TICKS / quality.fps;
export const framesOf = (doc: Doc): number => Math.ceil(docEnd(doc) / stepOf(qualityOf(doc)));

/** About how big the file gets. */
export const bytesOf = (doc: Doc): number =>
  ((madeWith(qualityOf(doc)).bits + SOUND_BITS) / 8) * (docEnd(doc) / TICKS);

/** Whether this browser can make it, and if so, whether the graphics card can. */
export async function canMake(
  shape: Doc['shape'],
  quality: Quality,
  clear = false,
): Promise<'hardware' | 'software' | null> {
  if (typeof VideoEncoder === 'undefined') return null;
  const { w, h } = pixels(shape, quality.side);
  const { bits, codec } = madeWith(quality, clear);
  for (const how of ['hardware', 'software'] as const) {
    const answer = await VideoEncoder.isConfigSupported({
      codec,
      width: w,
      height: h,
      framerate: quality.fps,
      bitrate: bits,
      hardwareAcceleration: how === 'hardware' ? 'prefer-hardware' : 'no-preference',
    }).catch(() => null);
    if (answer?.supported) return how;
  }
  return null;
}

/** The project's name as a file name every computer takes. */
export function fileName(name: string, kind: FileKind = 'mp4'): string {
  const clean = name
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f<>:"/\\|?*]+/g, ' ')
    // Characters nobody sees, but not the ones that hold some letters and emoji together.
    .replace(/(?![\u200c\u200d])\p{Cf}/gu, '')
    .replace(/\s+/g, ' ')
    .replace(/^[~. ]+|[~. ]+$/g, '');
  const safe = /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(clean) ? `${clean} video` : clean;
  return `${safe || 'Video'}.${kind}`;
}
