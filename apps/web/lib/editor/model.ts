import { z } from 'zod';
import { FIGURE_KINDS } from './figures';

/**
 * What a video project is. All times are whole numbers of ticks, 60 to a
 * second, so cutting and moving never leaves a rounding gap and the picture
 * and sound of a clip can't drift apart. Files are never changed: a clip only
 * says which part of a file plays when, and how loud.
 */

export const TICKS = 60;
export const RATE = 48_000;
export const SAMPLES_PER_TICK = RATE / TICKS;
/** A clip can't get shorter than a tenth of a second: smaller can't be grabbed any more. */
export const MIN_LEN = 6;
export const MAX_TICKS = 12 * 60 * 60 * TICKS;
export const MAX_CLIPS = 2000;
export const MAX_VOLUME = 2;

/** The lines things can be put on. A video's own sound is part of its clip. */
export const LINES = ['effect', 'video', 'element', 'alert', 'audio', 'sound'] as const;
export type Line = (typeof LINES)[number];
/** The lines that make sound, each with a volume of its own. */
export const HEARD = ['video', 'alert', 'audio', 'sound'] as const;
export type Heard = (typeof HEARD)[number];
export const isHeard = (line: Line): line is Heard => line !== 'element' && line !== 'effect';

export type Kind = 'video' | 'audio' | 'image';
/** What each line takes. */
export const TAKES: Record<Line, readonly Kind[]> = {
  effect: [],
  video: ['video'],
  element: ['image'],
  alert: ['video', 'image', 'audio'],
  audio: ['audio'],
  sound: ['audio'],
};

export const idSchema = z.string().regex(/^[a-z0-9]{6,40}$/);
const ticks = z.number().int().min(0).max(MAX_TICKS);
const volume = z.number().min(0).max(MAX_VOLUME);
const levelSchema = z.object({ volume, muted: z.boolean() }).strict();

/** The narrowest and widest something can be made on the picture, in the sizes of SIZE. */
export const MIN_WIDTH = 24;
export const MAX_WIDTH = 6000;
/**
 * Where a sticker sits on the picture. Its middle is told as a share of the
 * picture, so it stays in the same corner when the video's shape changes; its
 * width in the sizes of SIZE; its turn in degrees, clockwise.
 */
const placeSchema = z
  .object({
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
    w: z.number().min(1).max(MAX_WIDTH),
    /** For a shape, and for what was stretched: everything else keeps its proportions. */
    h: z.number().min(1).max(MAX_WIDTH).optional(),
    turn: z.number().min(-180).max(180),
  })
  .strict();
export type Place = z.infer<typeof placeSchema>;

