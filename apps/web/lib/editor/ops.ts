import { canPlace, hasTurn, stacked } from './draw';
import { spanOf } from './effects';
import { inAt, once, pieceOf, withSpan } from './loop';
import {
  endOf,
  isMain,
  lineClips,
  mainClips,
  MAX_EFFECT,
  MAX_TICKS,
  MAX_VOLUME,
  MAX_WIDTH,
  MIN_LEN,
  sameDoc,
  USUAL,
  type Clip,
  type Doc,
  type Effect,
  type FigureLook,
  type Look,
  type Fx,
  type Heard,
  type Level,
  type Line,
  type Place,
  type Quality,
} from './model';

/**
 * Everything that can be done to a project. Each takes a project and gives a
 * new one back; when nothing changes it gives the same one back, so callers
 * can tell. Videos on the main line follow each other and never overlap.
 * Everything else goes exactly where it is put, also over or under something on
 * the same line; videos over the main ones get another line for that.
 */

const byId = (doc: Doc, id: string) => doc.clips.find((clip) => clip.id === id);

function withStarts(doc: Doc, starts: ReadonlyMap<string, number>): Doc {
  if (![...starts].some(([id, start]) => byId(doc, id)?.start !== start)) return doc;
  return {
    ...doc,
    clips: doc.clips.map((clip) => {
      const start = starts.get(clip.id);
      return start === undefined || start === clip.start ? clip : { ...clip, start };
    }),
  };
}

export function patchClip(
  doc: Doc,
  id: string,
  patch: Partial<Pick<Clip, 'volume' | 'muted'>>,
): Doc {
  const clip = byId(doc, id);
  if (!clip) return doc;
  const next = { ...clip, ...patch };
  next.volume = Math.min(MAX_VOLUME, Math.max(0, next.volume));
  if (next.volume === clip.volume && next.muted === clip.muted) return doc;
  return { ...doc, clips: doc.clips.map((each) => (each === clip ? next : each)) };
}

const round = (n: number, by: number) => Math.round(n * by) / by;
const within = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

/** Puts a sticker somewhere on the picture, unless it is locked. Its middle stays on it, so it can't get lost. */
export function setPlace(doc: Doc, id: string, to: Place): Doc {
  const clip = byId(doc, id);
  if (!clip || clip.locked || !Object.values(to).every(Number.isFinite)) return doc;
  const turn = ((((to.turn + 180) % 360) + 360) % 360) - 180;
  const place: Place = {
    x: round(within(to.x, 0, 1), 10_000),
    y: round(within(to.y, 0, 1), 10_000),
    w: round(within(to.w, 1, MAX_WIDTH), 10),
    ...(to.h !== undefined && { h: round(within(to.h, 1, MAX_WIDTH), 10) }),
    turn: round(turn, 10),
  };
  const was = clip.place;
  if (was && (['x', 'y', 'w', 'h', 'turn'] as const).every((key) => was[key] === place[key]))
    return doc;
  return { ...doc, clips: doc.clips.map((each) => (each === clip ? { ...clip, place } : each)) };
}

/** Changes how shapes look; `undefined` takes something away. */
export function setFigure(
  doc: Doc,
  ids: readonly string[],
  patch: Partial<FigureLook> | ((look: FigureLook) => Partial<FigureLook>),
): Doc {
  const clips = doc.clips.map((clip) => {
    if (!clip.figure || !ids.includes(clip.id)) return clip;
    const left = Object.entries({
      ...clip.figure,
      ...(typeof patch === 'function' ? patch(clip.figure) : patch),
    }).filter(([, v]) => v !== undefined);
    const figure = Object.fromEntries(left) as FigureLook;
    return sameDoc(figure, clip.figure) ? clip : { ...clip, figure };
  });
  return clips.some((clip, i) => clip !== doc.clips[i]) ? { ...doc, clips } : doc;
}

/** Whether something can be seen of this kind of thing, and so can get another look. */
const isSeen = (clip: Clip) => clip.line === 'video' || canPlace(clip);
const patched = (doc: Doc, ids: readonly string[], change: (clip: Clip) => Clip): Doc => {
  const clips = doc.clips.map((clip) => {
    if (!ids.includes(clip.id) || !isSeen(clip)) return clip;
    const to = change(clip);
    return sameDoc(to, clip) ? clip : to;
  });
  return clips.some((clip, i) => clip !== doc.clips[i]) ? { ...doc, clips } : doc;
};
/** Changes how they look; `undefined` or 0 takes something away. */
export const setLook = (doc: Doc, ids: readonly string[], patch: Partial<Look>): Doc =>
  patched(doc, ids, (clip) => {
    const { look, ...rest } = clip;
    const next = { ...look, ...patch };
    const left = Object.entries(next).filter(
      ([name, value]) =>
        value !== undefined && (name === 'by' ? next.filter && value !== 1 : value !== 0),
    );
    return left.length ? { ...rest, look: Object.fromEntries(left) as Look } : rest;
  });
