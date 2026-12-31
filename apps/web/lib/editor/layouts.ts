import {
  SIZE,
  type Area,
  type Clip,
  type Cuts,
  type Doc,
  type Layout,
  type Part,
  type Rect,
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

export interface Premade {
  name: string;
  shape: Doc['shape'];
  areas: readonly Area[];
  blur?: boolean;
}

const area = (of: Part, x: number, y: number, w: number, h: number): Area => ({ of, x, y, w, h });

export const PREMADE: readonly Premade[] = [
  { name: 'Whole picture', shape: 'tall', areas: [] },
  { name: 'Blurred background', shape: 'tall', areas: [], blur: true },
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
const withCuts = (layouts: Layouts, cuts: Cuts): Layouts => ({
  ...(layouts.tall && { tall: { ...layouts.tall, cuts } }),
  ...(layouts.wide && { wide: { ...layouts.wide, cuts } }),
});

/** Where the parts of the recordings are, when that is known in this project. */
export function cutsIn(doc: Doc, clip: Clip | null): Cuts | null {
  const own = clip?.layouts;
  const all = doc.layouts;
  return (own?.[doc.shape] ?? all?.tall ?? all?.wide ?? own?.tall ?? own?.wide)?.cuts ?? null;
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
    const next = { areas: [...to], cuts: cuts ?? layout.cuts };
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
export function circle(area: Area, shape: Doc['shape']): Area {
  const { w: W, h: H } = SIZE[shape];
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
