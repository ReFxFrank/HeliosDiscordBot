import type { VideoSample } from 'mediabunny';
import { drifted, motionAt, viewAt } from './effects';
import { figureOf, outlined } from './figures';
import { keyed } from './key';
import { covers, isClear, layoutOf } from './layouts';
import { graded, tinted } from './look';
import {
  endOf,
  boxIn,
  canvasOf,
  frameOf,
  isMain,
  MAX_CLIPS,
  TICKS,
  type Area,
  type Clip,
  type Doc,
  type Frame,
  type FigureLook,
  type Key,
  type Place,
  type Rect,
} from './model';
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
  /** Its own background was taken away already. */
  cut?: boolean;
  /** Something that stays the same as long as the picture does. */
  same?: object;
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
/** A sticker as it is at a file time, in seconds; with a `key` without its background. */
export const asStill = (still: Still, time: number, key?: Key): Picture => ({
  width: still.width,
  height: still.height,
  cut: true,
  // A moving one has too many pictures to keep each of them twice.
  ...(!still.moves && { same: still.at(time, key) }),
  draw: (ctx, x, y, w, h) => ctx.drawImage(still.at(time, key), x, y, w, h),
});

let layer: OffscreenCanvasRenderingContext2D | null = null;
/** First whole, then see-through as one: or what lies under a part of it would show through that. */
function asOne(ctx: Ctx, alpha: number, paint: (ctx: Ctx) => void): void {
  layer ??= new OffscreenCanvas(1, 1).getContext('2d')!;
  const { canvas } = ctx;
  layer.canvas.width = canvas.width;
  layer.canvas.height = canvas.height;
  layer.imageSmoothingQuality = 'high';
  layer.setTransform(ctx.getTransform());
  paint(layer);
  ctx.save();
  try {
    ctx.resetTransform();
    ctx.globalAlpha = alpha;
    ctx.drawImage(layer.canvas, 0, 0);
  } finally {
    ctx.restore();
  }
}
/** A ready-made shape. */
export const asFigure = (look: FigureLook): Picture => {
  const { w: width, h: height, path } = figureOf(look.kind);
  const { fill, line, see = 1 } = look;
  const paint = (ctx: Ctx, x: number, y: number, w: number, h: number) => {
    const { inset, stroke } = line
      ? outlined(w, h, line.w, fill !== undefined)
      : { inset: 0, stroke: 0 };
    const shape = new Path2D(path(w - 2 * inset, h - 2 * inset));
    ctx.save();
    try {
      ctx.translate(x + inset, y + inset);
      if (line) {
        ctx.strokeStyle = line.colour;
        ctx.lineWidth = stroke;
        ctx.lineJoin = 'round';
        ctx.stroke(shape);
      }
      if (fill !== undefined) {
        ctx.fillStyle = fill;
        ctx.fill(shape);
      }
    } finally {
      ctx.restore();
    }
  };
  return {
    width,
    height,
    draw: (ctx, x, y, w, h) => {
      const alpha = ctx.globalAlpha * see;
      if (alpha >= 1 || !line || fill === undefined) {
        ctx.save();
        ctx.globalAlpha = alpha;
        try {
          paint(ctx, x, y, w, h);
        } finally {
          ctx.restore();
        }
        return;
      }
      // Or its outline would show under its colour.
      asOne(ctx, alpha, (to) => paint(to, x, y, w, h));
    },
  };
};

/** In front of everything whose order was never changed: alerts, and under them stickers. */
const NEW = { element: 1e6, alert: 2e6 } as const;
/** Whether it has a turn of its own. Videos don't: each line of them is over the one below it. */
export const hasTurn = (clip: Pick<Clip, 'line'>): boolean =>
  clip.line === 'element' || clip.line === 'alert';
/** Its turn from the back to the front; the videos are from 0 to 1, by their line. */
const turnOf = (clip: Clip): number =>
  clip.line === 'element' || clip.line === 'alert'
    ? (clip.z ?? NEW[clip.line])
    : (clip.over ?? 0) / (MAX_CLIPS + 1);
/** What can be seen of these, from the back to the front. With the same turn, the newest is in front. */
export const stacked = (clips: readonly Clip[]): Clip[] =>
  clips
    .filter((clip) => clip.line === 'video' || canPlace(clip))
    .sort((a, b) => turnOf(a) - turnOf(b));

/** What is seen at a tick, from the back to the front. Effects are only seen in what they do. */
export const seenAt = (doc: Doc, tick: number): Clip[] =>
  stacked(doc.clips.filter((clip) => clip.start <= tick && endOf(clip) > tick));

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

/** Whether it sits on the videos, so it can be moved, resized and turned. So does a video over others. */
export const canPlace = (clip: Pick<Clip, 'line' | 'over'>): boolean =>
  hasTurn(clip) || clip.over !== undefined;

/** How big it is by itself; null for what can't be seen, such as an alert that is only a sound. */
export function sizeOf(
  clip: Pick<Clip, 'figure'>,
  meta: Pick<Picture, 'width' | 'height'> | undefined,
): Pick<Picture, 'width' | 'height'> | null {
  if (clip.figure) {
    const { w, h } = figureOf(clip.figure.kind);
    return { width: w, height: h };
  }
  return meta && meta.width > 0 && meta.height > 0 ? meta : null;
}

/**
 * Where a sticker or alert goes. Until it is moved: in the middle, at its own
 * size or smaller. A video over others is as big as fits, like those are.
 */