/** How solid they are, from 0 to 1. */
export const setSee = (doc: Doc, ids: readonly string[], see: number): Doc =>
  patched(doc, ids, (clip) => {
    const to = round(within(see, 0, 1), 100);
    if (clip.figure) {
      const { see: _, ...figure } = clip.figure;
      return { ...clip, figure: to < 1 ? { ...figure, see: to } : figure };
    }
    const { see: _, ...rest } = clip;
    return to < 1 ? { ...rest, see: to } : rest;
  });

/** Locked, they stay where they are on the picture until they are unlocked. */
export function setLocked(doc: Doc, ids: readonly string[], on: boolean): Doc {
  const clips = doc.clips.map((clip) => {
    if (!ids.includes(clip.id) || !canPlace(clip) || Boolean(clip.locked) === on) return clip;
    const { locked: _, ...rest } = clip;
    return on ? { ...rest, locked: true } : rest;
  });
  return clips.some((clip, i) => clip !== doc.clips[i]) ? { ...doc, clips } : doc;
}

/** One step, or all the way. */
export const WAYS = ['front', 'forward', 'back', 'behind'] as const;
export type Way = (typeof WAYS)[number];
const meets = (a: Clip, b: Clip) => a.start < endOf(b) && endOf(a) > b.start;

/**
 * Brings stickers and alerts to the front or puts them at the back, which is
 * behind the videos too. One step is past the next thing that is there at the
 * same time: past something else nothing would be seen to change. `shows`:
 * whether there is anything to see of it, for an alert can be only a sound.
 */
export function arrange(
  doc: Doc,
  ids: readonly string[],
  way: Way,
  shows: (clip: Clip) => boolean = () => true,
): Doc {
  const lifted = doc.clips.filter((clip) => clip.over !== undefined && ids.includes(clip.id));
  if (lifted.length) {
    const rest = ids.filter((id) => !lifted.some((clip) => clip.id === id));
    return arrange(arrangeRows(doc, lifted, way), rest, way, shows);
  }
  const was = stacked(doc.clips.filter((clip) => hasTurn(clip) && shows(clip)));
  const moves = (clip: Clip) => ids.includes(clip.id);
  if (!was.some(moves)) return doc;
  const videos = lineClips(doc, 'video');
  // The videos are one thing in between, for they all have the same place.
  const VIDEOS = 'videos';
  type One = Clip | typeof VIDEOS;
  const behind = was.filter((clip) => (clip.z ?? 1) < 0);
  const list: One[] = [...behind, VIDEOS, ...was.slice(behind.length)];
  const before = list.slice();
  const isOne = (one: One): one is Clip => one !== VIDEOS;
  const going = list.filter(isOne).filter(moves);
  if (way === 'front' || way === 'behind') {
    const rest = list.filter((one) => !isOne(one) || !moves(one));
    list.splice(0, list.length, ...(way === 'front' ? [...rest, ...going] : [...going, ...rest]));
  } else {
    const step = way === 'forward' ? 1 : -1;
    // The one that goes first is first, so they don't trip over each other.
    for (const clip of way === 'forward' ? going.reverse() : going) {
      const from = list.indexOf(clip);
      let to = from + step;
      for (; to >= 0 && to < list.length; to += step) {
        const one = list[to]!;
        if (isOne(one) ? meets(one, clip) : videos.some((video) => meets(video, clip))) break;
      }
      const next = list[to];
      // Selected things that are beside each other stay in their order.
      if (next === undefined || (isOne(next) && moves(next))) continue;
      list.splice(from, 1);
      list.splice(to, 0, clip);
    }
  }
  if (list.every((one, i) => one === before[i])) return doc;
  const middle = list.indexOf(VIDEOS);
  const turns = new Map(list.map((one, i) => [isOne(one) ? one.id : '', i - middle]));
  return {
    ...doc,
    clips: doc.clips.map((clip) => {
      const z = turns.get(clip.id);
      return z === undefined ? clip : { ...clip, z };
    }),
  };
}

