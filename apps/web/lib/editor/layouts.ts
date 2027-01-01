import { isHex, type Hex } from './colour';
import {
  sameDoc,
  boxIn,
  canvasOf,
  isMain,
  MAX_OUTLINE,
  MAX_WIDTH,
  type Area,
  type Canvas,
  type Clip,
  type Cuts,
  type Doc,
  type Frame,
  type Key,
  type Layout,
  type Part,
  type Rect,
  type VideoShape,
} from './model';

/**
 * Layouts: which parts of a recording show, and where on the picture. One
 * recording holds the gameplay and the facecam in one picture, so a layout has
 * two halves: `cuts`, where those are in the recording, and `areas`, where each
 * of them goes. An area is always filled and nothing is ever stretched: what
 * doesn't fit falls off evenly on both sides.
 */

/** In the order they are offered. */
export const PART_NAMES: Record<Part, string> = {
  game: 'Gameplay',
  cam: 'Facecam',
  other: 'Something else',
};

/** Until the facecam was pointed out: a corner where many have it. */
export const USUAL_CUTS: Cuts = {
  game: { x: 0, y: 0, w: 1, h: 1 },
  cam: { x: 0.02, y: 0.68, w: 0.24, h: 0.3 },
  other: { x: 0.72, y: 0.1, w: 0.26, h: 0.5 },
};

/** What is behind the parts, where the video leaves room: one of these, or a colour. */
export type Back = 'black' | 'blur' | 'clear' | Hex;
export const backOf = (layout: Pick<Layout, 'blur' | 'clear' | 'colour'> | null): Back =>
  layout?.clear
    ? 'clear'
    : layout?.blur
      ? 'blur'
      : ((layout?.colour as Hex | undefined) ?? 'black');
export const isBlack = (layout: Pick<Layout, 'blur' | 'clear' | 'colour'> | null): boolean =>
  ['black', '#000000'].includes(backOf(layout));
/** What was behind a layout before it became transparent. Only known until the page is closed. */
const before = new WeakMap<Layout, Back>();
const filled = (layout: Layout | null | undefined): Back | undefined =>
  layout?.clear ? before.get(layout) : backOf(layout ?? null);
/** What it goes back to when it isn't transparent any more. */
export const filledBack = (layout: Layout | null | undefined): Back => filled(layout) ?? 'black';
/** `from`: the layout it comes instead of. */
export function withBack(layout: Layout, back: Back, from: Layout | null = layout): Layout {
  const { areas, cuts } = layout;
  const next: Layout = {
    areas,
    cuts,
    ...(back === 'blur' && { blur: true }),
    ...(back === 'clear' && { clear: true }),
    ...(isHex(back) && { colour: back }),
  };
  const was = filled(from);
  if (next.clear && was) before.set(next, was);
  return next;
}

export interface Premade {
  name: string;
  shape: VideoShape;
  areas: readonly Area[];
  /** Without it, what is behind stays as it was. */
  back?: Back;
}

/** This close together, edges are the same line. */
const SAME = 0.002;

const area = (of: Part, x: number, y: number, w: number, h: number): Area => ({ of, x, y, w, h });

export const PREMADE: readonly Premade[] = [
  { name: 'Whole picture', shape: 'tall', areas: [], back: 'black' },
  { name: 'Blurred background', shape: 'tall', areas: [], back: 'blur' },
  { name: 'Transparent background', shape: 'tall', areas: [], back: 'clear' },
  {
    name: 'Facecam on top',
    shape: 'tall',
    areas: [area('cam', 0, 0, 1, 0.35), area('game', 0, 0.35, 1, 0.65)],
  },
  {
    name: 'Facecam below',
    shape: 'tall',
    areas: [area('game', 0, 0, 1, 0.65), area('cam', 0, 0.65, 1, 0.35)],
  },
  {
    name: 'Small facecam',
    shape: 'tall',
    areas: [area('game', 0, 0, 1, 1), area('cam', 0.25, 0.09, 0.5, 0.18)],
  },
  {
    name: 'Round facecam',
    shape: 'tall',
    areas: [area('game', 0, 0, 1, 1), { ...area('cam', 0.25, 0.08, 0.5, 0.28125), round: true }],
  },
  { name: 'Gameplay only', shape: 'tall', areas: [area('game', 0, 0, 1, 1)] },
  { name: 'Facecam only', shape: 'tall', areas: [area('cam', 0, 0, 1, 1)] },
  { name: 'Whole picture', shape: 'wide', areas: [] },
  {
    name: 'Corner facecam',
    shape: 'wide',
    areas: [area('game', 0, 0, 1, 1), area('cam', 0.7, 0.64, 0.27, 0.31)],
  },
  {
    name: 'Side by side',
    shape: 'wide',
    areas: [area('game', 0, 0, 0.68, 1), area('cam', 0.68, 0, 0.32, 1)],
  },
  { name: 'Facecam only', shape: 'wide', areas: [area('cam', 0, 0, 1, 1)] },
];

