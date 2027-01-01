import { describe, expect, it } from 'vitest';
import { change, redo, settle, startHistory, undo } from './history';
import {
  blankDoc,
  clock,
  docEnd,
  docSchema,
  endOf,
  gainOf,
  lineClips,
  markOf,
  MAX_TICKS,
  MAX_WIDTH,
  MIN_LEN,
  type Clip,
  type Doc,
} from './model';
import { seenAt } from './draw';
import { unrolled } from './loop';
import * as ops from './ops';

const FILE = 6000;
const clip = (id: string, line: Clip['line'], start: number, len: number, more = {}): Clip => ({
  id,
  line,
  asset: 'file01',
  start,
  len,
  in: 0,
  volume: 1,
  muted: false,
  ...more,
});
const doc = (...clips: Clip[]): Doc => ({ ...blankDoc(), clips });
const row = (d: Doc, line: Clip['line'] = 'video') =>
  lineClips(d, line).map((c) => [c.id, c.start, c.len, c.in]);

const ABC = doc(
  clip('a', 'video', 0, 100),
  clip('b', 'video', 100, 60),
  clip('c', 'video', 160, 40),
);

describe('cutting', () => {
  it('leaves both halves playing exactly what played before', () => {
    const cut = ops.split(doc(clip('a', 'video', 50, 100, { in: 30, volume: 0.5 })), 'a', 90, 'z');
    expect(row(cut)).toEqual([
      ['a', 50, 40, 30],
      ['z', 90, 60, 70],
    ]);
    expect(cut.clips.map((c) => c.volume)).toEqual([0.5, 0.5]);
  });

  it('is refused off the clip and too close to an end', () => {
    for (const at of [0, 100, 3, 98, 500]) expect(ops.split(ABC, 'a', at, 'z')).toBe(ABC);
  });

  it('goes for the selected clip, or the video under the playhead', () => {
    const cut = (d: Doc, picked: string[], at: number) =>
      ops.cutTargets(d, picked, at).map((c) => c.id);
    const d = doc(...ABC.clips, clip('s', 'sound', 0, 40), clip('m', 'audio', 0, 200));
    expect(cut(ABC, [], 130)).toEqual(['b']);
    expect(cut(ABC, ['a'], 50)).toEqual(['a']);
    expect(cut(ABC, ['a'], 130)).toEqual(['b']);
    expect(cut(d, ['s'], 130)).toEqual(['b']);
    expect(cut(d, ['s'], 20)).toEqual(['s']);
    expect(cut(d, ['a', 's', 'm'], 20)).toEqual(['a', 's', 'm']);
    expect(cut(d, ['a', 's', 'm'], 90)).toEqual(['a', 'm']);
    expect(cut(ABC, [], 100)).toEqual([]);
  });
});

describe('deleting', () => {
  it('closes the hole a video leaves and keeps the rest together', () => {
    const d = doc(...ABC.clips, clip('s', 'sound', 170, 10), clip('m', 'audio', 0, 200));
    const left = ops.remove(d, 'b');
    expect(row(left)).toEqual([
      ['a', 0, 100, 0],
      ['c', 100, 40, 0],
    ]);
    expect(row(left, 'sound')).toEqual([['s', 110, 10, 0]]);
    expect(row(left, 'audio')).toEqual([['m', 0, 200, 0]]);
  });

  it('moves nothing when it was the last video, or not a video', () => {
    const d = doc(...ABC.clips, clip('s', 'sound', 300, 10), clip('t', 'sound', 400, 10));
    expect(row(ops.remove(d, 'c'), 'sound').map(([, start]) => start)).toEqual([300, 400]);
    expect(row(ops.remove(d, 's'), 'sound')).toEqual([['t', 400, 10, 0]]);
  });

  it('keeps what was placed on the rest with it, whatever else is on that line', () => {
    const d = doc(...ABC.clips, clip('s', 'sound', 110, 45), clip('t', 'sound', 165, 10));
    const left = ops.remove(d, 'b');
    expect(ops.problems(left)).toEqual([]);
    expect(row(left, 'sound')).toEqual([
      ['t', 105, 10, 0],
      ['s', 110, 45, 0],
    ]);
  });
});