/** The same for videos on lines of their own: they go to another line, also past the main one. */
function arrangeRows(doc: Doc, clips: readonly Clip[], way: Way): Doc {
  const up = way === 'front' || way === 'forward';
  const { rows: first } = rowsOf(doc, 'video');
  // The one that goes first is first, so they don't trip over each other. All
  // the way, the last one to go ends up furthest.
  const order = [...clips].sort((a, b) => first.get(a.id)! - first.get(b.id)!);
  if (way === 'forward' || way === 'behind') order.reverse();
  const ids = new Set(clips.map((clip) => clip.id));
  const gone: Clip[] = [];
  return order.reduce((next, clip) => {
    const { rows, count, below } = rowsOf(next, 'video');
    const row = rows.get(clip.id)!;
    const past = next.clips.filter(
      (each) =>
        each.line === 'video' &&
        !ids.has(each.id) &&
        meets(each, clip) &&
        (up ? rows.get(each.id)! > row : rows.get(each.id)! < row),
    );
    // All the way, those that go stay in their order.
    const first = way === 'front' || way === 'behind';
    if (!past.length && !(first && gone.some((each) => meets(each, clip)))) return next;
    gone.push(clip);
    const near = past.map((each) => rows.get(each.id)!);
    const [over, under] = [Math.min(...near), Math.max(...near)];
    const to = {
      front: count,
      // Lines are pushed away from the main one, so a new one takes the place of the nearest.
      forward: over >= 0 ? over + 1 : over,
      back: under > 0 ? under : under - 1,
      behind: -below - 1,
    }[way];
    return withRows(next, clip, rows, to, true);
  }, doc);
}

/**
 * Puts a video on another line than the main one. `fresh`: on a new one there,
 * and those from there on go a line further from the main one.
 */
function withRows(
  doc: Doc,
  clip: Clip,
  rows: ReadonlyMap<string, number>,
  row: number,
  fresh: boolean,
): Doc {
  return {
    ...doc,
    clips: doc.clips.map((each) => {
      if (each.id === clip.id) return { ...clip, over: row };
      if (each.over === undefined) return each;
      const now = rows.get(each.id)!;
      const pushed = fresh && (row > 0 ? now >= row : now <= row);
      const over = pushed ? now + Math.sign(row) : now;
      return over === each.over ? each : { ...each, over };
    }),
  };
}

export function patchLevel(doc: Doc, line: Heard, patch: Partial<Level>): Doc {
  const was = doc.levels[line];
  const next = { ...was, ...patch };
  next.volume = Math.min(MAX_VOLUME, Math.max(0, next.volume));
  if (next.volume === was.volume && next.muted === was.muted) return doc;
  return { ...doc, levels: { ...doc.levels, [line]: next } };
}

export const setQuality = (doc: Doc, quality: Quality): Doc => {
  const was = doc.quality ?? USUAL;
  return was.side === quality.side && was.fps === quality.fps ? doc : { ...doc, quality };
};

/** Changes effects on the videos. A shake is never stronger than 1, a zoom never more than MAX_EFFECT. */
export function setEffect(doc: Doc, ids: readonly string[], patch: Partial<Effect>): Doc {
  const clips = doc.clips.map((clip) => {
    if (!clip.effect || !ids.includes(clip.id)) return clip;
    const next: Effect = { ...clip.effect, ...patch };
    next.by = round(within(next.by, 0, next.kind === 'shake' ? 1 : MAX_EFFECT), 1000);
    if (next.to) {
      next.to = { x: round(within(next.to.x, 0, 1), 1e4), y: round(within(next.to.y, 0, 1), 1e4) };
    }
    if (!next.jump) delete next.jump;
    return sameDoc(next, clip.effect) ? clip : { ...clip, effect: next };
  });
  return clips.some((clip, i) => clip !== doc.clips[i]) ? { ...doc, clips } : doc;
}

/**
 * Gives stickers and alerts effects of their own; `undefined` takes one away.
 * On a piece that was cut off, one that is `chosen` for it has to show on that
 * piece: its effects begin or end there then, without what the cut side had.
 */