/** See colour.ts. */
const colour = z.string().regex(/^#[0-9a-f]{6}$/);

/** A box, in shares of the picture it is on. */
const share = z.number().min(0).max(1);
const side = z.number().min(0.01).max(1);
const rectSchema = z.object({ x: share, y: share, w: side, h: side }).strict();
export type Rect = z.infer<typeof rectSchema>;
/** What a recording has in its picture. */
export const PARTS = ['game', 'cam', 'other'] as const;
export type Part = (typeof PARTS)[number];
/** A place on the finished picture, and what shows there. */
const areaSchema = rectSchema.extend({ of: z.enum(PARTS), round: z.boolean().optional() }).strict();
export type Area = z.infer<typeof areaSchema>;
export const AREAS_MAX = 8;
/** Where each part is in the recording. */
export const cutsSchema = z
  .object({ game: rectSchema, cam: rectSchema, other: rectSchema })
  .strict();
/** The smallest and biggest side a picture can be made with, in pixels. */
export const CANVAS_MIN = 16;
export const CANVAS_MAX = 4096;
const canvasSide = z.number().int().min(CANVAS_MIN).max(CANVAS_MAX);
const canvasSchema = z.object({ w: canvasSide, h: canvasSide }).strict();
export type Canvas = z.infer<typeof canvasSchema>;
/** See layouts.ts. Without areas, the whole recording shows. */
export const layoutSchema = z
  .object({
    /** From the back to the front. */
    areas: z.array(areaSchema).max(AREAS_MAX),
    /** Behind them a big, blurred copy of the recording, instead of black. */
    blur: z.boolean().optional(),
    /** Behind them nothing: the video is see-through there. */
    clear: z.boolean().optional(),
    /** Behind them this, instead of black. */
    colour: colour.optional(),
    cuts: cutsSchema,
    /** Only in a saved size for pictures. */
    size: canvasSchema.optional(),
  })
  .strict();
export type Layout = z.infer<typeof layoutSchema>;
export type Cuts = Layout['cuts'];
/** One for each shape, so trying the other shape loses nothing. */
const layoutsSchema = z
  .object({
    tall: layoutSchema.optional(),
    wide: layoutSchema.optional(),
    picture: layoutSchema.optional(),
  })
  .strict();

/** A colour to take out of a recording, and how much around it. See key.ts. */
const keySchema = z
  .object({
    colour,
    by: z.number().min(0).max(1),
    /** Only of a picture: what runs on from its edges, instead of one colour everywhere. See cutout.ts. */
    edges: z.boolean().optional(),
  })
  .strict();
export type Key = z.infer<typeof keySchema>;

/** The thickest outline a shape can have, in the sizes of SIZE. */
export const MAX_OUTLINE = 120;
/** One of the ready-made shapes, and how it looks. See figures.ts. */
const figureSchema = z
  .object({
    kind: z.enum(FIGURE_KINDS),
    /** Left out: only its outline shows. */
    fill: colour.optional(),
    line: z
      .object({ colour, w: z.number().min(1).max(MAX_OUTLINE) })
      .strict()
      .optional(),
    /** How solid it is, when it isn't quite. */
    see: share.optional(),
  })
  .strict();
export type FigureLook = z.infer<typeof figureSchema>;

/** What an effect on the videos can do. See effects.ts. */
export const EFFECTS = ['in', 'out', 'to', 'shake'] as const;
export type EffectKind = (typeof EFFECTS)[number];
export const MAX_EFFECT = 2;
const strength = z.number().min(0).max(MAX_EFFECT);
const effectSchema = z
  .object({
    kind: z.enum(EFFECTS),
    /** How strong: a zoom of 0.5 comes half as close again. */
    by: strength,
    /** Where a zoom goes to, in shares of the picture. */
    to: z.object({ x: share, y: share }).strict().optional(),
    /** A zoom that ends at once, instead of gliding back. */
    jump: z.boolean().optional(),
  })
  .strict();
export type Effect = z.infer<typeof effectSchema>;

const edgeSchema = z.object({ how: z.enum(['fade', 'pop']), len: ticks }).strict();
/** The point of a sticker that follows its path: a corner, or the middle. */
export const PINS = ['tl', 'tr', 'c', 'bl', 'br'] as const;
export type Pin = (typeof PINS)[number];
export const MAX_POINTS = 300;
/** As far beside where it sits as a path can go, in pictures. */
export const FAR_OFF = 4;
const off = z.number().min(-FAR_OFF).max(FAR_OFF);
const pathSchema = z
  .object({
    /**
     * When, and how far from where that point sits by itself, as a share of the
     * picture. So the path goes along when the sticker is put somewhere else.
     */
    points: z
      .array(z.tuple([ticks, off, off]))
      .min(1)
      .max(MAX_POINTS),
    pin: z.enum(PINS),
    /** 1 is as it was drawn, less is a smaller one. */
    by: share,
    /** At one speed, instead of as fast as the mouse went. */
    even: z.boolean().optional(),
    /** From the start again when it is done, instead of staying at the end. */
    again: z.boolean().optional(),
  })
  .strict();
export type Path = z.infer<typeof pathSchema>;
/** What a sticker or alert does by itself, all at once. */
const fxSchema = z
  .object({
    /** All the time, from 0 to 1. */
    pulse: share.optional(),
    wiggle: share.optional(),
    rotate: share.optional(),
    /** Comes in from a side, `way` is where it goes. */
    pan: z
      .object({ way: z.enum(['up', 'down', 'left', 'right']), by: share })
      .strict()
      .optional(),
    /** Is put down like a piece of paper. */
    scrap: share.optional(),
    path: pathSchema.optional(),
    /** `swings`: back and forth, instead of once over its whole length. */
    zoom: z
      .object({ way: z.enum(['in', 'out']), by: strength, swings: z.boolean().optional() })
      .strict()
      .optional(),
    move: z
      .object({
        way: z.enum(['up', 'down', 'left', 'right']),
        /** How far, as a share of the picture. */
        by: share,
        swings: z.boolean().optional(),
      })
      .strict()
      .optional(),
    shake: share.optional(),
    /** How it appears and disappears, and how long that takes. */
    enter: edgeSchema.optional(),
    leave: edgeSchema.optional(),
  })
  .strict();
export type Fx = z.infer<typeof fxSchema>;

/** The filters in look.ts. */
const filterSchema = z.enum([
  'bw',
  'noir',
  'sepia',
  'vintage',
  'faded',
  'vivid',
  'warm',
  'cool',
  'swamp',
  'night',
  'pink',
  'negative',
]);
const shift = z.number().min(-1).max(1);
/** How something looks. What is left out is as it was. */
const lookSchema = z
  .object({
    filter: filterSchema.optional(),
    /** How much of the filter; left out is all of it. */
    by: share.optional(),
    light: shift.optional(),
    contrast: shift.optional(),
    colour: shift.optional(),
    warm: shift.optional(),
    blur: share.optional(),
    /** How dark its edges get. */
    edges: share.optional(),
  })
  .strict();
export type Look = z.infer<typeof lookSchema>;

/**
 * For a piece that was cut off something with effects: how much of them came
 * before it, and how long they take in all. So a cut changes nothing.
 */
const spanSchema = z.object({ from: ticks, len: ticks.refine((n) => n >= 1) }).strict();
export type Span = z.infer<typeof spanSchema>;

const loopSchema = z.object({ from: ticks, len: ticks.refine((n) => n >= MIN_LEN) }).strict();

const clipSchema = z
  .object({
    id: idSchema,
    line: z.enum(LINES),
    /** Empty for an effect or a ready-made shape: those have no file. */
    asset: idSchema.or(z.literal('')),
    /** Where it starts on the timeline. */
    start: ticks,
    len: ticks.refine((n) => n >= 1),
    /** Where in the file it starts. */
    in: ticks,
    volume,
    muted: z.boolean(),
    /** Left out until it is moved: then it is in the middle. Only for what sits on the videos. */
    place: placeSchema.optional(),
    /** For a ready-made shape. */
    figure: figureSchema.optional(),
    /**
     * Its turn from the back to the front, below 0 behind the videos. Left out
     * until somebody changes the order: then it is in front, the newest first.
     */
    z: z.number().int().min(-MAX_CLIPS).max(MAX_CLIPS).optional(),
    /**
     * For a video on a line of its own: which one, counted up from the main
     * line, and below 0 under it. It sits on the picture like a sticker. Left
     * out on the main line.
     */
    over: z
      .number()
      .int()
      .min(-MAX_CLIPS)
      .max(MAX_CLIPS)
      .refine((n) => n !== 0)
      .optional(),
    /** For a video that starts over: the stretch of the file that it repeats. See loop.ts. */
    loop: loopSchema.optional(),
    /** It can't be moved, resized or turned on the picture. */
    locked: z.boolean().optional(),
    /** For a piece of video that has a layout of its own. */
    layouts: layoutsSchema.optional(),
    /** For what is on the Effects line. */
    effect: effectSchema.optional(),
    /** For a sticker or alert that has effects of its own. */
    fx: fxSchema.optional(),
    span: spanSchema.optional(),
    look: lookSchema.optional(),
    /** How solid it is, 1 when left out. A shape has this in its own looks. */
    see: share.optional(),
  })
  .strict()
  .refine(
    ({ line, asset, effect, figure, over }) =>
      (line === 'effect') === (effect !== undefined) &&
      (over === undefined || line === 'video') &&
      (figure === undefined || line === 'element') &&
      (asset === '') === (effect !== undefined || figure !== undefined),
    { message: 'Only an effect or a shape has no file.' },
  );

/** The short side of the finished video, and its frames per second. */
export const SIDES = [720, 1080, 1440, 2160] as const;
export const SPEEDS = [30, 60] as const;
const qualitySchema = z
  .object({
    side: z.union([z.literal(720), z.literal(1080), z.literal(1440), z.literal(2160)]),
    fps: z.union([z.literal(30), z.literal(60)]),
  })
  .strict();
export type Quality = z.infer<typeof qualitySchema>;
export const USUAL: Quality = { side: 1080, fps: 60 };

export const SHAPES = ['tall', 'wide', 'picture'] as const;
const pageFields = {
  /** Of a video, or a picture with a size of its own. */
  shape: z.enum(SHAPES),
  /** Of the picture. Stays when it becomes a video, for when it is a picture again. */
  size: canvasSchema.optional(),
  /** Left out until something else than the usual is chosen. */
  quality: qualitySchema.optional(),
  /** Where the videos show. Left out until one is chosen: the whole picture. */
  layouts: layoutsSchema.optional(),
  /** For files whose own background is taken away, by asset: every piece of one has the same. */
  keys: z
    .record(idSchema, keySchema)
    .refine((keys) => Object.keys(keys).length <= MAX_CLIPS)
    .optional(),
  clips: z.array(clipSchema).max(MAX_CLIPS),
  levels: z
    .object({ video: levelSchema, alert: levelSchema, audio: levelSchema, sound: levelSchema })
    .strict(),
};
const pageSchema = z.object(pageFields).strict();
/** A canvas with its own timeline. The open one is the project itself. */
export type Page = z.infer<typeof pageSchema>;
export const MAX_PAGES = 50;
export const docSchema = z
  .object({
    v: z.literal(1),
    ...pageFields,
    /** The other pages, in their order. See pages.ts. */
    pages: z
      .array(pageSchema)
      .min(1)
      .max(MAX_PAGES - 1)
      .optional(),
    /** How many of them come before the open one. */
    page: z
      .number()
      .int()
      .min(0)
      .max(MAX_PAGES - 1)
      .optional(),
  })
  .strict()
  .refine(
    (doc) =>
      [doc, ...(doc.pages ?? [])].every(
        ({ clips }) => new Set(clips.map((clip) => clip.id)).size === clips.length,
      ),
    { message: 'Two clips have the same id.' },
  )
  .refine(
    (doc) => [doc, ...(doc.pages ?? [])].every(({ shape, size }) => shape !== 'picture' || size),
    { message: 'A picture needs a size.' },
  )
  .refine(
    (doc) =>
      (doc.pages ?? []).reduce((sum, { clips }) => sum + clips.length, doc.clips.length) <=
      MAX_CLIPS,
    { message: 'Too many pieces.' },
  );

/** What is on all pages together. */
export const everyClip = (doc: Pick<Doc, 'clips' | 'pages'>): Clip[] =>
  doc.pages ? [...doc.clips, ...doc.pages.flatMap((page) => page.clips)] : doc.clips;

export type Clip = z.infer<typeof clipSchema>;
export type Level = z.infer<typeof levelSchema>;
export type Doc = z.infer<typeof docSchema>;

const level = (): Level => ({ volume: 1, muted: false });

export const blankDoc = (): Doc => ({
  v: 1,
  shape: 'tall',
  clips: [],
  levels: { video: level(), alert: level(), audio: level(), sound: level() },
});

export const SIZE = { tall: { w: 1080, h: 1920 }, wide: { w: 1920, h: 1080 } } as const;
/** What everything is placed on: a video, or a picture of that size. */
export type VideoShape = keyof typeof SIZE;
export type Frame = VideoShape | Canvas;
export const boxIn = (frame: Frame): Canvas => (typeof frame === 'string' ? SIZE[frame] : frame);
export const frameOf = (doc: Pick<Doc, 'shape' | 'size'>): Frame =>
  doc.shape === 'picture' ? (doc.size ?? SIZE.wide) : doc.shape;
export const canvasOf = (doc: Pick<Doc, 'shape' | 'size'>): Canvas => boxIn(frameOf(doc));
/** What is made for a video is this much smaller or bigger on it. */
export const unitOf = (frame: Frame): number => {
  const { w, h } = boxIn(frame);
  return Math.min(w, h) / 1080;
};

/** What the browser found out about a file when it was imported. */
export const ASSET_NAME_MAX = 160;

export const metaSchema = z
  .object({
    /** In seconds; 0 for a picture. */
    duration: z
      .number()
      .min(0)
      .max(24 * 60 * 60),
    width: z.number().int().min(0).max(16_384),
    height: z.number().int().min(0).max(16_384),
    sound: z.boolean(),
    /** Whether a picture moves. Left out for what was imported before this was kept. */
    moves: z.boolean().optional(),
    /** The part of the file that was asked for, in seconds: it goes on the timeline cut to this. */
    pick: z
      .object({ from: z.number().min(0), length: z.number().positive() })
      .strict()
      .optional(),
    /** What the file was called before it was renamed: how it is known when it is imported again. */
    file: z.string().max(ASSET_NAME_MAX).optional(),
  })
  .strict();
export type Meta = z.infer<typeof metaSchema>;

/** A file the server keeps: a whole asset, or a piece of one that is too big to save whole. */
export interface Stored {
  id: string;
  /** Which stretch of the recording (PART_SECONDS each); -1 for a whole file. */
  cell: number;
  /** The recording's time, in seconds, at which this piece's own time 0 is. */
  from: number;
  size: number;
  /** Bytes the server has; it is complete at `size`. */
  received: number;
}

export interface Asset {
  id: string;
  kind: Kind;
  name: string;
  size: number;
  meta: Meta;
  /** `parts`: the original stays on the PC, only the pieces in use are saved. */
  stored: 'whole' | 'parts';
  files: Stored[];
  /** The past stream it came from. */
  vod: VodLink | null;
}

/** The tabs that keep things in collections. */
export const SHELVES = ['elements', 'audios', 'layout'] as const;
export type Shelf = (typeof SHELVES)[number];
/** What kind of file they hold. The Layout tab holds no files, but saved layouts. */
export const SHELF_KIND = { elements: 'image', audios: 'audio' } as const satisfies Partial<
  Record<Shelf, Kind>
>;
export type FileShelf = keyof typeof SHELF_KIND;

/** A layout somebody made, to use again. */
export interface SavedLayout {
  id: string;
  name: string;
  shape: Doc['shape'];
  layout: Layout;
  /** New projects start with it. At most one is. */
  main: boolean;
}
export const LAYOUT_NAME_MAX = 40;
export const LAYOUTS_MAX = 200;

/** Things from one tab that belong together. They stay in the tab too. */
export interface Collection {
  id: string;
  tab: Shelf;
  name: string;
  items: string[];
}
export const COLLECTION_NAME_MAX = 40;
export const COLLECTIONS_MAX = 200;
export const COLLECTION_ITEMS_MAX = 2000;

/** A past stream on Twitch. */
export interface Vod {
  id: string;
  title: string;
  /** When it was streamed. */
  at: string;
  seconds: number;
  thumb: string | null;
}

/** What is kept of a past stream, for when Twitch has deleted it. */
export interface VodLink {
  id: string;
  title: string;
  at: string;
  /** Where in the stream it begins, in seconds; null for the whole stream. */
  from: number | null;
}

/** How much of a past stream can be brought in at a time, in seconds and bytes. */
export const TAKE_MIN = 1;
export const TAKE_MAX = 30 * 60;
export const TAKE_MAX_BYTES = 3 * 1024 ** 3;

/** The editor's side of the Twitch connection. */
export interface Twitch {
  /**
   * on: connected. off: disconnected in the editor only. none: the channel
   * was never connected. lost: Twitch doesn't take the connection any more.
   * setup: the dashboard has no channel, or no Twitch app, to connect.
   */
  state: 'on' | 'off' | 'none' | 'lost' | 'setup';
  name: string | null;
  /** The channel's name in addresses. */
  login: string | null;
}

/** A part of a past stream on its way in. */
export interface PartImport {
  id: string;
  /** `from`: where the part that was picked begins. The file begins a little earlier. */
  vod: VodLink;
  length: number;
  title: string;
  /** waiting: for its turn. */
  state: 'waiting' | 'saving' | 'done' | 'failed';
  /** While saving: how much is here, 0 to 1. */
  done: number;
  /** What went wrong, or what is good to know. */
  message: string | null;
  /** When it is done. */
  asset: Asset | null;
}

export const WHOLE = -1;
export const isComplete = (file: Pick<Stored, 'size' | 'received'>): boolean =>
  file.received >= file.size;

export interface Project {
  id: string;
  name: string;
  /** Goes up by one with every save. */
  rev: number;
  doc: Doc;
  updatedAt: string;
}

export interface ProjectRow {
  id: string;
  name: string;
  updatedAt: string;
  exportedAt: string | null;
  /** The address of a small picture of it. */
  picture: string | null;
}

/** Everything the editor needs when it opens. */
export interface Library {
  projects: ProjectRow[];
  assets: Asset[];
  /** Oldest first. */
  collections: Collection[];
  /** Oldest first. */
  layouts: SavedLayout[];
  /** Past streams that projects have pieces of. */
  edited: string[];
  /** Parts of past streams that are still coming in, or didn't. */
  imports: PartImport[];
  /** Bytes the editor's files take, and how many they may. */
  used: number;
  limit: number;
}

export const PROJECT_NAME_MAX = 80;
/** Files up to this size are saved whole; of bigger ones, only the pieces in use. */
export const WHOLE_MAX_BYTES = 1024 ** 3;
export const PART_SECONDS = 30;
/** One upload request. Cloudflare lets at most 100 MB through. */
export const CHUNK_BYTES = 16 * 1024 ** 2;

const plain = (value: unknown) =>
  JSON.stringify(value, (_, v: unknown) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([x], [y]) => (x < y ? -1 : 1)))
      : v,
  );
