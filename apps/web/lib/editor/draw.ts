import type { VideoSample } from 'mediabunny';
import { drifted, motionAt, viewAt } from './effects';
import { keyed } from './key';
import { covers, isClear, layoutOf } from './layouts';
import { endOf, SIZE, TICKS, type Area, type Clip, type Doc, type Place, type Rect } from './model';
import type { Still } from './still';

/**
 * The one drawing function: what the video looks like at a tick. The preview
 * calls it and the export calls it for every frame, which is how the two match.
 * It always draws in the sizes of SIZE; a bigger or smaller export scales the
 * canvas around it.
 */

export interface Picture {
  width: number;
  height: number;
  /** `part`: only this much of it, in its own pixels. */
  draw(ctx: Ctx, x: number, y: number, w: number, h: number, part?: Rect): void;
}
export type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
/** The clip's picture at this tick, or null if it has none (or not yet). */
export type GetPicture = (clip: Clip) => Picture | null;

/** The file time of a clip's picture at a tick. A quarter tick in, so rounding can't pick the one before. */
export const fileTime = (clip: Clip, tick: number): number =>
  (clip.in + tick - clip.start + 0.25) / TICKS;

export const asPicture = (sample: VideoSample): Picture => ({
  width: sample.displayWidth,
  height: sample.displayHeight,
  draw: (ctx, x, y, w, h, part) =>
    part
      ? sample.draw(ctx, part.x, part.y, part.w, part.h, x, y, w, h)
      : sample.draw(ctx, x, y, w, h),
});
/** A sticker as it is at a file time, in seconds. */
export const asStill = (still: Still, time: number): Picture => ({
  width: still.width,
  height: still.height,
  draw: (ctx, x, y, w, h) => ctx.drawImage(still.at(time), x, y, w, h),
});

const ORDER = ['video', 'element', 'alert'] as const;

/** What is seen at a tick, from the back to the front. Effects are only seen in what they do. */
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

/** Where something is on the picture: its middle and size in the sizes of SIZE, and its turn. */
export interface Spot {
  x: number;
  y: number;
  w: number;
  h: number;
  turn: number;
}

/** Whether it sits on the videos, so it can be moved, resized and turned. */
export const canPlace = (clip: Clip): boolean => clip.line === 'element' || clip.line === 'alert';

/** Where a sticker or alert goes. Until it is moved: in the middle, at its own size or smaller. */
export function spotOf(
  clip: Pick<Clip, 'line' | 'place'>,
  picture: Pick<Picture, 'width' | 'height'>,
  shape: Doc['shape'],
): Spot {
  const box = SIZE[shape];
  const { place } = clip;
  if (place) {
    const h = (place.w * picture.height) / picture.width;
    return { x: place.x * box.w, y: place.y * box.h, w: place.w, h, turn: place.turn };
  }
  const { w, h } = fit(picture, box, clip.line === 'alert' ? 0.7 : 0.45, false);
  return { x: box.w / 2, y: box.h / 2, w, h, turn: 0 };
}

/** The other way round: how a spot is written down. */
export function placeOf(spot: Spot, shape: Doc['shape']): Place {
  const box = SIZE[shape];
  return { x: spot.x / box.w, y: spot.y / box.h, w: spot.w, turn: spot.turn };
}

/** Whether a point of the picture is on it, turned as it is. */
export function isOn(spot: Spot, x: number, y: number): boolean {
  const a = (-spot.turn * Math.PI) / 180;
  const dx = x - spot.x;
  const dy = y - spot.y;
  return (
    Math.abs(dx * Math.cos(a) - dy * Math.sin(a)) <= spot.w / 2 &&
    Math.abs(dx * Math.sin(a) + dy * Math.cos(a)) <= spot.h / 2
  );
}

/**
 * Every size a video can be made in has whole pixels where these are, so two
 * areas beside each other never have a dark line between them.
 */
const GRID = 6;
const snap = (n: number) => Math.round(n / GRID) * GRID;

