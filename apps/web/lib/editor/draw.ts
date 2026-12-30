import { endOf, SIZE, type Clip, type Doc } from './model';

/**
 * The one drawing function: what the video looks like at a tick. The preview
 * calls it now and the export will call it for every frame, which is how the
 * two match.
 */

export interface Picture {
  width: number;
  height: number;
  draw(ctx: Ctx, x: number, y: number, w: number, h: number): void;
}
export type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
/** The clip's picture at this tick, or null if it has none (or not yet). */
export type GetPicture = (clip: Clip) => Picture | null;

const ORDER = ['video', 'element', 'alert'] as const;

/** What is seen at a tick, from the back to the front. */
export function seenAt(doc: Doc, tick: number): Clip[] {
  return ORDER.flatMap((line) =>
    doc.clips.filter((clip) => clip.line === line && clip.start <= tick && endOf(clip) > tick),
  );
}

/** As big as fits in a box, whole and never stretched, in the middle. */
export function fit(
  picture: Pick<Picture, 'width' | 'height'>,
  box: { w: number; h: number },
  share: number,
  grow: boolean,
): { x: number; y: number; w: number; h: number } {
  const scale = Math.min((box.w * share) / picture.width, (box.h * share) / picture.height);
  const by = grow ? scale : Math.min(1, scale);
  const w = picture.width * by;
  const h = picture.height * by;
  return { x: (box.w - w) / 2, y: (box.h - h) / 2, w, h };
}

/** False when something that should be seen wasn't ready. */
export function drawFrame(ctx: Ctx, doc: Doc, tick: number, get: GetPicture): boolean {
  const box = SIZE[doc.shape];
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, box.w, box.h);
  let whole = true;
  for (const clip of seenAt(doc, tick)) {
    const picture = get(clip);
    if (!picture) {
      whole = false;
      continue;
    }
    if (!picture.width || !picture.height) continue;
    // Videos fill the picture; stickers and alerts sit on it at their own size, or smaller.
    const share = clip.line === 'video' ? 1 : clip.line === 'alert' ? 0.7 : 0.45;
    const { x, y, w, h } = fit(picture, box, share, clip.line === 'video');
    picture.draw(ctx, x, y, w, h);
  }
  return whole;
}