/** The database hands the parts of a project back in another order; this looks past that. */
export const sameDoc = (a: unknown, b: unknown): boolean => plain(a) === plain(b);

/** A short mark of a project's name and content: the same for the same, however it was written down. */
export function markOf(name: string, doc: Doc): string {
  const box = ({ x, y, w, h }: Rect) => [x, y, w, h];
  const layouts = (of: Doc['layouts']) =>
    (['tall', 'wide', ...(of?.picture ? (['picture'] as const) : [])] as const).map((shape) => {
      const layout = of?.[shape];
      return layout
        ? [
            layout.areas.map((area) => [area.of, area.round ?? null, ...box(area)]),
            PARTS.map((part) => box(layout.cuts[part])),
            ...(layout.blur ? ['blur'] : []),
            ...(layout.clear ? ['clear'] : []),
            ...(layout.colour ? [layout.colour] : []),
          ]
        : 0;
    });
  const text = JSON.stringify([
    name,
    doc.shape,
    ...(doc.layouts ? [layouts(doc.layouts)] : []),
    doc.quality && [doc.quality.side, doc.quality.fps],
    HEARD.map((line) => [doc.levels[line].volume, doc.levels[line].muted]),
    doc.clips.map((c) => [
      ...[c.id, c.line, c.asset, c.start, c.len, c.in, c.volume, c.muted],
      ...(c.place ? [c.place.x, c.place.y, c.place.w, c.place.turn] : []),
      ...(c.layouts ? [layouts(c.layouts)] : []),
      ...(c.effect || c.fx ? [plain([c.effect, c.fx, c.span])] : []),
      ...(c.figure ? [plain([c.figure, c.place?.h])] : []),
      ...(c.z !== undefined || c.locked ? [plain([c.z, c.locked])] : []),
      ...(c.over !== undefined ? [`over ${c.over}`] : []),
      ...(c.loop ? [`loop ${c.loop.from} ${c.loop.len}`] : []),
      ...(c.look || c.see !== undefined || (c.place?.h !== undefined && !c.figure)
        ? [plain([c.look, c.see, c.place?.h])]
        : []),
    ]),
    ...(doc.size ? [[doc.size.w, doc.size.h]] : []),
    ...(doc.pages
      ? [[doc.page ?? 0, ...doc.pages.map((page) => markOf('', { v: 1, ...page }))]]
      : []),
    ...(doc.keys ? [plain(doc.keys)] : []),
  ]);
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    a = Math.imul(a ^ text.charCodeAt(i), 2654435761);
    b = Math.imul(b ^ text.charCodeAt(i), 1597334677);
  }
  return `${(a >>> 0).toString(36)}-${(b >>> 0).toString(36)}-${text.length}`;
}