describe('moving', () => {
  it('goes where there is room', () => {
    const d = doc(clip('s', 'sound', 0, 10), clip('t', 'sound', 100, 10));
    expect(row(ops.move(d, 's', 40), 'sound')[0]).toEqual(['s', 40, 10, 0]);
    expect(row(ops.move(d, 's', -20), 'sound')[0]).toEqual(['s', 0, 10, 0]);
  });

  it('swaps videos without leaving a hole', () => {
    expect(row(ops.move(ABC, 'c', 0))).toEqual([
      ['c', 0, 40, 0],
      ['a', 40, 100, 0],
      ['b', 140, 60, 0],
    ]);
    expect(row(ops.move(ABC, 'a', 500))).toEqual([
      ['b', 0, 60, 0],
      ['c', 60, 40, 0],
      ['a', 100, 100, 0],
    ]);
  });

  it('gets a long one in front of a short one, and back', () => {
    const d = doc(clip('a', 'video', 0, 60), clip('b', 'video', 60, 500));
    const front = ops.move(d, 'b', 0);
    expect(row(front)).toEqual([
      ['b', 0, 500, 0],
      ['a', 500, 60, 0],
    ]);
    expect(row(ops.move(front, 'b', 60))).toEqual(row(d));
    // Not before it is halfway past.
    expect(row(ops.move(d, 'b', 40))).toEqual(row(d));
  });

  it('leaves the others alone when a sound is dropped on one', () => {
    const d = doc(
      clip('s', 'sound', 0, 10),
      clip('t', 'sound', 100, 30),
      clip('u', 'sound', 131, 30),
    );
    const moved = ops.move(d, 's', 100);
    expect(ops.problems(moved)).toEqual([]);
    expect(row(moved, 'sound')).toEqual([
      ['s', 100, 10, 0],
      ['t', 100, 30, 0],
      ['u', 131, 30, 0],
    ]);
  });
});

describe('trimming', () => {
  it('stops at the file, the neighbour and the smallest size', () => {
    expect(row(ops.trim(ABC, 'c', 'end', 9999, 70))[2]).toEqual(['c', 160, 70, 0]);
    expect(row(ops.trim(ABC, 'a', 'end', 9999, FILE))[0]).toEqual(['a', 0, 100, 0]);
    expect(row(ops.trim(ABC, 'a', 'end', -5, FILE))[0]).toEqual(['a', 0, MIN_LEN, 0]);
    expect(row(ops.trim(ABC, 'b', 'start', 120, FILE))[1]).toEqual(['b', 120, 40, 20]);
    expect(row(ops.trim(ABC, 'b', 'start', 9999, FILE))[1]).toEqual(['b', 154, MIN_LEN, 54]);
  });

  it('can bring back what was trimmed off, and no more', () => {
    const d = doc(clip('b', 'video', 100, 60, { in: 25 }));
    expect(row(ops.trim(d, 'b', 'start', 0, FILE))).toEqual([['b', 75, 85, 0]]);
  });

  it('lets a sticker get longer under the next one', () => {
    const d = doc(clip('p', 'element', 0, 60), clip('q', 'element', 80, 60));
    expect(row(ops.trim(d, 'p', 'end', 200, MAX_TICKS), 'element')[0]).toEqual(['p', 0, 200, 0]);
    expect(row(ops.trim(d, 'q', 'start', 10, MAX_TICKS), 'element')[1]).toEqual(['q', 10, 130, 0]);
  });

  it('lets a picture grow both ways', () => {
    const d = doc(clip('p', 'element', 100, 60));
    expect(row(ops.trim(d, 'p', 'start', 20, MAX_TICKS), 'element')).toEqual([['p', 20, 140, 0]]);
  });
});