export function setFx(doc: Doc, ids: readonly string[], patch: Partial<Fx>, chosen = false): Doc {
  const clips = doc.clips.map((clip) => {
    if (!ids.includes(clip.id) || !canPlace(clip)) return clip;
    const next: Partial<Fx> = { ...clip.fx, ...patch };
    let { from, len } = spanOf(clip);
    if (chosen && clip.span) {
      const all = (patch.zoom && !clip.fx?.zoom) || (patch.move && !clip.fx?.move);
      if (from > 0 && (all || patch.enter || patch.pan || patch.scrap || patch.path)) {
        len -= from;
        from = 0;
        for (const begins of ['enter', 'pan', 'scrap', 'path'] as const) {
          Object.assign(next, { [begins]: patch[begins] });
        }
      }
      if (from + clip.len < len && (all || patch.leave)) {
        len = from + clip.len;
        next.leave = patch.leave;
      }
    }
    const left = Object.entries(next).filter(([, value]) => value !== undefined);
    const { fx: _, span: __, ...rest } = clip;
    const to = left.length
      ? withSpan({ ...rest, fx: Object.fromEntries(left) as Fx }, from, len)
      : rest;
    return sameDoc(to, clip) ? clip : to;
  });
  return clips.some((clip, i) => clip !== doc.clips[i]) ? { ...doc, clips } : doc;
}

/** After an end was dragged. An end where its effects begin or end takes that along. */
function stretched(was: Clip, now: Clip): Clip {
  const span = spanOf(was);
  const by = now.start - was.start;
  let from = span.from + by;
  let { len } = span;
  if (span.from === 0 || from < 0) {
    len -= from;
    from = 0;
  }
  const end = from + now.len;
  if (span.from + was.len >= span.len || end > len) len = end;
  return withSpan(now, from, len);
}

/** Whether a cut at `at` leaves two pieces that can still be grabbed. */
export const canSplit = (clip: Clip, at: number): boolean =>
  at - clip.start >= MIN_LEN && endOf(clip) - at >= MIN_LEN;

/** Cuts a clip in two. Both play on exactly as before; the second gets `newId`. */
export function split(doc: Doc, id: string, at: number, newId: string): Doc {
  const clip = byId(doc, id);
  if (!clip || !canSplit(clip, at)) return doc;
  const first = at - clip.start;
  return {
    ...doc,
    clips: doc.clips.flatMap((each) =>
      each === clip
        ? [pieceOf(clip, 0, first), { ...pieceOf(clip, first, clip.len - first), id: newId }]
        : [each],
    ),
  };
}

/** What can be in its way on its line, itself included. Only videos stop each other. */
function besides(doc: Doc, clip: Clip): Clip[] {
  if (clip.line !== 'video') return [clip];
  if (isMain(clip)) return mainClips(doc);
  const { rows } = rowsOf(doc, 'video');
  return lineClips(doc, 'video').filter((each) => rows.get(each.id) === rows.get(clip.id));
}

/**
 * Drags one end of a clip to `at`. It stops at the video beside it, at the end
 * of what the file has (`fileLen`), and before it gets too short to grab. With
 * `loops` the file starts over at its end instead, from where the clip began.
 */
export function trim(
  doc: Doc,
  id: string,
  edge: 'start' | 'end',
  at: number,
  fileLen: number,
  loops = false,
): Doc {
  const clip = byId(doc, id);
  if (!clip) return doc;
  const left = fileLen - clip.in;
  const loop = clip.loop ?? (loops && left >= MIN_LEN ? { from: clip.in, len: left } : null);
  const line = besides(doc, clip);
  const index = line.indexOf(clip);
  const end = endOf(clip);
  let next: Clip;
  if (edge === 'end') {
    const wall = line[index + 1]?.start ?? MAX_TICKS;
    const last = loop ? wall : Math.min(wall, clip.start + Math.max(1, left));
    const to = Math.max(Math.min(clip.start + MIN_LEN, last), Math.min(at, last));
    next = { ...clip, len: to - clip.start, ...(loop && { loop }) };
  } else {
    const before = line[index - 1];
    // A picture has no beginning to run out of.
    const endless = fileLen >= MAX_TICKS || clip.loop !== undefined;
    const room = endless ? clip.start : clip.in;
    const first = Math.max(before ? endOf(before) : 0, clip.start - room);
    const to = Math.min(Math.max(first, end - MIN_LEN), Math.max(at, first));
    const by = to - clip.start;
    next = {
      ...clip,
      start: to,
      len: end - to,
      in: fileLen >= MAX_TICKS ? clip.in : inAt(clip, by),
    };
  }
  if (next.start === clip.start && next.len === clip.len) return doc;
  const to = once(stretched(clip, next));
  return { ...doc, clips: doc.clips.map((each) => (each === clip ? to : each)) };
}