/** The layout a piece of video has in the shape the video has now; null for the whole picture. */
export function layoutOf(doc: Doc, clip: Pick<Clip, 'layouts'> | null): Layout | null {
  return clip?.layouts?.[doc.shape] ?? doc.layouts?.[doc.shape] ?? null;
}

/** Whether any of it is see-through: then it is made into a file that can be. */
export const isClear = (doc: Doc): boolean =>
  doc.clips.some(isMain)
    ? doc.clips.some((clip) => isMain(clip) && layoutOf(doc, clip)?.clear)
    : Boolean(doc.layouts?.[doc.shape]?.clear);

/** Whether the areas leave nothing of what is behind them. */
export function covers(areas: readonly Area[]): boolean {
  const square = areas.filter((area) => !area.round);
  const lines = (way: 'x' | 'y', size: 'w' | 'h') =>
    [0, 1, ...square.flatMap((area) => [area[way], area[way] + area[size]])]
      .sort((a, b) => a - b)
      .flatMap((n, i, all) => (i && n - all[i - 1]! > SAME ? [(n + all[i - 1]!) / 2] : []));
  const ys = lines('y', 'h');
  return lines('x', 'w').every((x) =>
    ys.every((y) => square.some((a) => a.x <= x && x <= a.x + a.w && a.y <= y && y <= a.y + a.h)),
  );
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** Whether two layouts have the same things in the same places. */
export const sameAreas = (a: readonly Area[], b: readonly Area[]): boolean =>
  same(
    a.map(({ of, x, y, w, h, round }) => [of, x, y, w, h, Boolean(round)]),
    b.map(({ of, x, y, w, h, round }) => [of, x, y, w, h, Boolean(round)]),
  );

const without = (clip: Clip, shape: Doc['shape']): Clip => {
  if (!clip.layouts?.[shape]) return clip;
  const { layouts, ...rest } = clip;
  const { [shape]: _, ...left } = layouts;
  return Object.keys(left).length ? { ...rest, layouts: left } : rest;
};

type Layouts = NonNullable<Doc['layouts']>;
/** Where the facecam is doesn't depend on the shape of the video, so both have the same. */
function withCuts(layouts: Layouts, cuts: Cuts): Layouts {
  const cut = (layout: Layout): Layout => {
    const next = { ...layout, cuts };
    const was = before.get(layout);
    if (was) before.set(next, was);
    return next;
  };
  return {
    ...(layouts.tall && { tall: cut(layouts.tall) }),
    ...(layouts.wide && { wide: cut(layouts.wide) }),
    ...(layouts.picture && { picture: cut(layouts.picture) }),
  };
}

/** Where the parts of the recordings are, when that is known in this project. */
export function cutsIn(doc: Doc, clip: Clip | null): Cuts | null {
  const own = clip?.layouts;
  const all = doc.layouts;
  const any = all?.tall ?? all?.wide ?? all?.picture ?? own?.tall ?? own?.wide ?? own?.picture;
  return (own?.[doc.shape] ?? any)?.cuts ?? null;
}

/** Changes what is behind the parts, in all videos or only in these; what goes where stays. */
export function setBack(doc: Doc, ids: readonly string[] | null, back: Back, cuts: Cuts): Doc {
  const { shape } = doc;
  const to = (layout: Layout | null | undefined) => withBack(layout ?? { areas: [], cuts }, back);
  if (ids) {
    return doc.clips
      .filter((clip) => ids.includes(clip.id) && backOf(layoutOf(doc, clip)) !== back)
      .reduce((next, clip) => setLayout(next, shape, to(layoutOf(doc, clip)), clip.id), doc);
  }
  const clips = doc.clips.map((clip) => {
    const own = clip.layouts?.[shape];
    return own && backOf(own) !== back
      ? { ...clip, layouts: { ...clip.layouts, [shape]: to(own) } }
      : clip;
  });
  const all = doc.layouts?.[shape];
  const next =
    backOf(all ?? null) === back ? doc : { ...doc, layouts: { ...doc.layouts, [shape]: to(all) } };
  return clips.some((clip, i) => clip !== doc.clips[i]) ? { ...next, clips } : next;
}

/** What is transparent gets back what was there before that. */
export function fillBack(doc: Doc): Doc {
  const { shape } = doc;
  const all = doc.layouts?.[shape];
  const fill = (layouts: Layouts | undefined) => {
    const layout = layouts?.[shape];
    if (!layout?.clear) return layouts;
    return { ...layouts, [shape]: withBack(layout, filled(layout) ?? filledBack(all)) };
  };
  const clips = doc.clips.map((clip) => {
    const layouts = fill(clip.layouts);
    return layouts === clip.layouts ? clip : { ...clip, layouts };
  });
  const layouts = fill(doc.layouts);
  return { ...doc, ...(layouts && { layouts }), clips };
}

/** Takes a colour out of a recording, wherever a piece of it is; null leaves it as it was filmed. */
export function setKey(doc: Doc, asset: string, key: Key | null): Doc {
  if (sameDoc(doc.keys?.[asset] ?? null, key)) return doc;
  const { [asset]: _, ...others } = doc.keys ?? {};
  const keys = key ? { ...others, [asset]: key } : others;
  const { keys: __, ...rest } = doc;
  return Object.keys(keys).length ? { ...rest, keys } : rest;
}

/**
 * Makes it a video that way up, or a picture of that size. What is on it stays
 * in the same places and as big for it as it was. A picture is see-through
 * until something else is chosen.
 */
export function setFrame(doc: Doc, frame: Frame): Doc {
  const size = typeof frame === 'string' ? null : frame;
  const shape: Doc['shape'] = typeof frame === 'string' ? frame : 'picture';
  if (doc.shape === shape && (!size || sameDoc(doc.size, size))) return doc;
  const least = ({ w, h }: Canvas) => Math.min(w, h);
  const by = least(boxIn(frame)) / least(canvasOf(doc));
  const scaled = (n: number, most: number) => Math.min(most, Math.max(1, n * by));
  const clips = doc.clips.map((clip) => {
    const { place, figure } = clip;
    if (by === 1 || (!place && !figure?.line)) return clip;
    return {
      ...clip,
      ...(place && {
        place: {
          ...place,
          w: scaled(place.w, MAX_WIDTH),
          ...(place.h !== undefined && { h: scaled(place.h, MAX_WIDTH) }),
        },
      }),
      ...(figure?.line && {
        figure: { ...figure, line: { ...figure.line, w: scaled(figure.line.w, MAX_OUTLINE) } },
      }),
    };
  });
  const next: Doc = { ...doc, shape, clips, ...(size && { size: { w: size.w, h: size.h } }) };
  if (!size || doc.layouts?.picture) return next;
  const picture = { areas: [], clear: true, cuts: cutsIn(doc, null) ?? USUAL_CUTS };
  return { ...next, layouts: { ...doc.layouts, picture } };
}

/** Gives all videos this layout, or only the piece with this id. */
export function setLayout(
  doc: Doc,
  shape: Doc['shape'],
  layout: Layout,
  id: string | null = null,
): Doc {
  if (id !== null) {
    const clips = doc.clips.map((clip) =>
      clip.id === id && !same(clip.layouts?.[shape], layout)
        ? { ...clip, layouts: { ...withCuts(clip.layouts ?? {}, layout.cuts), [shape]: layout } }
        : clip,
    );
    const changed = clips.some((clip, i) => clip !== doc.clips[i]);
    return changed || doc.shape !== shape ? { ...doc, shape, clips } : doc;
  }
  const clips = doc.clips.map((clip) => without(clip, shape));
  const alone = clips.some((clip, i) => clip !== doc.clips[i]);
  if (!alone && doc.shape === shape && same(doc.layouts?.[shape], layout)) return doc;
  const layouts = { ...withCuts(doc.layouts ?? {}, layout.cuts), [shape]: layout };
  return { ...doc, shape, clips, layouts };
}

/**
 * After a saved layout changed: puts things in their new places wherever it is
 * used. With `cuts` there, the parts of the recording were pointed out again too.
 */
export function moveAreas(
  doc: Doc,
  shape: Doc['shape'],
  from: readonly Area[],
  to: readonly Area[],
  cuts: Cuts | null = null,
): Doc {
  const moved = <T extends { layouts?: Layouts }>(of: T): T => {
    const layout = of.layouts?.[shape];
    if (!layout || !sameAreas(layout.areas, from)) return of;
    if (sameAreas(from, to) && (!cuts || same(layout.cuts, cuts))) return of;
    const next = { ...layout, areas: [...to], cuts: cuts ?? layout.cuts };
    return { ...of, layouts: { ...withCuts(of.layouts!, next.cuts), [shape]: next } };
  };
  const clips = doc.clips.map(moved);
  const next = moved(doc);
  return next !== doc || clips.some((clip, i) => clip !== doc.clips[i]) ? { ...next, clips } : doc;
}

const LEAST = 0.03;
const four = (n: number) => Math.round(n * 10_000) / 10_000;
const within = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));
/** Keeps a box on the picture, and big enough to grab. */
export function tidy({ x, y, w, h }: Rect, least = LEAST): Rect {
  const width = four(within(w, least, 1));
  const height = four(within(h, least, 1));
  return {
    x: four(within(x, 0, 1 - width)),
    y: four(within(y, 0, 1 - height)),
    w: width,
    h: height,
  };
}