/** Where an area is, in the sizes of SIZE. */
export function boxOf(area: Rect, shape: Doc['shape']): Rect {
  const { w, h } = SIZE[shape];
  const x = snap(area.x * w);
  const y = snap(area.y * h);
  return {
    x,
    y,
    w: Math.max(GRID, snap((area.x + area.w) * w) - x),
    h: Math.max(GRID, snap((area.y + area.h) * h) - y),
  };
}

/** The part of a picture that fills a box: as much of `cut` as has the box's proportions, from its middle. */
export function fill(
  picture: Pick<Picture, 'width' | 'height'>,
  cut: Rect,
  box: Pick<Rect, 'w' | 'h'>,
): Rect {
  const w = Math.min(cut.w, 1) * picture.width;
  const h = Math.min(cut.h, 1) * picture.height;
  const scale = Math.max(box.w / w, box.h / h);
  const part = { w: box.w / scale, h: box.h / scale };
  return {
    ...part,
    x: Math.max(0, Math.min(cut.x * picture.width + (w - part.w) / 2, picture.width - part.w)),
    y: Math.max(0, Math.min(cut.y * picture.height + (h - part.h) / 2, picture.height - part.h)),
  };
}

function drawArea(
  ctx: Ctx,
  picture: Picture,
  area: Area,
  cut: Rect,
  shape: Doc['shape'],
  zoomed: boolean,
): void {
  const box = boxOf(area, shape);
  const part = fill(picture, cut, box);
  if (!area.round && zoomed) {
    drawWhole(ctx, picture, box, part);
    return;
  }
  if (!area.round) {
    picture.draw(ctx, box.x, box.y, box.w, box.h, part);
    return;
  }
  ctx.save();
  try {
    ctx.beginPath();
    ctx.ellipse(box.x + box.w / 2, box.y + box.h / 2, box.w / 2, box.h / 2, 0, 0, 2 * Math.PI);
    ctx.clip();
    picture.draw(ctx, box.x, box.y, box.w, box.h, part);
  } finally {
    ctx.restore();
  }
}

/**
 * Zoomed in, an area's sides aren't on whole pixels any more, and a dark line
 * would come through between two of them. So it is cut off at whole pixels and
 * drawn a pixel past that. What is in it still moves in the smallest steps.
 */
function drawWhole(ctx: Ctx, picture: Picture, { x, y, w, h }: Rect, part: Rect): void {
  ctx.save();
  try {
    const to = ctx.getTransform();
    const left = Math.round(to.a * x + to.e);
    const top = Math.round(to.d * y + to.f);
    ctx.resetTransform();
    ctx.beginPath();
    ctx.rect(
      left,
      top,
      Math.round(to.a * (x + w) + to.e) - left,
      Math.round(to.d * (y + h) + to.f) - top,
    );
    ctx.clip();
    ctx.setTransform(to);
    const [ex, ey] = [1 / to.a, 1 / to.d];
    picture.draw(ctx, x - ex, y - ey, w + 2 * ex, h + 2 * ey, part);
  } finally {
    ctx.restore();
  }
}

const WHOLE: Rect = { x: 0, y: 0, w: 1, h: 1 };
/** The blurred copy is made this many times smaller: it looks the same, at every export size, and costs little. */
const TINY = 8;
const BLUR = 7;
/** Around it, so the dark outside doesn't come in at the edges. */
const RIM = 3 * BLUR;
let tiny: OffscreenCanvasRenderingContext2D[] | null = null;

/** The recording again, big enough to fill everything, blurred and a little darker. */
function drawBlurred(ctx: Ctx, picture: Picture, shape: Doc['shape']): void {
  const { w: W, h: H } = SIZE[shape];
  const w = W / TINY;
  const h = H / TINY;
  const all = { w: w + 2 * RIM, h: h + 2 * RIM };
  tiny ??= [0, 1].map(() => new OffscreenCanvas(1, 1).getContext('2d', { alpha: false })!);
  const [sharp, soft] = tiny as [
    OffscreenCanvasRenderingContext2D,
    OffscreenCanvasRenderingContext2D,
  ];
  for (const { canvas } of [sharp, soft]) {
    if (canvas.width !== all.w) canvas.width = all.w;
    if (canvas.height !== all.h) canvas.height = all.h;
  }
  sharp.imageSmoothingQuality = 'high';
  picture.draw(sharp, 0, 0, all.w, all.h, fill(picture, WHOLE, all));
  soft.filter = `blur(${BLUR}px)`;
  soft.drawImage(sharp.canvas, 0, 0);
  ctx.drawImage(soft.canvas, RIM, RIM, w, h, 0, 0, W, H);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.3)';
  ctx.fillRect(0, 0, W, H);
}