describe('putting something in', () => {
  it('cuts a video open and moves everything later along', () => {
    const d = doc(...ABC.clips, clip('s', 'sound', 60, 10), clip('t', 'sound', 10, 10));
    const put = ops.insert(d, clip('n', 'video', 0, 30), 50, 'z');
    expect(ops.problems(put)).toEqual([]);
    expect(row(put)).toEqual([
      ['a', 0, 50, 0],
      ['n', 50, 30, 0],
      ['z', 80, 50, 50],
      ['b', 130, 60, 0],
      ['c', 190, 40, 0],
    ]);
    expect(row(put, 'sound')).toEqual([
      ['t', 10, 10, 0],
      ['s', 90, 10, 0],
    ]);
  });

  it('goes beside a video when the playhead is right by its end', () => {
    expect(row(ops.insert(ABC, clip('n', 'video', 0, 30), 98, 'z')).map(([id]) => id)).toEqual([
      'a',
      'n',
      'b',
      'c',
    ]);
    expect(row(ops.insert(ABC, clip('n', 'video', 0, 30), 2, 'z'))[0]).toEqual(['n', 0, 30, 0]);
  });

  it('lets a sound play over the one that is there', () => {
    const d = doc(clip('s', 'sound', 0, 50), clip('t', 'sound', 55, 20));
    const put = ops.insert(d, clip('n', 'sound', 0, 30), 20, 'z');
    expect(row(put, 'sound')).toEqual([
      ['s', 0, 50, 0],
      ['n', 20, 30, 0],
      ['t', 55, 20, 0],
    ]);
  });
});

describe('rows of a line', () => {
  it('puts what plays together on different rows, the newest in front', () => {
    const d = doc(
      clip('tag', 'element', 0, 600),
      clip('a', 'element', 100, 50),
      clip('b', 'element', 120, 50),
      clip('c', 'element', 300, 50),
      clip('s', 'sound', 0, 600),
    );
    const { rows, count } = ops.rowsOf(d, 'element');
    expect(Object.fromEntries(rows)).toEqual({ tag: 0, a: 1, b: 2, c: 1 });
    expect(count).toBe(3);
    // One right after the other fits on one row, and an empty line still has one.
    expect(ops.rowsOf(ABC, 'video').count).toBe(1);
    expect(ops.rowsOf(ABC, 'alert').count).toBe(1);
  });
});

describe('placing a sticker', () => {
  const d = doc(clip('p', 'element', 0, 60));
  const at = { x: 0.25, y: 0.75, w: 300, turn: 10 };

  it('writes down where it is, and only when it changed', () => {
    const put = ops.setPlace(d, 'p', at);
    expect(put.clips[0]?.place).toEqual(at);
    expect(ops.setPlace(put, 'p', { ...at })).toBe(put);
    expect(ops.setPlace(d, 'zz', at)).toBe(d);
    expect(ops.setPlace(d, 'p', { ...at, w: NaN })).toBe(d);
  });

  it('never gets lost, too small or too big, and can be saved', () => {
    const far = ops.setPlace(d, 'p', { x: -3, y: 9, w: 0, turn: 725 });
    expect(far.clips[0]?.place).toEqual({ x: 0, y: 1, w: 1, turn: 5 });
    const big = ops.setPlace(d, 'p', { ...at, w: 1e9, turn: -190 });
    expect(big.clips[0]?.place).toMatchObject({ w: MAX_WIDTH, turn: 170 });
    for (const each of [far, big]) {
      const clips = each.clips.map((c) => ({ ...c, id: 'sticker1' }));
      expect(docSchema.safeParse({ ...each, clips }).success).toBe(true);
    }
  });

  it('stays the same on both sides of a cut, and in a copy', () => {
    const cut = ops.split(ops.setPlace(d, 'p', at), 'p', 30, 'z');
    expect(cut.clips.map((c) => c.place)).toEqual([at, at]);
  });

  it('counts as a change to the project', () => {
    const put = ops.setPlace(d, 'p', at);
    expect(markOf('x', put)).not.toBe(markOf('x', d));
    expect(markOf('x', ops.setPlace(put, 'p', { ...at, turn: 11 }))).not.toBe(markOf('x', put));
  });
});