const LEAST_SHARE = 0.05;
const near = (a: number, b: number) => Math.abs(a - b) <= SAME;
const ends = (areas: readonly Area[], way: 'x' | 'y') => {
  const size = way === 'x' ? 'w' : 'h';
  return {
    from: Math.min(...areas.map((each) => each[way])),
    to: Math.max(...areas.map((each) => each[way] + each[size])),
  };
};

/** A line with areas against it on both sides: moving it gives one side what the other loses. */
export interface Split {
  /** 'y' for a line across, with areas above and below it. */
  way: 'x' | 'y';
  at: number;
  /** Where the line itself begins and ends. */
  from: number;
  to: number;
  /** What the two sides share: from where the first begins to where the second ends. */
  low: number;
  high: number;
  before: readonly number[];
  after: readonly number[];
}

/** The lines between areas that fit together exactly. */
export function splitsOf(areas: readonly Area[]): Split[] {
  const found: Split[] = [];
  for (const way of ['y', 'x'] as const) {
    const [size, across] = way === 'y' ? (['h', 'x'] as const) : (['w', 'y'] as const);
    const square = areas.map((area, i) => ({ area, i })).filter(({ area }) => !area.round);
    for (const { area } of square) {
      const at = area[way] + area[size];
      if (found.some((each) => each.way === way && near(each.at, at))) continue;
      const before = square.filter((each) => near(each.area[way] + each.area[size], at));
      const after = square.filter((each) => near(each.area[way], at));
      if (!after.length) continue;
      const one = ends(
        before.map((each) => each.area),
        across,
      );
      const other = ends(
        after.map((each) => each.area),
        across,
      );
      if (!near(one.from, other.from) || !near(one.to, other.to)) continue;
      found.push({
        way,
        at,
        ...one,
        low: Math.max(...before.map((each) => each.area[way])),
        high: Math.min(...after.map((each) => each.area[way] + each.area[size])),
        before: before.map((each) => each.i),
        after: after.map((each) => each.i),
      });
    }
  }
  return found;
}

