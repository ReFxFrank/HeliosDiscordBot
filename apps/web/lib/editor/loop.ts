import { spanOf } from './effects';
import type { Clip, Doc } from './model';

/**
 * A video that is dragged out past the end of its file starts over. `loop`
 * says which stretch of the file it repeats, and `in` where in that it begins,
 * so it can be cut and trimmed like any other. What plays and what is exported
 * never see one: for them it is `unrolled` into ordinary pieces.
 */

/** Its effects take this stretch from now on. Written down only when that isn't simply its own length. */
export function withSpan(clip: Clip, from: number, len: number): Clip {
  if (!clip.effect && !clip.fx) return clip;
  const { span: _, ...rest } = clip;
  return from === 0 && len === clip.len ? rest : { ...rest, span: { from, len } };
}

/** Where in the file a clip is `by` ticks after its start; also before it, for one that repeats. */
export function inAt({ in: at, loop }: Pick<Clip, 'in' | 'loop'>, by: number): number {
  if (!loop) return at + by;
  const into = (at - loop.from + by) % loop.len;
  return loop.from + (into < 0 ? into + loop.len : into);
}

/** Without `loop` when it doesn't get to the end of that any more. */
export function once(clip: Clip): Clip {
  const { loop, ...rest } = clip;
  return loop && clip.in + clip.len <= loop.from + loop.len ? rest : clip;
}

/** A piece of a clip, from `by` ticks into it: its effects go on as if nothing was cut. */
export function pieceOf(clip: Clip, by: number, len: number): Clip {
  const span = spanOf(clip);
  return once(
    withSpan(
      { ...clip, start: clip.start + by, in: inAt(clip, by), len },
      span.from + by,
      span.len,
    ),
  );
}

/** Each time it plays, as a piece of its own. */
export function passes(clip: Clip): Clip[] {
  const { loop } = clip;
  if (!loop) return [clip];
  const pieces: Clip[] = [];
  for (let by = 0; by < clip.len;) {
    const len = Math.min(clip.len - by, loop.from + loop.len - inAt(clip, by));
    const { loop: _, ...piece } = pieceOf(clip, by, len);
    pieces.push({ ...piece, id: `${clip.id}~${pieces.length}` });
    by += len;
  }
  return pieces;
}
/** All of its file that it plays: after the first two times nothing new comes. */
export const stretches = (clip: Clip): Clip[] => passes(clip).slice(0, 2);

/** The project with only ordinary clips: what the player and the export work with. */
export const unrolled = (doc: Doc): Doc =>
  doc.clips.some((clip) => clip.loop) ? { ...doc, clips: doc.clips.flatMap(passes) } : doc;