describe('changing lines', () => {
  it('takes it off one and puts it on the other, where it was dropped', () => {
    const d = doc(clip('s', 'sound', 0, 50), clip('m', 'audio', 20, 40));
    const moved = ops.toLine(d, 's', 'audio', 30, 'z');
    expect(row(moved, 'sound')).toEqual([]);
    expect(row(moved, 'audio')).toEqual([
      ['m', 20, 40, 0],
      ['s', 30, 50, 0],
    ]);
    expect(ops.toLine(d, 's', 'sound', 30, 'z')).toBe(d);
  });
});

describe('holes', () => {
  it('are found and closed, everything after moving up', () => {
    const d = doc(
      clip('a', 'video', 10, 50),
      clip('b', 'video', 80, 50),
      clip('s', 'sound', 90, 5),
    );
    expect(ops.gaps(d)).toEqual([
      { start: 0, end: 10 },
      { start: 60, end: 80 },
    ]);
    const closed = ops.closeGap(d, 60);
    expect(row(closed)[1]).toEqual(['b', 60, 50, 0]);
    expect(row(closed, 'sound')[0]).toEqual(['s', 70, 5, 0]);
    expect(ops.closeGap(d, 7)).toBe(d);
  });
});

describe('snapping', () => {
  it('takes the nearest edge within reach', () => {
    expect(ops.snap(ABC, 'c', [103, 143], 500, 5)).toBe(-3);
    expect(ops.snap(ABC, 'c', [130, 170], 172, 5)).toBe(2);
    expect(ops.snap(ABC, 'c', [130, 175], 500, 5)).toBe(0);
  });
});

describe('volume', () => {
  it('is the clip’s times its line’s, and mute wins', () => {
    let d = ops.patchClip(ABC, 'a', { volume: 0.5 });
    d = ops.patchLevel(d, 'video', { volume: 1.2 });
    const a = d.clips[0]!;
    expect(gainOf(d, a)).toBeCloseTo(0.6);
    expect(gainOf(ops.patchLevel(d, 'video', { muted: true }), a)).toBe(0);
    expect(ops.patchClip(d, 'a', { volume: 9 }).clips[0]?.volume).toBe(2);
    expect(ops.patchClip(d, 'a', { volume: 0.5 })).toBe(d);
  });
});

describe('undo', () => {
  it('goes back and forward, and one drag is one step', () => {
    let h = startHistory(ABC);
    h = change(h, ops.patchClip(h.now, 'a', { volume: 0.9 }), 'volume-a');
    h = change(h, ops.patchClip(h.now, 'a', { volume: 0.4 }), 'volume-a');
    h = settle(h);
    const loud = h.now;
    h = change(h, ops.remove(h.now, 'b'));
    const last = h.now;
    h = undo(h);
    expect(h.now).toBe(loud);
    h = undo(h);
    expect(h.now).toBe(ABC);
    expect(undo(h)).toBe(h);
    h = redo(redo(h));
    expect(h.now).toBe(last);
    expect(redo(h)).toBe(h);
    expect(change(h, h.now)).toBe(h);
    expect(change(undo(h), ABC).next).toEqual([]);
  });

  it('a drag that ends where it began leaves nothing to undo', () => {
    let h = startHistory(ABC);
    h = change(h, ops.move(ABC, 'c', 0), 'drag');
    h = change(h, ABC, 'drag');
    expect(h).toEqual(startHistory(ABC));
  });
});