/** Moves the line between areas; both sides stay against it. */
export function moveSplit(areas: readonly Area[], split: Split, to: number): Area[] {
  const { way, before, after } = split;
  const size = way === 'x' ? 'w' : 'h';
  const low = Math.max(...before.map((i) => areas[i]![way])) + LEAST_SHARE;
  const high = Math.min(...after.map((i) => areas[i]![way] + areas[i]![size])) - LEAST_SHARE;
  if (low > high) return [...areas];
  const at = four(within(to, low, high));
  return areas.map((area, i) => {
    if (before.includes(i)) return { ...area, [size]: four(at - area[way]) };
    if (after.includes(i)) return { ...area, [way]: at, [size]: four(area[way] + area[size] - at) };
    return area;
  });
}

/** Resizes an area. What is against the side that moves goes along, so no gap or overlap comes in. */
export function sizeArea(areas: readonly Area[], at: number, rect: Rect): Area[] {
  let next = areas.map((area, i) => (i === at ? { ...area, ...rect } : area));
  for (const split of splitsOf(areas)) {
    const first = split.before.includes(at);
    if (!first && !split.after.includes(at)) continue;
    const { way } = split;
    const side = rect[way] + (first ? rect[way === 'x' ? 'w' : 'h'] : 0);
    if (Math.abs(side - split.at) > 0.0001) next = moveSplit(next, split, side);
  }
  return next;
}