/** Pushes `after` right, one by one, only as far as it takes to be clear of `from`. */
function push(after: readonly Clip[], from: number, starts: Map<string, number>): void {
  let clear = from;
  for (const clip of after) {
    if (clip.start >= clear) break;
    starts.set(clip.id, clear);
    clear += clip.len;
  }
}

/**
 * Puts a clip somewhere else on its line. A video dropped over another goes
 * before or after it (whichever half it is over) and later ones make room; they
 * swap places without leaving a hole behind.
 */
export function move(doc: Doc, id: string, to: number): Doc {
  const clip = byId(doc, id);
  if (!clip) return doc;
  const want = Math.min(MAX_TICKS - clip.len, Math.max(0, Math.round(to)));
  if (clip.over !== undefined) {
    return toRow(doc, id, rowsOf(doc, 'video').rows.get(id)!, want, '');
  }
  if (clip.line !== 'video') return withStarts(doc, new Map([[id, want]]));
  const line = mainClips(doc);
  const others = line.filter((each) => each !== clip);
  // It passes another clip once the side that goes first is past that one's
  // middle, so a long clip can also get in front of a short one.
  const index = others.filter((each) => {
    const middle = each.start + each.len / 2;
    return each.start < clip.start ? middle <= want : middle < want + clip.len;
  }).length;
  const starts = new Map<string, number>();

  if (index !== line.indexOf(clip)) {
    // Take it out and let the rest close up, then open a space of its size.
    const from = line.indexOf(clip);
    const closed = others.map((each, i) => (i >= from ? each.start - clip.len : each.start));
    const before = others[index - 1];
    const start = before ? (closed[index - 1] ?? 0) + before.len : 0;
    others.forEach((each, i) =>
      starts.set(each.id, (closed[i] ?? 0) + (i >= index ? clip.len : 0)),
    );
    starts.set(clip.id, start);
    return withStarts(doc, starts);
  }

  const before = others[index - 1];
  const start = Math.max(want, before ? endOf(before) : 0);
  starts.set(clip.id, start);
  push(others.slice(index), start + clip.len, starts);
  return withStarts(doc, starts);
}

/** Everything that starts at or after `at` moves by `by`. */
function shiftFrom(doc: Doc, at: number, by: number): Doc {
  return withStarts(
    doc,
    new Map(
      doc.clips
        .filter((clip) => clip.start >= at)
        .map((clip) => [clip.id, Math.max(0, clip.start + by)]),
    ),
  );
}

/**
 * Takes a clip away. When it was a video with more video after it, everything
 * later moves up, so a cut-out part leaves no hole and what was placed on the
 * rest stays with it.
 */
export function remove(doc: Doc, id: string): Doc {
  const clip = byId(doc, id);
  if (!clip) return doc;
  const rest = { ...doc, clips: doc.clips.filter((each) => each !== clip) };
  const more = rest.clips.some((each) => isMain(each) && each.start >= endOf(clip));
  return isMain(clip) && more ? shiftFrom(rest, endOf(clip), -clip.len) : rest;
}

/** The empty stretches between (and before) the videos on the main line. */
export function gaps(doc: Doc): { start: number; end: number }[] {
  const found: { start: number; end: number }[] = [];
  let at = 0;
  for (const clip of mainClips(doc)) {
    if (clip.start > at) found.push({ start: at, end: clip.start });
    at = endOf(clip);
  }
  return found;
}

export function closeGap(doc: Doc, start: number): Doc {
  const gap = gaps(doc).find((each) => each.start === start);
  return gap ? shiftFrom(doc, gap.end, gap.start - gap.end) : doc;
}

const isFree = (clips: readonly Clip[], start: number, len: number) =>
  clips.every((clip) => endOf(clip) <= start || clip.start >= start + len);

/**
 * Puts a new clip on its line at `at`. A video that lands inside another one
 * goes in between: that one is cut there (its second half gets `cutId`) and
 * everything later moves along. Anything else goes right there, in front of
 * what is on its line already.
 */
export function insert(doc: Doc, clip: Clip, at: number, cutId: string): Doc {
  const start = Math.max(0, Math.round(at));
  const line = mainClips(doc);
  if (!isMain(clip) || isFree(line, start, clip.len)) {
    return { ...doc, clips: [...doc.clips, { ...clip, start }] };
  }
  const under = line.find((each) => each.start < start && endOf(each) > start);
  let base = doc;
  let place = start;
  if (under) {
    if (canSplit(under, start)) base = split(doc, under.id, start, cutId);
    // Too close to an end to cut there: go before or after it.
    else place = start - under.start < MIN_LEN ? under.start : endOf(under);
  }
  base = shiftFrom(base, place, clip.len);
  return { ...base, clips: [...base.clips, { ...clip, start: place }] };
}