describe('several at once', () => {
  let n = 0;
  const id = () => `new${n++}`;
  const S = clip('s', 'element', 110, 30);
  const d = doc(...ABC.clips, S);
  const pick = (...ids: string[]) => new Set(ids);
  const spans = (e: Doc, line: Clip['line'] = 'video') =>
    lineClips(e, line).map((c) => [c.start, c.len]);

  it('duplicates go right after, and later videos make room', () => {
    const { doc: next, ids } = ops.insertAll(d, [ABC.clips[1]!, S], 160, id);
    expect(spans(next)).toEqual([
      [0, 100],
      [100, 60],
      [160, 60],
      [220, 40],
    ]);
    // The sticker is on the copy like it was on the original.
    expect(spans(next, 'element')).toEqual([
      [110, 30],
      [170, 30],
    ]);
    expect(ids.map((each) => next.clips.find((c) => c.id === each)?.start)).toEqual([160, 170]);
    expect(new Set(next.clips.map((c) => c.id)).size).toBe(next.clips.length);
  });
  it('copies of videos that weren’t together are put together', () => {
    const later = clip('t', 'sound', 165, 10);
    const { doc: next } = ops.insertAll(
      doc(...ABC.clips, later),
      [ABC.clips[2]!, ABC.clips[0]!, later],
      200,
      id,
    );
    expect(spans(next).slice(3)).toEqual([
      [200, 100],
      [300, 40],
    ]);
    expect(spans(next, 'sound').at(-1)).toEqual([305, 10]);
    expect(ops.problems(next)).toEqual([]);
  });
  it('in the middle of a video they go in between', () => {
    const { doc: next } = ops.insertAll(ABC, [ABC.clips[1]!, ABC.clips[2]!], 50, id);
    expect(spans(next)).toEqual([
      [0, 50],
      [50, 60],
      [110, 40],
      [150, 50],
      [200, 60],
      [260, 40],
    ]);
  });
  it('move by the same amount, and never before the beginning', () => {
    const e = doc(clip('s', 'sound', 50, 10), clip('m', 'audio', 80, 10), clip('x', 'sound', 0, 5));
    expect(ops.moveAll(e, pick('s', 'm'), 'm', 100).clips.map((c) => c.start)).toEqual([
      70, 100, 0,
    ]);
    expect(ops.moveAll(e, pick('s', 'm'), 'm', 0).clips.map((c) => c.start)).toEqual([0, 30, 0]);
    expect(ops.moveAll(e, pick('s'), 's', 20)).toEqual(ops.move(e, 's', 20));
  });
  it('videos pass others like one long one, with what is on them', () => {
    const moved = ops.moveAll(d, pick('a', 'b', 's'), 'b', 260);
    expect(row(moved).map(([name, start]) => [name, start])).toEqual([
      ['c', 0],
      ['a', 40],
      ['b', 140],
    ]);
    expect(moved.clips.find((c) => c.id === 's')?.start).toBe(150);
  });
  it('videos with others in between come together', () => {
    const moved = ops.moveAll(ABC, pick('a', 'c'), 'c', 162);
    expect(row(moved).map(([name, start]) => [name, start])).toEqual([
      ['b', 0],
      ['a', 62],
      ['c', 162],
    ]);
  });
});

it('a part of a project is exactly what shows and is heard there', () => {
  const d = doc(
    ...ABC.clips,
    clip('m', 'audio', 20, 500, { in: 7 }),
    clip('s', 'element', 0, 90),
    clip('t', 'sound', 150, 30),
  );
  const part = ops.partOf(d, 100, 160);
  expect(part.clips.map((c) => [c.id, c.start, c.len, c.in])).toEqual([
    ['b', 0, 60, 0],
    ['m', 0, 60, 87],
    ['t', 50, 10, 0],
  ]);
  expect(docEnd(part)).toBe(60);
});