const overlap = (a: Rect, b: Rect) =>
  a.x + SAME < b.x + b.w &&
  b.x + SAME < a.x + a.w &&
  a.y + SAME < b.y + b.h &&
  b.y + SAME < a.y + a.h;

/**
 * Moves an area. Put over a bigger one that would hide it, it comes in front of
 * that one. Gives back which one it is by then.
 */
export function putArea(
  areas: readonly Area[],
  at: number,
  rect: Rect,
): { areas: Area[]; at: number } {
  const was = areas[at]!;
  const now = { ...was, ...rect };
  const next = areas.map((area, i) => (i === at ? now : area));
  const over = areas.findLastIndex(
    (each, i) =>
      i > at && each.w * each.h >= now.w * now.h && overlap(each, now) && !overlap(each, was),
  );
  // Two of a kind keep their order: they are told apart by it.
  if (over < 0 || areas.slice(at + 1, over + 1).some((each) => each.of === was.of)) {
    return { areas: next, at };
  }
  next.splice(over + 1, 0, now);
  next.splice(at, 1);
  return { areas: next, at: over };
}

/** Puts things in other places: in this piece when it has a layout of its own or is `alone`, else in all. */
export function setAreas(doc: Doc, clip: Clip | null, areas: readonly Area[], alone = false): Doc {
  const layout = layoutOf(doc, clip);
  if (!layout || sameAreas(layout.areas, areas)) return doc;
  const next = { ...layout, areas: [...areas] };
  return clip && (alone || clip.layouts?.[doc.shape])
    ? setLayout(doc, doc.shape, next, clip.id)
    : { ...doc, layouts: { ...doc.layouts, [doc.shape]: next } };
}

/** Says where the parts are in the recording: for this piece when it has a layout of its own, else for all. */
export function setCuts(doc: Doc, clip: Clip | null, cuts: Cuts): Doc {
  if (same(cutsIn(doc, clip), cuts)) return doc;
  if (clip?.layouts?.[doc.shape]) {
    const layouts = withCuts(clip.layouts, cuts);
    return {
      ...doc,
      clips: doc.clips.map((each) => (each.id === clip.id ? { ...each, layouts } : each)),
    };
  }
  return doc.layouts ? { ...doc, layouts: withCuts(doc.layouts, cuts) } : doc;
}
export function setCut(doc: Doc, clip: Clip | null, part: Part, rect: Rect): Doc {
  const cuts = cutsIn(doc, clip);
  return cuts ? setCuts(doc, clip, { ...cuts, [part]: tidy(rect) }) : doc;
}

/** The area as a real circle, in the middle of where it was. */
export function circle(area: Area, frame: Frame): Area {
  const { w: W, h: H } = boxIn(frame);
  const d = Math.min(area.w * W, area.h * H);
  const [w, h] = [d / W, d / H];
  const x = area.x + (area.w - w) / 2;
  const y = area.y + (area.h - h) / 2;
  return { ...area, ...tidy({ x, y, w, h }, 0.01), round: true };
}

/** Which parts a layout shows, each once. */
export const partsOf = (layout: Pick<Layout, 'areas'> | null): Part[] =>
  (['game', 'cam', 'other'] as const).filter((part) =>
    layout?.areas.some((each) => each.of === part),
  );
