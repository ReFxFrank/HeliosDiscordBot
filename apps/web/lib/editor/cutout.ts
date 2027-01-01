/**
 * Takes the background of a picture away from its edges inwards: everything
 * that runs on softly from the corners goes, also when it gets lighter or
 * darker on the way, up to where something else begins. The same colour inside
 * what is left stays, such as the whites of eyes on a white background.
 */

/** How much a pixel may differ from what is beside it and still be background, in levels of 255. */
export const reachOf = (by: number): number => 2 + 88 * by * by;

/** How much each new pixel counts in what the background is there. */
const SHARE = 4;

const isEmpty = (data: Uint8ClampedArray, i: number) => data[i * 4 + 3]! < 8;
/** Whether it has no background of its own: its edges are see-through already. */
export function isBare(data: Uint8ClampedArray, w: number, h: number): boolean {
  let [empty, all] = [0, 0];
  const look = (i: number) => {
    all++;
    if (isEmpty(data, i)) empty++;
  };
  for (let x = 0; x < w; x++) [x, (h - 1) * w + x].forEach(look);
  for (let y = 0; y < h; y++) [y * w, y * w + w - 1].forEach(look);
  return empty > all * 0.4;
}

/** Changes `data` (RGBA). Returns how much of the picture went, 0 to 1. */
export function cutOut(data: Uint8ClampedArray, w: number, h: number, by: number): number {
  const size = w * h;
  // Or what touches its edges would go, such as the outline of a sticker.
  if (!size || isBare(data, w, h)) return 0;
  const reach = reachOf(by);
  /** What the background is like around a pixel that went, in 16ths. */
  const like = new Uint16Array(size * 3);
  const gone = new Uint8Array(size);
  const queue = new Uint32Array(size);
  let last = 0;

  const put = (i: number, r: number, g: number, b: number) => {
    gone[i] = 1;
    like[i * 3] = r;
    like[i * 3 + 1] = g;
    like[i * 3 + 2] = b;
    queue[last++] = i;
  };
  const begin = (i: number) => {
    if (!gone[i]) put(i, data[i * 4]! * 16, data[i * 4 + 1]! * 16, data[i * 4 + 2]! * 16);
  };
  const far = (a: number, b: number) =>
    Math.max(...[0, 1, 2].map((c) => Math.abs(data[a * 4 + c]! - data[b * 4 + c]!)));
  // Somebody often stands on the bottom edge, so the lower corners only count when they look like an upper one.
  const full = (i: number) => !isEmpty(data, i);
  let top = [0, w - 1].filter(full);
  // Round corners: then it begins between them.
  const between = [w >> 1, (h >> 1) * w, (h >> 1) * w + w - 1];
  if (!top.length) top = between.filter(full);
  top.forEach(begin);
  for (const low of [size - w, size - 1].filter(full)) {
    if (top.some((each) => far(each, low) <= Math.max(reach, 24))) begin(low);
  }

  for (let first = 0; first < last; first++) {
    const i = queue[first]!;
    const x = i % w;
    const [r, g, b] = [like[i * 3]!, like[i * 3 + 1]!, like[i * 3 + 2]!];
    for (let way = 0; way < 4; way++) {
      let next: number;
      if (way === 0) {
        if (x === 0) continue;
        next = i - 1;
      } else if (way === 1) {
        if (x === w - 1) continue;
        next = i + 1;
      } else if (way === 2) next = i - w;
      else next = i + w;
      if (next < 0 || next >= size || gone[next]) continue;
      // It has no colour, so nothing can run on from it.
      if (isEmpty(data, next)) continue;
      const at = next * 4;
      const dr = data[at]! * 16 - r;
      const dg = data[at + 1]! * 16 - g;
      const db = data[at + 2]! * 16 - b;
      if (Math.max(Math.abs(dr), Math.abs(dg), Math.abs(db)) > reach * 16) continue;
      put(next, r + dr / SHARE, g + dg / SHARE, b + db / SHARE);
    }
  }

  soften(data, w, h, gone, like);
  for (let i = 0; i < size; i++) if (gone[i]) data.fill(0, i * 4, i * 4 + 4);
  return last / size;
}

/**
 * Along the edge the background is mixed in. How much of it is told by how far
 * the colour is from the background, against the strongest one close by.
 */
function soften(
  data: Uint8ClampedArray,
  w: number,
  h: number,
  gone: Uint8Array,
  like: Uint16Array,
): void {
  const from = data.slice();
  /** What is close enough to the background to have some of it mixed in. */
  const near = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!gone[i]) continue;
      const inside =
        (x === 0 || gone[i - 1]) &&
        (x === w - 1 || gone[i + 1]) &&
        (y === 0 || gone[i - w]) &&
        (y === h - 1 || gone[i + w]);
      if (inside) continue;
      for (let ny = Math.max(0, y - 2); ny <= Math.min(h - 1, y + 2); ny++) {
        near.fill(1, ny * w + Math.max(0, x - 2), ny * w + Math.min(w - 1, x + 2) + 1);
      }
    }
  }
  const off = (i: number, r: number, g: number, b: number) =>
    Math.hypot(from[i * 4]! - r, from[i * 4 + 1]! - g, from[i * 4 + 2]! - b);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (gone[i] || !near[i]) continue;
      let [r, g, b, count] = [0, 0, 0, 0];
      for (let ny = Math.max(0, y - 2); ny <= Math.min(h - 1, y + 2); ny++) {
        for (let nx = Math.max(0, x - 2); nx <= Math.min(w - 1, x + 2); nx++) {
          const j = ny * w + nx;
          if (!gone[j]) continue;
          r += like[j * 3]!;
          g += like[j * 3 + 1]!;
          b += like[j * 3 + 2]!;
          count++;
        }
      }
      if (!count) continue;
      [r, g, b] = [r / count / 16, g / count / 16, b / count / 16];
      let most = 0;
      for (let ny = Math.max(0, y - 2); ny <= Math.min(h - 1, y + 2); ny++) {
        for (let nx = Math.max(0, x - 2); nx <= Math.min(w - 1, x + 2); nx++) {
          const j = ny * w + nx;
          if (!gone[j]) most = Math.max(most, off(j, r, g, b));
        }
      }
      // Hardly different from the background: it can't be told apart, so it stays as it is.
      if (most < 12) continue;
      const solid = Math.min(1, off(i, r, g, b) / (most * 0.9));
      if (solid >= 1) continue;
      const at = i * 4;
      if (solid < 0.04) {
        data[at + 3] = 0;
        continue;
      }
      data[at] = (from[at]! - (1 - solid) * r) / solid;
      data[at + 1] = (from[at + 1]! - (1 - solid) * g) / solid;
      data[at + 2] = (from[at + 2]! - (1 - solid) * b) / solid;
      data[at + 3] = from[at + 3]! * solid;
    }
  }
}