describe('a long session of random edits', () => {
  it('never overlaps, never reads past the file, and always undoes', () => {
    let seed = 7;
    const rnd = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    const some = (d: Doc, id: string) =>
      new Set([id, ...d.clips.filter(() => rnd(6) === 0).map((c) => c.id)]);
    const lines = ['video', 'sound', 'audio', 'alert'] as const;
    let h = startHistory(blankDoc());
    const seen: Doc[] = [h.now];
    let next = 0;
    for (let i = 0; i < 4000; i++) {
      const d = h.now;
      const pick = d.clips[rnd(Math.max(1, d.clips.length))];
      const at = rnd(docEnd(d) + 200);
      const id = `n${next++}aaaaa`;
      const made =
        !pick || rnd(5) === 0
          ? ops.insert(
              d,
              clip(id, lines[rnd(4)]!, 0, 20 + rnd(300), { in: rnd(500) }),
              at,
              `${id}z`,
            )
          : [
              () => ops.split(d, pick.id, at, id),
              () => ops.move(d, pick.id, at),
              () => ops.trim(d, pick.id, rnd(2) ? 'end' : 'start', at, FILE),
              () => ops.remove(d, pick.id),
              () => ops.closeGap(d, ops.gaps(d)[0]?.start ?? 0),
              () => ops.moveAll(d, some(d, pick.id), pick.id, at),
              () => {
                let n = 0;
                const picked = some(d, pick.id);
                const clips = d.clips.filter((c) => picked.has(c.id));
                return ops.insertAll(d, clips, at, () => `${id}${n++}`).doc;
              },
              // Or it only gets longer.
              () => [...some(d, pick.id)].reduce(ops.remove, d),
            ][rnd(8)]!();
      h = change(h, made);
      if (h.now !== seen.at(-1)) seen.push(h.now);
      expect(ops.problems(h.now)).toEqual([]);
      expect(h.now.clips.every((c) => c.in + c.len <= FILE && endOf(c) <= MAX_TICKS)).toBe(true);
    }
    expect(docSchema.safeParse(h.now).success).toBe(true);
    for (let i = 2; i < 150; i++) {
      h = undo(h);
      expect(h.now).toBe(seen.at(-i));
    }
  });
});

it('clock', () => {
  expect(clock(0)).toBe('0:00');
  expect(clock(384, true)).toBe('0:06.4');
  expect(clock(3725 * 60)).toBe('1:02:05');
});