/**
 * Which row of its line each clip is shown on, 0 being the lowest. Clips that
 * play at the same time are on different rows, and the higher one is in front.
 * Of the videos, 0 is the main line, and `below` of them are under that, at -1
 * and further. They stay on the line they were put on, unless something is in
 * the way there; empty lines are left out.
 */
export function rowsOf(
  doc: Doc,
  line: Line,
): { rows: Map<string, number>; count: number; below: number } {
  const rows = new Map<string, number>();
  const all = doc.clips.filter((clip) => clip.line === line);
  const isSeenThere = line === 'element' || line === 'alert' || line === 'video';
  const clips = isSeenThere ? stacked(all) : all;
  /** From the main line on, so what is in the way pushes the next one further. */
  const place = (list: readonly Clip[], way: 1 | -1) => {
    const placed: Clip[] = [];
    for (const clip of list) {
      let row = Math.abs(clip.over ?? 0);
      for (const each of placed) {
        if (meets(each, clip)) row = Math.max(row, Math.abs(rows.get(each.id)!) + 1);
      }
      rows.set(clip.id, way * row);
      placed.push(clip);
    }
    if (line === 'video') {
      const used = [...new Set(placed.map((clip) => Math.abs(rows.get(clip.id)!)))];
      used.sort((a, b) => a - b);
      for (const { id } of placed) {
        rows.set(id, way * (used.indexOf(Math.abs(rows.get(id)!)) + 1));
      }
    }
  };
  for (const clip of clips) if (isMain(clip)) rows.set(clip.id, 0);
  const rest = clips.filter((clip) => !isMain(clip));
  place(
    rest.filter((clip) => (clip.over ?? 0) >= 0),
    1,
  );
  place(rest.filter((clip) => (clip.over ?? 0) < 0).reverse(), -1);
  return {
    rows,
    count: Math.max(0, ...rows.values()) + 1,
    below: Math.max(0, -Math.min(0, ...rows.values())),
  };
}

/**
 * Puts a video on one of the video lines, `row` counted from the main one and
 * below 0 under it: one past the last is a new line. When another video is in
 * the way there, it gets a new line right past that one. On the main line it
 * goes in between, as `insert` does.
 */
export function toRow(doc: Doc, id: string, row: number, at: number, cutId: string): Doc {
  const clip = byId(doc, id);
  if (!clip) return doc;
  if (row === 0) {
    if (isMain(clip)) return move(doc, id, at);
    // There its layout says where it is, and effects go on their own line.
    const { over: _, z: _z, place: _p, fx: _f, span: _s, locked: _l, ...rest } = clip;
    return insert(
      { ...doc, clips: doc.clips.filter((each) => each !== clip) },
      { ...rest, line: 'video' },
      at,
      cutId,
    );
  }
  const { rows, count, below } = rowsOf(doc, 'video');
  const start = within(Math.round(at), 0, MAX_TICKS - clip.len);
  const to = within(row, -below - 1, count);
  const { z: _, ...rest } = clip;
  const next: Clip = { ...rest, line: 'video', start };
  const taken = doc.clips.some(
    (each) => each !== clip && rows.get(each.id) === to && meets(each, next),
  );
  const moved = withRows(doc, next, rows, taken ? to + Math.sign(to) : to, taken);
  return sameDoc(moved.clips, doc.clips) ? doc : moved;
}

/** Which selected thing anything else goes along with: the video on the main line it begins on. */
const under = (videos: readonly Clip[], clip: Clip) =>
  videos.find((video) => video.start <= clip.start && clip.start < endOf(video));

/**
 * Puts copies in at `at`: the videos right after each other, and everything
 * else as it was to them. Gives back which clips the copies are, in the order of `clips`.
 */
