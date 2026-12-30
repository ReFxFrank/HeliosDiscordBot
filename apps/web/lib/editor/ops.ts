import {
  endOf,
  lineClips,
  MAX_TICKS,
  MAX_VOLUME,
  MIN_LEN,
  USUAL,
  type Clip,
  type Doc,
  type Heard,
  type Level,
  type Line,
  type Quality,
} from './model';

/**
 * Everything that can be done to a project. Each takes a project and gives a
 * new one back; when nothing changes it gives the same one back, so callers
 * can tell. Things on one line never overlap.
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

export function patchLevel(doc: Doc, line: Heard, patch: Partial<Level>): Doc {
  const was = doc.levels[line];
  const next = { ...was, ...patch };
  next.volume = Math.min(MAX_VOLUME, Math.max(0, next.volume));
  if (next.volume === was.volume && next.muted === was.muted) return doc;
  return { ...doc, levels: { ...doc.levels, [line]: next } };
}

export const setShape = (doc: Doc, shape: Doc['shape']): Doc =>
  doc.shape === shape ? doc : { ...doc, shape };

export const setQuality = (doc: Doc, quality: Quality): Doc => {
  const was = doc.quality ?? USUAL;
  return was.side === quality.side && was.fps === quality.fps ? doc : { ...doc, quality };
};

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
        ? [
            { ...clip, len: first },
            { ...clip, id: newId, start: at, in: clip.in + first, len: clip.len - first },
          ]
        : [each],
    ),
  };
}

/**
 * Drags one end of a clip to `at`. It stops at its neighbour, at the end of
 * what the file has (`fileLen`), and before it gets too short to grab.
 */
export function trim(
  doc: Doc,
  id: string,
  edge: 'start' | 'end',
  at: number,
  fileLen: number,
): Doc {
  const clip = byId(doc, id);
  if (!clip) return doc;
  const line = lineClips(doc, clip.line);
  const index = line.indexOf(clip);
  const end = endOf(clip);
  let next: Clip;
  if (edge === 'end') {
    const wall = line[index + 1]?.start ?? MAX_TICKS;
    const last = Math.min(wall, clip.start + Math.max(1, fileLen - clip.in));
    const to = Math.max(Math.min(clip.start + MIN_LEN, last), Math.min(at, last));
    next = { ...clip, len: to - clip.start };
  } else {
    const before = line[index - 1];
    // A picture has no beginning to run out of.
    const room = fileLen >= MAX_TICKS ? clip.start : clip.in;
    const first = Math.max(before ? endOf(before) : 0, clip.start - room);
    const to = Math.min(Math.max(first, end - MIN_LEN), Math.max(at, first));
    const by = to - clip.start;
    next = {
      ...clip,
      start: to,
      len: end - to,
      in: fileLen >= MAX_TICKS ? clip.in : clip.in + by,
    };
  }
  if (next.start === clip.start && next.len === clip.len) return doc;
  return { ...doc, clips: doc.clips.map((each) => (each === clip ? next : each)) };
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
 * Puts a clip somewhere else on its line. Dropped over another, it goes before
 * or after it (whichever half it is over) and later ones make room. Videos
 * swap places without leaving a hole behind.
 */
export function move(doc: Doc, id: string, to: number): Doc {
  const clip = byId(doc, id);
  if (!clip) return doc;
  const want = Math.min(MAX_TICKS - clip.len, Math.max(0, Math.round(to)));
  const line = lineClips(doc, clip.line);
  const others = line.filter((each) => each !== clip);
  // It passes another clip once the side that goes first is past that one's
  // middle, so a long clip can also get in front of a short one.
  const index = others.filter((each) => {
    const middle = each.start + each.len / 2;
    return each.start < clip.start ? middle <= want : middle < want + clip.len;
  }).length;
  const starts = new Map<string, number>();

  if (clip.line === 'video' && index !== line.indexOf(clip)) {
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

/** Everything that starts at or after `at` moves by `by`, and stops at what stayed. */
function shiftFrom(doc: Doc, at: number, by: number): Doc {
  const starts = new Map<string, number>();
  for (const line of new Set(doc.clips.map((clip) => clip.line))) {
    let wall = 0;
    for (const clip of lineClips(doc, line)) {
      const start = clip.start >= at ? Math.max(wall, clip.start + by) : clip.start;
      if (start !== clip.start) starts.set(clip.id, start);
      wall = start + clip.len;
    }
  }
  return withStarts(doc, starts);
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
  const more = rest.clips.some((each) => each.line === 'video' && each.start >= endOf(clip));
  return clip.line === 'video' && more ? shiftFrom(rest, endOf(clip), -clip.len) : rest;
}

/** The empty stretches between (and before) the videos. */
export function gaps(doc: Doc): { start: number; end: number }[] {
  const found: { start: number; end: number }[] = [];
  let at = 0;
  for (const clip of lineClips(doc, 'video')) {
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
 * everything later moves along. Anything else waits for what is playing on its
 * line to end.
 */
export function insert(doc: Doc, clip: Clip, at: number, cutId: string): Doc {
  const start = Math.max(0, Math.round(at));
  const line = lineClips(doc, clip.line);
  if (isFree(line, start, clip.len)) {
    return { ...doc, clips: [...doc.clips, { ...clip, start }] };
  }
  const under = line.find((each) => each.start < start && endOf(each) > start);
  if (clip.line === 'video') {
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
  const place = under ? endOf(under) : start;
  const starts = new Map<string, number>();
  push(
    line.filter((each) => each.start >= place),
    place + clip.len,
    starts,
  );
  const base = withStarts(doc, starts);
  return { ...base, clips: [...base.clips, { ...clip, start: place }] };
}

/** Puts a new clip after everything on its line. */
export function append(doc: Doc, clip: Clip): Doc {
  const last = lineClips(doc, clip.line).at(-1);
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
  return insert(
    { ...doc, clips: doc.clips.filter((each) => each !== clip) },
    { ...clip, line },
    at,
    cutId,
  );
}

/** What the scissors cut: the selected clip when the playhead is on it, otherwise the video there. */
export function cutTarget(doc: Doc, selected: string | null, at: number): Clip | null {
  const chosen = selected ? byId(doc, selected) : undefined;
  if (chosen && canSplit(chosen, at)) return chosen;
  return lineClips(doc, 'video').find((clip) => canSplit(clip, at)) ?? null;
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

/** Whether two things on one line overlap, or anything is out of range. For tests and checks. */
export function problems(doc: Doc): string[] {
  const found: string[] = [];
  for (const line of new Set<Line>(doc.clips.map((clip) => clip.line))) {
    let wall = 0;
    for (const clip of lineClips(doc, line)) {
      if (clip.start < wall) found.push(`${clip.id} overlaps on ${line}`);
      if (clip.len < 1 || clip.in < 0 || clip.start < 0) found.push(`${clip.id} is out of range`);
      if (![clip.start, clip.len, clip.in].every(Number.isInteger))
        found.push(`${clip.id} isn't whole`);
      wall = endOf(clip);
    }
  }
  return found;
}