describe('videos over each other', () => {
  const seen = (d: Doc, at: number) => seenAt(d, at).map((c) => c.id);
  const lines = (d: Doc) => Object.fromEntries(ops.rowsOf(d, 'video').rows);
  const lifted = ops.toRow(ABC, 'b', 1, 20, 'z');
  const valid = (d: Doc) =>
    docSchema.safeParse({ ...d, clips: d.clips.map((c) => ({ ...c, id: `clip0${c.id}` })) })
      .success;

  it('puts one on a new line, in front, and leaves the rest where it was', () => {
    expect(lines(lifted)).toEqual({ a: 0, c: 0, b: 1 });
    expect(row(lifted)).toEqual([
      ['a', 0, 100, 0],
      ['b', 20, 60, 0],
      ['c', 160, 40, 0],
    ]);
    expect(seen(lifted, 50)).toEqual(['a', 'b']);
    expect(ops.problems(lifted)).toEqual([]);
    expect(valid(lifted)).toBe(true);
  });
  it('shares a line when there is room, and gets a new one when there is not', () => {
    expect(lines(ops.toRow(lifted, 'c', 1, 90, 'z'))).toEqual({ a: 0, b: 1, c: 1 });
    const both = ops.toRow(lifted, 'c', 1, 50, 'z');
    expect(lines(both)).toEqual({ a: 0, b: 1, c: 2 });
    expect(seen(both, 60)).toEqual(['a', 'b', 'c']);
    expect(lines(ops.move(both, 'c', 200))).toEqual({ a: 0, b: 1, c: 2 });
  });
  it('makes a line in between without mixing up the others', () => {
    const three = ops.toRow(
      ops.toRow(doc(...ABC.clips, clip('d', 'video', 200, 50)), 'b', 1, 0, ''),
      'c',
      2,
      0,
      '',
    );
    expect(lines(ops.toRow(three, 'd', 1, 10, ''))).toEqual({ a: 0, b: 1, d: 2, c: 3 });
  });
  it('goes back to the main line in between, without its own place', () => {
    const placed = ops.setPlace(lifted, 'b', { x: 0.2, y: 0.2, w: 300, turn: 10 });
    const back = ops.toRow(placed, 'b', 0, 100, 'z');
    expect(lines(back)).toEqual({ a: 0, b: 0, c: 0 });
    expect(back.clips.find((c) => c.id === 'b')).toEqual(clip('b', 'video', 100, 60));
  });
  it('does not move the others when it goes, but goes along when a main one does', () => {
    expect(row(ops.remove(lifted, 'b'))).toEqual([
      ['a', 0, 100, 0],
      ['c', 160, 40, 0],
    ]);
    const late = ops.move(lifted, 'b', 170);
    expect(row(ops.remove(late, 'a'))).toEqual([
      ['c', 60, 40, 0],
      ['b', 70, 60, 0],
    ]);
  });
  it('stops at its neighbour on the same line only', () => {
    const two = ops.toRow(lifted, 'c', 1, 90, '');
    expect(ops.trim(two, 'b', 'end', 400, FILE).clips.find((c) => c.id === 'b')!.len).toBe(70);
    expect(ops.trim(two, 'a', 'end', 400, FILE).clips.find((c) => c.id === 'a')!.len).toBe(400);
  });
  it('goes forward and back among the videos, also past the main one', () => {
    const both = ops.toRow(lifted, 'c', 1, 50, '');
    expect(seen(ops.arrange(both, ['b'], 'forward'), 60)).toEqual(['a', 'c', 'b']);
    expect(seen(ops.arrange(both, ['c'], 'back'), 60)).toEqual(['a', 'c', 'b']);
    expect(seen(ops.arrange(both, ['b'], 'front'), 60)).toEqual(['a', 'c', 'b']);
    expect(seen(ops.arrange(both, ['c'], 'behind'), 60)).toEqual(['c', 'a', 'b']);
    const down = ops.arrange(both, ['b'], 'back');
    expect(seen(down, 60)).toEqual(['b', 'a', 'c']);
    expect(lines(down)).toEqual({ a: 0, b: -1, c: 1 });
    expect(seen(ops.arrange(down, ['b'], 'forward'), 60)).toEqual(['a', 'b', 'c']);
    expect(seen(ops.arrange(down, ['c'], 'behind'), 60)).toEqual(['c', 'b', 'a']);
    expect(ops.arrange(down, ['b'], 'behind')).toBe(down);
    expect(ops.arrange(both, ['c'], 'front')).toBe(both);
  });
  it('keeps stickers in front of all of them, or behind all of them', () => {
    const all = doc(...lifted.clips, clip('s', 'element', 0, 90));
    expect(seen(all, 50)).toEqual(['a', 'b', 's']);
    expect(seen(ops.arrange(all, ['s'], 'behind'), 50)).toEqual(['s', 'a', 'b']);
  });
  it('copies go over what is there, and a video on another line loses its line', () => {
    const copy = ops.insertAll(lifted, [lifted.clips.find((c) => c.id === 'b')!], 30, () => 'copy');
    expect(lines(copy.doc).copy).toBe(2);
    expect(row(copy.doc)).toHaveLength(4);
    expect(valid(ops.toLine(lifted, 'b', 'alert', 0, 'z'))).toBe(true);
  });
  it('keeps several in their order all the way to the front or the back', () => {
    const three = ops.toRow(ops.toRow(ABC, 'b', -1, 20, ''), 'c', 1, 20, '');
    expect(seen(three, 45)).toEqual(['b', 'a', 'c']);
    expect(seen(ops.arrange(three, ['b', 'c'], 'front'), 45)).toEqual(['a', 'b', 'c']);
    expect(seen(ops.arrange(three, ['b', 'c'], 'behind'), 45)).toEqual(['b', 'c', 'a']);
  });
  it('goes on lines under the main one too, each new one behind the last', () => {
    const low = ops.toRow(ABC, 'b', -1, 20, '');
    expect(lines(low)).toEqual({ a: 0, c: 0, b: -1 });
    expect(seen(low, 50)).toEqual(['b', 'a']);
    const two = ops.toRow(low, 'c', -1, 50, '');
    expect(lines(two)).toEqual({ a: 0, b: -1, c: -2 });
    expect(seen(two, 60)).toEqual(['c', 'b', 'a']);
    expect(lines(ops.toRow(two, 'c', -9, 200, ''))).toEqual({ a: 0, b: -1, c: -2 });
    expect(lines(ops.toRow(two, 'c', -1, 200, ''))).toEqual({ a: 0, b: -1, c: -1 });
    expect(lines(ops.toRow(two, 'b', 1, 0, ''))).toEqual({ a: 0, b: 1, c: -1 });
    expect(valid(two)).toBe(true);
  });
  it('changes the mark of the project', () => {
    const at = ops.move(ABC, 'b', 100);
    expect(markOf('x', ops.toRow(at, 'b', 1, 100, ''))).not.toBe(markOf('x', at));
  });
});