/** A piece of video, where its layout puts it. `behind`: the colour that is there already, null for see-through. */
function drawVideo(
  ctx: Ctx,
  doc: Doc,
  clip: Clip,
  recording: Picture,
  behind: string | null,
  zoomed: boolean,
): void {
  const box = SIZE[doc.shape];
  const key = doc.keys?.[clip.asset];
  const layout = layoutOf(doc, clip);
  const { x, y, w, h } = fit(recording, box, 1, true);
  const own = layout?.clear ? null : (layout?.colour ?? '#000');
  if (own !== null && own !== behind) {
    // Other pieces have another background.
    ctx.fillStyle = own;
    ctx.fillRect(0, 0, box.w, box.h);
  }
  if (layout?.blur) {
    // Not when nothing of it would show.
    const full =
      !key && (layout.areas.length ? covers(layout.areas) : box.w - w <= 1 && box.h - h <= 1);
    if (!full) drawBlurred(ctx, recording, doc.shape);
  }
  const picture = key ? keyed(recording, key) : recording;
  if (layout?.areas.length) {
    for (const area of layout.areas) {
      drawArea(ctx, picture, area, layout.cuts[area.of], doc.shape, zoomed);
    }
    return;
  }
  picture.draw(ctx, x, y, w, h);
}

/**
 * False when something that should be seen wasn't ready. `plain`: without the
 * effects on the videos, for when their parts are being put somewhere.
 */
export function drawFrame(
  ctx: Ctx,
  doc: Doc,
  tick: number,
  get: GetPicture,
  plain = false,
): boolean {
  const box = SIZE[doc.shape];
  ctx.imageSmoothingQuality = 'high';
  const behind = isClear(doc) ? null : (doc.layouts?.[doc.shape]?.colour ?? '#000');
  if (behind === null) ctx.clearRect(0, 0, box.w, box.h);
  else {
    ctx.fillStyle = behind;
    ctx.fillRect(0, 0, box.w, box.h);
  }
  const view = plain ? null : viewAt(doc, tick);
  let whole = true;
  for (const clip of seenAt(doc, tick)) {
    const picture = get(clip);
    if (!picture) {
      whole = false;
      continue;
    }
    if (!picture.width || !picture.height) continue;
    if (!canPlace(clip)) {
      if (!view) {
        drawVideo(ctx, doc, clip, picture, behind, false);
        continue;
      }
      ctx.save();
      try {
        ctx.translate(view.x, view.y);
        ctx.scale(view.by, view.by);
        drawVideo(ctx, doc, clip, picture, behind, true);
      } finally {
        ctx.restore();
      }
      continue;
    }
    const motion = motionAt(clip, tick, doc.shape);
    const spot = spotOf(clip, picture, doc.shape);
    const { x, y, w, h } = motion ? drifted(spot, motion) : spot;
    const turn = spot.turn + (motion?.turn ?? 0);
    const see = motion?.see ?? 1;
    if (see <= 0 || w < 0.5 || h < 0.5) continue;
    if (!turn && see === 1) {
      picture.draw(ctx, x - w / 2, y - h / 2, w, h);
      continue;
    }
    ctx.save();
    try {
      if (see < 1) ctx.globalAlpha = see;
      ctx.translate(x, y);
      ctx.rotate((turn * Math.PI) / 180);
      picture.draw(ctx, -w / 2, -h / 2, w, h);
    } finally {
      // Also when its file was just deleted: the next picture isn't turned.
      ctx.restore();
    }
  }
  return whole;
}