export function insertAll(
  doc: Doc,
  clips: readonly Clip[],
  at: number,
  id: () => string,
): { doc: Doc; ids: string[] } {
  if (!clips.length) return { doc, ids: [] };
  const ids = new Map(clips.map((clip) => [clip.id, id()]));
  const videos = clips.filter(isMain).sort((a, b) => a.start - b.start);
  const starts = new Map<string, number>();
  let next = doc;
  let from = Math.max(0, Math.round(at));
  const [first] = videos;
  if (first) {
    // One long video makes the room, wherever that is; then they take its place.
    const len = videos.reduce((sum, clip) => sum + clip.len, 0);
    const block = id();
    next = insert(doc, { ...first, id: block, len }, from, id());
    from = byId(next, block)!.start;
    next = { ...next, clips: next.clips.filter((clip) => clip.id !== block) };
    let start = from;
    for (const clip of videos) {
      starts.set(clip.id, start);
      start += clip.len;
    }
  }
  const begin = first?.start ?? Math.min(...clips.map((clip) => clip.start));
  // From the back to the front, for the last one added is in front.
  const seen = stacked(clips);
  const order = [...seen, ...clips.filter((clip) => !seen.includes(clip))];
  // Once somebody changed the order the copies need their turns too, or an
  // alert among them would be in front again.
  const turns = new Map<string, number>();
  if (seen.some(({ z }) => z !== undefined && z > 0)) {
    const front = stacked(next.clips.filter((clip) => hasTurn(clip) && (clip.z ?? 1) > 0));
    front.forEach((clip, i) => turns.set(clip.id, i + 1));
    next = {
      ...next,
      clips: next.clips.map((clip) => {
        const z = turns.get(clip.id);
        return z === undefined ? clip : { ...clip, z };
      }),
    };
    turns.clear();
    seen
      .filter((clip) => hasTurn(clip) && (clip.z ?? 1) > 0)
      .forEach((clip, i) => turns.set(clip.id, front.length + i + 1));
  }
  const added = order.map(({ z: was, ...clip }) => {
    // What was behind the videos stays there; the rest comes to the front.
    const z = was !== undefined && was < 0 ? was : turns.get(clip.id);
    const video = under(videos, clip);
    const start = video
      ? starts.get(video.id)! + clip.start - video.start
      : from + clip.start - begin;
    return {
      ...clip,
      ...(z !== undefined && { z }),
      id: ids.get(clip.id)!,
      start: Math.max(0, start),
    };
  });
  return { doc: { ...next, clips: [...next.clips, ...added] }, ids: [...ids.values()] };
}

/**
 * Moves everything selected along with the one that is dragged. The videos stay
 * together (they come together when others were in between) and pass other
 * videos like one long one would; the rest stays where it was on them.
 */
export function moveAll(doc: Doc, ids: ReadonlySet<string>, id: string, to: number): Doc {
  const dragged = byId(doc, id);
  const picked = doc.clips.filter((clip) => ids.has(clip.id));
  if (!dragged || !ids.has(id) || picked.length < 2) return move(doc, id, to);
  const least = Math.min(...picked.map((clip) => clip.start));
  const by = Math.max(-least, Math.round(to) - dragged.start);
  const line = mainClips(doc);
  const videos = line.filter((clip) => ids.has(clip.id));
  const starts = new Map<string, number>();
  if (videos.length) {
    const anchor = videos.find((clip) => clip.id === id) ?? videos[0]!;
    const near = together(doc, line, videos, anchor);
    const [first] = videos;
    const start = byId(near, first!.id)!.start;
    const block = { ...first!, start, len: endOf(byId(near, videos.at(-1)!.id)!) - start };
    const rest = near.clips.filter((clip) => isMain(clip) && !ids.has(clip.id));
    const inner = byId(near, anchor.id)!.start - start;
    const moved = move({ ...near, clips: [...rest, block] }, block.id, anchor.start + by - inner);
    const went = byId(moved, block.id)!.start - start;
    for (const clip of rest) starts.set(clip.id, byId(moved, clip.id)!.start);
    for (const clip of videos) starts.set(clip.id, byId(near, clip.id)!.start + went);
  }
  for (const clip of picked) {
    if (isMain(clip)) continue;
    const video = under(videos, clip);
    const went = video ? starts.get(video.id)! - video.start : by;
    starts.set(clip.id, within(clip.start + went, 0, MAX_TICKS - clip.len));
  }
  return withStarts(doc, starts);
}

/** Puts the selected videos right after each other, around `anchor`. */
function together(doc: Doc, line: readonly Clip[], videos: readonly Clip[], anchor: Clip): Doc {
  const at = line.indexOf(videos[0]!);
  if (videos.every((clip, i) => line[at + i] === clip)) return doc;
  const others = line.filter((clip) => !videos.includes(clip));
  const index = others.filter((clip) => clip.start < anchor.start).length;
  const starts = new Map<string, number>();
  let end = 0;
  for (const clip of [...others.slice(0, index), ...videos, ...others.slice(index)]) {
    const before = line[line.indexOf(clip) - 1];
    const gap = videos.includes(clip) ? 0 : clip.start - (before ? endOf(before) : 0);
    starts.set(clip.id, end + gap);
    end += gap + clip.len;
  }
  return withStarts(doc, starts);
}