describe('a video that starts over', () => {
  const one = doc(clip('a', 'video', 10, 50, { in: 20 }));
  const a = (d: Doc) => d.clips[0]!;
  /** Which tick of the file plays at each tick. */
  const plays = (d: Doc) =>
    unrolled(d).clips.flatMap((c) =>
      Array.from({ length: c.len }, (_, i) => [c.start + i, c.in + i] as const),
    );
  const long = ops.trim(one, 'a', 'end', 260, 100, true);

  it('repeats from where it began when its end is dragged past the file', () => {
    expect(a(long)).toMatchObject({ start: 10, len: 250, in: 20, loop: { from: 20, len: 80 } });
    expect(unrolled(long).clips.map((c) => [c.start, c.len, c.in])).toEqual([
      [10, 80, 20],
      [90, 80, 20],
      [170, 80, 20],
      [250, 10, 20],
    ]);
    expect(new Set(unrolled(long).clips.map((c) => c.id)).size).toBe(4);
    expect(unrolled(one)).toBe(one);
    expect(docSchema.safeParse({ ...long, clips: [{ ...a(long), id: 'clip01' }] }).success).toBe(
      true,
    );
    expect(markOf('x', long)).not.toBe(markOf('x', ops.trim(one, 'a', 'end', 260, 300)));
  });
  it('only does that when asked, and stops at the next video on its line', () => {
    expect(a(ops.trim(one, 'a', 'end', 260, 100))).toMatchObject({ len: 80 });
    expect(a(ops.trim(one, 'a', 'end', 260, 100)).loop).toBeUndefined();
    const two = doc(...one.clips, clip('b', 'video', 200, 50));
    expect(endOf(a(ops.trim(two, 'a', 'end', 900, 100, true)))).toBe(200);
  });
  it('is an ordinary one again when it gets shorter than that', () => {
    const back = ops.trim(long, 'a', 'end', 60, 100, true);
    expect(a(back)).toEqual(a(one));
  });
  it('plays the same after a cut, a trim at the start and a part taken out', () => {
    expect(plays(ops.split(long, 'a', 133, 'z'))).toEqual(plays(long));
    for (const at of [37, 90, 133]) {
      expect(plays(ops.trim(long, 'a', 'start', at, 100, true))).toEqual(
        plays(long).filter(([t]) => t >= at),
      );
    }
    expect(plays(ops.partOf(long, 75, 200))).toEqual(
      plays(long).flatMap(([t, f]) => (t >= 75 && t < 200 ? [[t - 75, f] as const] : [])),
    );
    const earlier = ops.trim(long, 'a', 'start', 0, 100, true);
    expect(plays(earlier).slice(10)).toEqual(plays(long));
    expect(plays(earlier)[9]).toEqual([9, 99]);
  });
  it('keeps its effects going over all of it', () => {
    const moving = ops.setFx(ops.toRow(long, 'a', 1, 10, ''), ['a'], {
      enter: { how: 'fade', len: 30 },
    });
    expect(unrolled(moving).clips.map((c) => c.span)).toEqual([
      { from: 0, len: 250 },
      { from: 80, len: 250 },
      { from: 160, len: 250 },
      { from: 240, len: 250 },
    ]);
  });
});