export const newId = (): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(12)), (n) => (n % 36).toString(36)).join('');

/** The file's length in whole ticks. A picture has no end of its own. */
export const lengthOf = (asset: Pick<Asset, 'kind' | 'meta'>): number =>
  asset.kind === 'image' ? MAX_TICKS : Math.max(1, Math.floor(asset.meta.duration * TICKS + 0.01));

export const endOf = (clip: Pick<Clip, 'start' | 'len'>): number => clip.start + clip.len;
/** Where everything on the timeline ends. */
export const lastEnd = (doc: Pick<Doc, 'clips'>): number =>
  doc.clips.reduce((end, clip) => Math.max(end, endOf(clip)), 0);
/** Where the finished video ends. An effect that goes on after everything else doesn't make it longer. */
export const docEnd = (doc: Pick<Doc, 'clips'>): number =>
  doc.clips.reduce((end, clip) => (clip.line === 'effect' ? end : Math.max(end, endOf(clip))), 0);
export const lineClips = (doc: Doc, line: Line): Clip[] =>
  doc.clips.filter((clip) => clip.line === line).sort((a, b) => a.start - b.start);
/** Whether it is on the main video line: those follow each other, and the layout is for them. */
export const isMain = (clip: Pick<Clip, 'line' | 'over'>): boolean =>
  clip.line === 'video' && clip.over === undefined;
export const mainClips = (doc: Doc): Clip[] => lineClips(doc, 'video').filter(isMain);

/** How loud a clip ends up in the video: its own volume times its line's. */
export function gainOf(doc: Doc, clip: Clip): number {
  if (!isHeard(clip.line)) return 0;
  const line = doc.levels[clip.line];
  return clip.muted || line.muted ? 0 : clip.volume * line.volume;
}

export const clock = (at: number, exact = false): string => {
  const whole = Math.max(0, Math.floor(at / TICKS));
  const h = Math.floor(whole / 3600);
  const m = Math.floor(whole / 60) % 60;
  const two = (n: number) => String(n).padStart(2, '0');
  const base = h ? `${h}:${two(m)}:${two(whole % 60)}` : `${m}:${two(whole % 60)}`;
  return exact ? `${base}.${Math.floor(((at % TICKS) / TICKS) * 10)}` : base;
};