export function spotOf(
  clip: Pick<Clip, 'line' | 'place' | 'over'>,
  picture: Pick<Picture, 'width' | 'height'>,
  frame: Frame,
): Spot {
  const box = boxIn(frame);
  const { place } = clip;
  if (place) {
    const h = place.h ?? (place.w * picture.height) / picture.width;
    return { x: place.x * box.w, y: place.y * box.h, w: place.w, h, turn: place.turn };
  }
  const { w, h } =
    clip.over !== undefined
      ? fit(picture, box, 1, true)
      : fit(picture, box, clip.line === 'alert' ? 0.7 : 0.45, false);
  return { x: box.w / 2, y: box.h / 2, w, h, turn: 0 };
}

/** The other way round: how a spot is written down. `free`: with a height of its own, for a shape. */
export function placeOf(spot: Spot, frame: Frame, free = false): Place {
  const box = boxIn(frame);
  return {
    x: spot.x / box.w,
    y: spot.y / box.h,
    w: spot.w,
    ...(free && { h: spot.h }),
    turn: spot.turn,
  };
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
export function boxOf(area: Rect, frame: Frame): Rect {
  const { w, h } = boxIn(frame);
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
  frame: Frame,
  zoomed: boolean,
): void {
  const box = boxOf(area, frame);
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
function drawBlurred(ctx: Ctx, picture: Picture, frame: Frame): void {
  const { w: W, h: H } = boxIn(frame);
  const w = Math.ceil(W / TINY);
  const h = Math.ceil(H / TINY);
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

/** What is behind a piece of video. `behind`: the colour that is there already, null for see-through. */
function drawBack(ctx: Ctx, doc: Doc, clip: Clip, recording: Picture, behind: string | null): void {
  const box = canvasOf(doc);
  const key = doc.keys?.[clip.asset];
  const layout = layoutOf(doc, clip);
  const { w, h } = fit(recording, box, 1, true);
  const own = layout?.clear ? null : (layout?.colour ?? '#000');
  if (own !== null && own !== behind) {
    // Other pieces have another background.
    ctx.fillStyle = own;
    ctx.fillRect(0, 0, box.w, box.h);
  }
  if (layout?.blur) {
    // Not when nothing of it would show.
    const full =
      !key &&
      (clip.see ?? 1) >= 1 &&
      (layout.areas.length ? covers(layout.areas) : box.w - w <= 1 && box.h - h <= 1);
    if (!full) drawBlurred(ctx, recording, frameOf(doc));
  }
}

/** A piece of video, where its layout puts it. */
function drawVideo(ctx: Ctx, doc: Doc, clip: Clip, recording: Picture, zoomed: boolean): void {
  const key = doc.keys?.[clip.asset];
  const layout = layoutOf(doc, clip);
  const plain = key ? keyed(recording, key) : recording;
  const picture = clip.look ? graded(plain, clip.look, !key) : plain;
  const see = clip.see ?? 1;
  if (see <= 0) return;
  const draw = (to: Ctx) => {
    if (layout?.areas.length) {
      for (const area of layout.areas) {
        drawArea(to, picture, area, layout.cuts[area.of], frameOf(doc), zoomed);
      }
      return;
    }
    const { x, y, w, h } = fit(recording, canvasOf(doc), 1, true);
    picture.draw(to, x, y, w, h);
  };
  if (see < 1) asOne(ctx, see, draw);
  else draw(ctx);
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
  const box = canvasOf(doc);
  ctx.imageSmoothingQuality = 'high';
  const behind = isClear(doc) ? null : (doc.layouts?.[doc.shape]?.colour ?? '#000');
  if (behind === null) ctx.clearRect(0, 0, box.w, box.h);
  else {
    ctx.fillStyle = behind;
    ctx.fillRect(0, 0, box.w, box.h);
  }
  const view = plain ? null : viewAt(doc, tick);
  /** As close as the effects on the videos are now. */
  const zoomed = (draw: () => void) => {
    if (!view) {
      draw();
      return;
    }
    ctx.save();
    try {
      ctx.translate(view.x, view.y);
      ctx.scale(view.by, view.by);
      draw();
    } finally {
      ctx.restore();
    }
  };
  let whole = true;
  const seen = seenAt(doc, tick);
  // Under everything: a sticker can be between the video and its background.
  for (const clip of seen) {
    const picture = isMain(clip) ? get(clip) : null;
    if (picture?.width && picture.height) {
      zoomed(() => drawBack(ctx, doc, clip, picture, behind));
    }
  }
  for (const clip of seen) {
    const { figure, look } = clip;
    const found = figure ? asFigure(look ? tinted(figure, look) : figure) : get(clip);
    if (!found) {
      whole = false;
      continue;
    }
    if (!found.width || !found.height) continue;
    if (!canPlace(clip)) {
      zoomed(() => drawVideo(ctx, doc, clip, found, view !== null));
      continue;
    }
    const key = doc.keys?.[clip.asset];
    // An alert that is a video, in front of a green screen for example.
    const own = key && !found.cut ? keyed(found, key) : found;
    const picture = look && !figure ? graded(own, look, false) : own;
    const motion = motionAt(clip, tick, frameOf(doc));
    const spot = spotOf(clip, picture, frameOf(doc));
    const { x, y, w, h, turn } = motion ? drifted(spot, motion) : spot;
    const see = (motion?.see ?? 1) * (clip.see ?? 1);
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