/**
 * The project from `from` to `to` as one of its own: everything that shows or
 * is heard there, exactly as it is there.
 */
export function partOf(doc: Doc, from: number, to: number): Doc {
  const clips = doc.clips.flatMap((clip) => {
    const start = Math.max(from, clip.start);
    const end = Math.min(to, endOf(clip));
    if (start >= end) return [];
    return [{ ...pieceOf(clip, start - clip.start, end - start), start: start - from }];
  });
  return { ...doc, clips };
}

/**
 * Everything from one clip to another: on their lines and on those in between,
 * as far as the two reach. `lines`: in the order they are on the screen.
 */
export function between(doc: Doc, from: string, to: string, lines: readonly Line[]): string[] {
  const two = doc.clips.filter((clip) => clip.id === from || clip.id === to);
  const rows = two.map((clip) => lines.indexOf(clip.line));
  const start = Math.min(...two.map((clip) => clip.start));
  const end = Math.max(...two.map(endOf));
  return doc.clips
    .filter((clip) => {
      const row = lines.indexOf(clip.line);
      return (
        row >= Math.min(...rows) &&
        row <= Math.max(...rows) &&
        clip.start < end &&
        endOf(clip) > start
      );
    })
    .map((clip) => clip.id);
}

/** Puts a new clip after everything on its line; a video on the main one. */
export function append(doc: Doc, clip: Clip): Doc {
  const last = (isMain(clip) ? mainClips(doc) : lineClips(doc, clip.line)).at(-1);
  return { ...doc, clips: [...doc.clips, { ...clip, start: last ? endOf(last) : 0 }] };
}

export const forgetAsset = (doc: Doc, asset: string): Doc =>
  doc.clips
    .filter((clip) => clip.asset === asset)
    .reduce((left, clip) => remove(left, clip.id), doc);

/** Puts a clip on another line. */
export function toLine(doc: Doc, id: string, line: Line, at: number, cutId: string): Doc {
  const clip = byId(doc, id);
  if (!clip || clip.line === line) return doc;
  if (line === 'video') return toRow(doc, id, 0, at, cutId);
  const { over: _, ...rest } = clip;
  return insert(
    { ...doc, clips: doc.clips.filter((each) => each !== clip) },
    { ...rest, line },
    at,
    cutId,
  );
}

/** What the scissors cut: what is selected and at the playhead, otherwise the video there. */
export function cutTargets(doc: Doc, picked: readonly string[], at: number): Clip[] {
  const chosen = doc.clips.filter((clip) => picked.includes(clip.id) && canSplit(clip, at));
  if (chosen.length) return chosen;
  const main = mainClips(doc).filter((clip) => canSplit(clip, at));
  return main.length ? main : lineClips(doc, 'video').filter((clip) => canSplit(clip, at));
}

/**
 * The nearest thing worth lining up with: the start, the playhead, or the edge
 * of another clip. `edges` are the dragged clip's own edges, from where it would go.
 */
export function snap(
  doc: Doc,
  id: string,
  edges: readonly number[],
  playhead: number,
  reach: number,
): number {
  let best = 0;
  let closest = reach + 1;
  const spots = [0, playhead];
  for (const clip of doc.clips) if (clip.id !== id) spots.push(clip.start, endOf(clip));
  for (const edge of edges) {
    for (const spot of spots) {
      const off = spot - edge;
      if (Math.abs(off) < closest) {
        closest = Math.abs(off);
        best = off;
      }
    }
  }
  return closest <= reach ? best : 0;
}

/** Whether two videos overlap on a line, or anything is out of range. For tests and checks. */
export function problems(doc: Doc): string[] {
  const found: string[] = [];
  for (const line of new Set<Line>(doc.clips.map((clip) => clip.line))) {
    let wall = 0;
    for (const clip of lineClips(doc, line)) {
      if (isMain(clip) && clip.start < wall) found.push(`${clip.id} overlaps on ${line}`);
      if (clip.len < 1 || clip.in < 0 || clip.start < 0) found.push(`${clip.id} is out of range`);
      if (![clip.start, clip.len, clip.in].every(Number.isInteger))
        found.push(`${clip.id} isn't whole`);
      if (isMain(clip)) wall = endOf(clip);
    }
  }
  return found;
}
