/**
 * The ready-made shapes: each is an outline made for any width and height, so
 * it stays sharp at every size and its corners and points keep their form when
 * it is stretched. Written as SVG paths: the panel shows those, and the
 * preview and the export draw them.
 */

type Point = readonly [number, number];

const n = (value: number) => String(Math.round(value * 100) / 100);
const at = (x: number, y: number) => `${n(x)} ${n(y)}`;
const poly = (points: readonly Point[]) => `M${points.map(([x, y]) => at(x, y)).join('L')}Z`;
/** Points between 0 and 1, over the whole box. */
const spread = (points: readonly Point[], w: number, h: number) =>
  poly(points.map(([x, y]) => [x * w, y * h]));
/** A path with only M, L, C and Z, drawn between 0 and 1. */
const scaled = (path: string, w: number, h: number) => {
  let x = false;
  return path.replace(/-?\d*\.?\d+/g, (value) => {
    x = !x;
    return n(Number(value) * (x ? w : h));
  });
};

const ellipse = (x: number, y: number, rx: number, ry: number) =>
  `M${at(x - rx, y)}A${n(rx)} ${n(ry)} 0 1 1 ${at(x + rx, y)}A${n(rx)} ${n(ry)} 0 1 1 ${at(x - rx, y)}Z`;

/** A box whose corners are this round: top left, top right, bottom right, bottom left. */
function box(
  x: number,
  y: number,
  w: number,
  h: number,
  round: readonly [number, number, number, number],
): string {
  const [a, b, c, d] = round.map((r) => Math.min(r, w / 2, h / 2)) as [
    number,
    number,
    number,
    number,
  ];
  const turn = (r: number, tx: number, ty: number) =>
    r > 0 ? `A${n(r)} ${n(r)} 0 0 1 ${at(tx, ty)}` : '';
  return [
    `M${at(x + a, y)}L${at(x + w - b, y)}${turn(b, x + w, y + b)}`,
    `L${at(x + w, y + h - c)}${turn(c, x + w - c, y + h)}`,
    `L${at(x + d, y + h)}${turn(d, x, y + h - d)}`,
    `L${at(x, y + a)}${turn(a, x + a, y)}Z`,
  ].join('');
}
const all = (r: number) => [r, r, r, r] as const;

/** Points around a middle, made to fill the box exactly. */
function around(count: number, far: (i: number) => number, from = -90): Point[] {
  const points = Array.from({ length: count }, (_, i): Point => {
    const turn = ((from + (360 * i) / count) * Math.PI) / 180;
    return [Math.cos(turn) * far(i), Math.sin(turn) * far(i)];
  });
  const [xs, ys] = [points.map(([x]) => x), points.map(([, y]) => y)];
  const [left, right] = [Math.min(...xs), Math.max(...xs)];
  const [top, bottom] = [Math.min(...ys), Math.max(...ys)];
  return points.map(([x, y]) => [(x - left) / (right - left), (y - top) / (bottom - top)]);
}
const even = (sides: number, from?: number) => around(sides, () => 1, from);
const star = (points: number, inner: number, from?: number) =>
  around(points * 2, (i) => (i % 2 ? inner : 1), from);

/** A line with a thickness: along `middle`, `half` as far to each side. */
function band(middle: readonly Point[], half: (share: number) => number): string {
  const unit = ([ax, ay]: Point, [bx, by]: Point): Point => {
    const far = Math.hypot(bx - ax, by - ay) || 1;
    return [(bx - ax) / far, (by - ay) / far];
  };
  const sides = middle.map((point, i): [Point, Point] => {
    const into = unit(middle[Math.max(0, i - 1)]!, middle[Math.max(1, i)]!);
    const last = middle.length - 1;
    const out = unit(middle[Math.min(last - 1, i)]!, middle[Math.min(last, i + 1)]!);
    const [x, y] = [into[0] + out[0], into[1] + out[1]];
    const far = Math.hypot(x, y) || 1;
    // At a corner it has to reach further to stay as thick.
    const reach = half(i / last) / Math.max(0.35, (x * into[0] + y * into[1]) / far);
    const [dx, dy] = [(-y / far) * reach, (x / far) * reach];
    return [
      [point[0] + dx, point[1] + dy],
      [point[0] - dx, point[1] - dy],
    ];
  });
  return poly([...sides.map(([a]) => a), ...sides.map(([, b]) => b).reverse()]);
}
const along = (count: number, place: (share: number) => Point): Point[] =>
  Array.from({ length: count + 1 }, (_, i) => place(i / count));

/** A short line with round ends. */
function bar(x: number, y: number, long: number, thick: number, turn: number): string {
  const a = (turn * Math.PI) / 180;
  const r = thick / 2;
  const half = Math.max(0, long / 2 - r);
  const [dx, dy] = [Math.cos(a) * half, Math.sin(a) * half];
  const [sx, sy] = [-Math.sin(a) * r, Math.cos(a) * r];
  const end = (tx: number, ty: number) => `A${n(r)} ${n(r)} 0 0 1 ${at(tx, ty)}`;
  return [
    `M${at(x - dx - sx, y - dy - sy)}L${at(x + dx - sx, y + dy - sy)}`,
    `${end(x + dx + sx, y + dy + sy)}L${at(x - dx + sx, y - dy + sy)}`,
    `${end(x - dx - sx, y - dy - sy)}Z`,
  ].join('');
}

/** An arrow to the right; `both`: to the left as well. */
function arrow(w: number, h: number, both = false): Point[] {
  const head = Math.min(h * 0.62, both ? w * 0.45 : w * 0.75);
  const [top, low] = [h * 0.27, h * 0.73];
  const point: Point[] = [
    [w - head, top],
    [w - head, 0],
    [w, h / 2],
    [w - head, h],
    [w - head, low],
  ];
  const back: Point[] = both
    ? [
        [head, low],
        [head, h],
        [0, h / 2],
        [head, 0],
        [head, top],
      ]
    : [
        [0, low],
        [0, top],
      ];
  return [...point, ...back];
}
const turned = (points: readonly Point[]) => poly(points.map(([x, y]) => [y, x]));

/** The small arrowhead at an end of a line that is `h` high with its ends. */
const tip = (x: number, h: number, way: 1 | -1) =>
  poly([
    [x, h / 2],
    // The same way round as the line, or there would be a hole where they meet.
    [x - way * h * 0.9, way === 1 ? h : 0],
    [x - way * h * 0.9, way === 1 ? 0 : h],
  ]);
const rod = (from: number, to: number, h: number, thick: number) =>
  box(from, (h - thick) / 2, Math.max(1, to - from), thick, all(0));

/** Dashes or dots that always end with a whole one. */
function row(w: number, long: number, gap: number, one: (x: number) => string): string {
  const count = Math.max(1, Math.round((w + gap) / (long + gap)));
  const step = count > 1 ? (w - long) / (count - 1) : 0;
  return Array.from({ length: Math.min(count, 400) }, (_, i) => one(i * step)).join('');
}

const HEART =
  'M.5 1C.5 1 0 .68 0 .32C0 .11 .13 0 .27 0C.38 0 .46 .07 .5 .18C.54 .07 .62 0 .73 0C.87 0 1 .11 1 .32C1 .68 .5 1 .5 1Z';
const CLOUD =
  'M.22 1C.09 1 0 .89 0 .75C0 .62 .08 .52 .18 .5C.17 .3 .27 .17 .39 .19C.44 .07 .52 0 .61 0C.74 0 .83 .13 .83 .3C.93 .34 1 .47 1 .64C1 .84 .91 1 .78 1Z';
const DROP = 'M.5 0C.5 0 1 .42 1 .68C1 .87 .78 1 .5 1C.22 1 0 .87 0 .68C0 .42 .5 0 .5 0Z';
const MOON =
  'M.72 0C.31 .02 0 .23 0 .5C0 .78 .3 1 .68 1C.82 1 .93 .96 1 .9C.72 .9 .5 .73 .5 .5C.5 .28 .59 .1 .72 0Z';
/** Four points with hollow sides. */
const SPARKLE =
  'M.5 0C.53 .3 .7 .47 1 .5C.7 .53 .53 .7 .5 1C.47 .7 .3 .53 0 .5C.3 .47 .47 .3 .5 0Z';
const shifted = (path: string, x: number, y: number, w: number, h: number) => {
  let across = false;
  return scaled(path, w, h).replace(/-?\d*\.?\d+/g, (value) => {
    across = !across;
    return n(Number(value) + (across ? x : y));
  });
};

/** What a speech bubble's body leaves for its tail. */
const tail = (w: number, h: number) => Math.min(h * 0.24, w * 0.3);
function bubble(w: number, h: number, round: number): string {
  const t = tail(w, h);
  const low = h - t;
  const r = Math.min(round, w / 2, low / 2);
  const from = Math.max(r, w * 0.18);
  const turn = (x: number, y: number) => (r > 0 ? `A${n(r)} ${n(r)} 0 0 1 ${at(x, y)}` : '');
  return [
    `M${at(r, 0)}L${at(w - r, 0)}${turn(w, r)}L${at(w, low - r)}${turn(w - r, low)}`,
    `L${at(Math.min(w - r, from + t), low)}L${at(Math.max(0, from - t * 0.35), h)}L${at(from, low)}`,
    `L${at(r, low)}${turn(0, low - r)}L${at(0, r)}${turn(r, 0)}Z`,
  ].join('');
}

interface Figure {
  name: string;
  /** Its size when it is added, in the sizes of SIZE. */
  w: number;
  h: number;
  path: (w: number, h: number) => string;
  /** A line: only its length is dragged, its thickness is set by itself. */
  long?: true;
  /** It is added as only an outline this thick, such as a frame. */
  hollow?: number;
}

const SIDE = 360;
const square = (name: string, path: Figure['path'], w = SIDE, h = SIDE): Figure => ({
  name,
  w,
  h,
  path,
});
const line = (name: string, h: number, path: Figure['path']): Figure => ({
  name,
  w: 620,
  h,
  path,
  long: true,
});

export const FIGURES = {
  // Lines
  line: line('Line', 12, (w, h) => box(0, 0, w, h, all(0))),
  'line-round': line('Round line', 12, (w, h) => box(0, 0, w, h, all(h / 2))),
  'line-dots': line(
    'Line with dots',
    32,
    (w, h) =>
      rod(h / 2, w - h / 2, h, h * 0.3) +
      ellipse(h / 2, h / 2, h / 2, h / 2) +
      ellipse(w - h / 2, h / 2, h / 2, h / 2),
  ),
  'line-squares': line(
    'Line with squares',
    30,
    (w, h) =>
      rod(h / 2, w - h / 2, h, h * 0.3) + box(0, 0, h, h, all(0)) + box(w - h, 0, h, h, all(0)),
  ),
  'line-arrow': line('Thin arrow', 40, (w, h) => rod(0, w - h * 0.6, h, h * 0.26) + tip(w, h, 1)),
  'line-arrows': line(
    'Thin arrow both ways',
    40,
    (w, h) => rod(h * 0.6, w - h * 0.6, h, h * 0.26) + tip(w, h, 1) + tip(0, h, -1),
  ),
  dashed: line('Dashes', 12, (w, h) =>
    row(w, Math.min(w, h * 2.4), h * 1.6, (x) => box(x, 0, Math.min(w, h * 2.4), h, all(0))),
  ),
  dotted: line('Dots', 16, (w, h) =>
    row(w, Math.min(w, h), h, (x) =>
      ellipse(x + Math.min(w, h) / 2, h / 2, Math.min(w, h) / 2, h / 2),
    ),
  ),
  wave: line('Wave', 56, (w, h) => {
    const thick = h * 0.13;
    const turns = Math.min(150, Math.max(1, Math.round(w / (h * 1.9))));
    return band(
      along(turns * 24, (s) => [
        s * w,
        h / 2 - Math.sin(s * turns * 2 * Math.PI) * (h / 2 - thick),
      ]),
      () => thick,
    );
  }),
  zigzag: line('Zigzag', 56, (w, h) => {
    const turns = Math.min(600, Math.max(1, Math.round(w / (h * 1.1))));
    const thick = h * 0.12;
    return band(
      along(turns * 2, (s) => [
        s * w,
        Math.round(s * turns * 2) % 2 ? thick * 1.5 : h - thick * 1.5,
      ]),
      () => thick,
    );
  }),

  // Basic shapes
  square: square('Square', (w, h) => box(0, 0, w, h, all(0))),
  rounded: square('Rounded square', (w, h) => box(0, 0, w, h, all(Math.min(w, h) * 0.16))),
  circle: square('Circle', (w, h) => ellipse(w / 2, h / 2, w / 2, h / 2)),
  triangle: square(
    'Triangle',
    (w, h) =>
      poly([
        [w / 2, 0],
        [w, h],
        [0, h],
      ]),
    SIDE,
    312,
  ),
  'triangle-down': square(
    'Triangle down',
    (w, h) =>
      poly([
        [0, 0],
        [w, 0],
        [w / 2, h],
      ]),
    SIDE,
    312,
  ),
  corner: square('Corner triangle', (w, h) =>
    poly([
      [0, 0],
      [w, h],
      [0, h],
    ]),
  ),
  diamond: square('Diamond', (w, h) =>
    poly([
      [w / 2, 0],
      [w, h / 2],
      [w / 2, h],
      [0, h / 2],
    ]),
  ),
  pill: square('Pill', (w, h) => box(0, 0, w, h, all(Math.min(w, h) / 2)), 460, 170),
  half: square(
    'Half circle',
    (w, h) => `M${at(0, h)}A${n(w / 2)} ${n(h)} 0 0 1 ${at(w, h)}Z`,
    SIDE,
    SIDE / 2,
  ),
  plus: square('Plus', (w, h) => {
    const t = Math.min(w, h) * 0.34;
    const [l, r, u, d] = [(w - t) / 2, (w + t) / 2, (h - t) / 2, (h + t) / 2];
    return poly([
      [l, 0],
      [r, 0],
      [r, u],
      [w, u],
      [w, d],
      [r, d],
      [r, h],
      [l, h],
      [l, d],
      [0, d],
      [0, u],
      [l, u],
    ]);
  }),
  heart: square('Heart', (w, h) => scaled(HEART, w, h), SIDE, 330),
  cloud: square('Cloud', (w, h) => scaled(CLOUD, w, h), 440, 280),
  drop: square('Drop', (w, h) => scaled(DROP, w, h), 270, SIDE),
  moon: square('Moon', (w, h) => scaled(MOON, w, h), 320, SIDE),

  // Polygons
  pentagon: square('Pentagon', (w, h) => spread(even(5), w, h), SIDE, 342),
  hexagon: square('Hexagon', (w, h) => spread(even(6), w, h), 312, SIDE),
  'hexagon-flat': square('Flat hexagon', (w, h) => spread(even(6, 0), w, h), SIDE, 312),
  octagon: square('Octagon', (w, h) => spread(even(8, 22.5), w, h)),

  // Stars and sparkles
  star: square('Star', (w, h) => spread(star(5, 0.42), w, h), 378, SIDE),
  sparkle: square('Sparkle', (w, h) => scaled(SPARKLE, w, h), 300, SIDE),
  sparkles: square(
    'Sparkles',
    (w, h) =>
      shifted(SPARKLE, 0, h * 0.18, w * 0.64, h * 0.82) +
      shifted(SPARKLE, w * 0.62, 0, w * 0.38, h * 0.46) +
      shifted(SPARKLE, w * 0.68, h * 0.66, w * 0.24, h * 0.3),
  ),
  'star-4': square('Pointed star', (w, h) => spread(star(4, 0.38), w, h)),
  'star-6': square('Six-pointed star', (w, h) => spread(star(6, 0.58), w, h), 312, SIDE),
  'star-8': square('Eight-pointed star', (w, h) => spread(star(8, 0.7), w, h)),
  burst: square('Burst', (w, h) => spread(star(16, 0.78), w, h)),

  // Arrows
  arrow: square('Arrow right', (w, h) => poly(arrow(w, h)), SIDE, 300),
  'arrow-left': square(
    'Arrow left',
    (w, h) => poly(arrow(w, h).map(([x, y]): Point => [w - x, y])),
    SIDE,
    300,
  ),
  'arrow-up': square(
    'Arrow up',
    (w, h) => turned(arrow(h, w).map(([x, y]): Point => [h - x, y])),
    300,
    SIDE,
  ),
  'arrow-down': square('Arrow down', (w, h) => turned(arrow(h, w)), 300, SIDE),
  'arrow-both': square('Arrow both ways', (w, h) => poly(arrow(w, h, true)), 420, 260),
  chevron: square(
    'Chevron',
    (w, h) => {
      const t = Math.min(w * 0.5, h * 0.4);
      return poly([
        [0, 0],
        [t, 0],
        [w, h / 2],
        [t, h],
        [0, h],
        [w - t, h / 2],
      ]);
    },
    240,
    SIDE,
  ),
  'arrow-curved': square(
    'Curved arrow',
    (w, h) => {
      const t = Math.min(w, h) * 0.075;
      const head = Math.min(w, h) * 0.34;
      const from: Point = [t, h - t];
      const to: Point = [w - head * 0.75, head * 0.55];
      const over: Point = [w * 0.08, head * 0.5];
      const curve = along(40, (s): Point => {
        const a = (1 - s) ** 2;
        const b = 2 * s * (1 - s);
        return [
          a * from[0] + b * over[0] + s * s * to[0],
          a * from[1] + b * over[1] + s * s * to[1],
        ];
      });
      const y = head * 0.55;
      return (
        band(curve, (s) => t * (0.45 + 0.55 * s)) +
        poly([
          [w, y],
          [w - head * 0.95, y - head * 0.55],
          [w - head * 0.95, y + head * 0.55],
        ])
      );
    },
    SIDE,
    320,
  ),

  // Panels
  panel: square('Panel', (w, h) => box(0, 0, w, h, all(Math.min(w, h) * 0.14)), 700, 240),
  'panel-straight': square('Straight panel', (w, h) => box(0, 0, w, h, all(0)), 700, 240),
  tab: square(
    'Tab',
    (w, h) => box(0, 0, w, h, [Math.min(w, h) * 0.3, Math.min(w, h) * 0.3, 0, 0]),
    560,
    180,
  ),
  slanted: square(
    'Slanted panel',
    (w, h) => {
      const by = Math.min(h * 0.35, w * 0.4);
      return poly([
        [by, 0],
        [w, 0],
        [w - by, h],
        [0, h],
      ]);
    },
    700,
    180,
  ),
  ribbon: square(
    'Ribbon',
    (w, h) => {
      const by = Math.min(h * 0.4, w * 0.25);
      return poly([
        [0, 0],
        [w, 0],
        [w - by, h / 2],
        [w, h],
        [0, h],
        [by, h / 2],
      ]);
    },
    700,
    160,
  ),
  ticket: square(
    'Ticket',
    (w, h) => {
      const r = Math.min(h * 0.2, w * 0.2);
      const c = Math.min(w, h) * 0.1;
      const bite = (x: number, y: number) => `A${n(r)} ${n(r)} 0 0 0 ${at(x, y)}`;
      const turn = (x: number, y: number) => `A${n(c)} ${n(c)} 0 0 1 ${at(x, y)}`;
      const [up, low] = [h / 2 - r, h / 2 + r];
      return [
        `M${at(c, 0)}L${at(w - c, 0)}${turn(w, c)}L${at(w, up)}${bite(w, low)}`,
        `L${at(w, h - c)}${turn(w - c, h)}L${at(c, h)}${turn(0, h - c)}`,
        `L${at(0, low)}${bite(0, up)}L${at(0, c)}${turn(c, 0)}Z`,
      ].join('');
    },
    560,
    240,
  ),
  frame: {
    ...square('Frame', (w, h) => box(0, 0, w, h, all(0)), 640, SIDE),
    hollow: 14,
  },
  'frame-round': {
    ...square('Round frame', (w, h) => box(0, 0, w, h, all(Math.min(w, h) * 0.12)), 640, SIDE),
    hollow: 14,
  },
  ring: { ...square('Ring', (w, h) => ellipse(w / 2, h / 2, w / 2, h / 2)), hollow: 18 },

  // Accents
  pops: square(
    'Pop lines',
    (w, h) => {
      const t = Math.min(w, h) * 0.17;
      return (
        bar(w * 0.14, h * 0.4, h * 0.56, t, 72) +
        bar(w * 0.48, h * 0.33, h * 0.64, t, 104) +
        bar(w * 0.8, h * 0.62, h * 0.6, t, 138)
      );
    },
    300,
    240,
  ),
  rays: square('Rays', (w, h) => {
    const t = Math.min(w, h) * 0.07;
    const long = Math.min(w, h) * 0.26;
    return Array.from({ length: 12 }, (_, i) => {
      const a = (i * Math.PI) / 6;
      const [x, y] = [Math.cos(a), Math.sin(a)];
      return bar(
        w / 2 + x * (w / 2 - long / 2),
        h / 2 + y * (h / 2 - long / 2),
        long,
        t,
        (Math.atan2(y * h, x * w) * 180) / Math.PI,
      );
    }).join('');
  }),
  underline: square(
    'Underline',
    (w, h) =>
      band(
        along(40, (s) => [s * w, h * (0.72 - 0.44 * Math.sin(s * Math.PI * 0.9))]),
        (s) => h * (0.05 + 0.2 * Math.sin(Math.PI * s)),
      ),
    560,
    70,
  ),
  swirl: square(
    'Swirl',
    (w, h) =>
      band(
        along(90, (s) => {
          const a = s * 5 * Math.PI;
          const far = 0.44 * (0.06 + 0.94 * s);
          return [w * (0.5 + Math.cos(a) * far), h * (0.5 + Math.sin(a) * far)];
        }),
        (s) => Math.min(w, h) * (0.02 + 0.035 * s),
      ),
    300,
    300,
  ),
  slashes: square(
    'Slashes',
    (w, h) => {
      const [step, by] = [w * 0.29, w * 0.24];
      return [0, 1, 2]
        .map((i) => {
          const x = i * step;
          return poly([
            [x + by, 0],
            [x + by + w * 0.18, 0],
            [x + w * 0.18, h],
            [x, h],
          ]);
        })
        .join('');
    },
    300,
    180,
  ),
  grid: square(
    'Dot pattern',
    (w, h) => {
      const r = Math.min(w / 5, h / 4) * 0.26;
      return Array.from({ length: 20 }, (_, i) =>
        ellipse(r + ((i % 5) * (w - 2 * r)) / 4, r + (Math.floor(i / 5) * (h - 2 * r)) / 3, r, r),
      ).join('');
    },
    320,
    240,
  ),
  bracket: square(
    'Corner',
    (w, h) => {
      const t = Math.min(w, h) * 0.16;
      return poly([
        [0, 0],
        [w, 0],
        [w, t],
        [t, t],
        [t, h],
        [0, h],
      ]);
    },
    220,
    220,
  ),

  // Speech bubbles
  'bubble-round': square(
    'Round bubble',
    (w, h) => {
      const low = h * 0.84;
      const on = (turn: number) => {
        const a = (turn * Math.PI) / 180;
        return at(w / 2 + (Math.cos(a) * w) / 2, low / 2 + (Math.sin(a) * low) / 2);
      };
      const round = `A${n(w / 2)} ${n(low / 2)} 0`;
      return `M${on(112)}${round} 1 0 ${on(142)}L${at(w * 0.1, h)}Z`;
    },
    480,
    SIDE,
  ),
  'bubble-soft': square('Soft bubble', (w, h) => bubble(w, h, Math.min(w, h) * 0.2), 500, 320),
  'bubble-square': square('Square bubble', (w, h) => bubble(w, h, 0), 500, 320),
  thought: square(
    'Thought bubble',
    (w, h) =>
      shifted(CLOUD, 0, 0, w, h * 0.76) +
      ellipse(w * 0.25, h * 0.84, Math.min(w, h) * 0.075, Math.min(w, h) * 0.065) +
      ellipse(w * 0.14, h * 0.955, Math.min(w, h) * 0.05, Math.min(w, h) * 0.043),
    480,
    SIDE,
  ),
  shout: square(
    'Shout bubble',
    (w, h) => {
      const points = around(28, (i) => (i % 2 ? 0.74 : 1 - 0.08 * ((i * 5) % 3)));
      const low = h * 0.86;
      // One of its points goes on down: who is shouting.
      const lowest = points.reduce(
        (best, [x, y], i) => (y > 0.75 && x < points[best]![0] && x > 0.12 ? i : best),
        14,
      );
      return poly(
        points.map(([x, y], i): Point => (i === lowest ? [w * 0.14, h] : [x * w, y * low])),
      );
    },
    500,
    SIDE,
  ),
} satisfies Record<string, Figure>;

export type FigureKind = keyof typeof FIGURES;
export const FIGURE_KINDS = Object.keys(FIGURES) as [FigureKind, ...FigureKind[]];
export const figureOf = (kind: FigureKind): Figure => FIGURES[kind];

/** How the panel shows them. */
export const FIGURE_GROUPS: readonly { title: string; kinds: readonly FigureKind[] }[] = [
  {
    title: 'Lines',
    kinds: [
      'line',
      'line-round',
      'line-dots',
      'line-squares',
      'line-arrow',
      'line-arrows',
      'dashed',
      'dotted',
      'wave',
      'zigzag',
    ],
  },
  {
    title: 'Basic shapes',
    kinds: [
      'square',
      'rounded',
      'circle',
      'triangle',
      'triangle-down',
      'corner',
      'diamond',
      'pill',
      'half',
      'plus',
      'heart',
      'cloud',
      'drop',
      'moon',
    ],
  },
  { title: 'Polygons', kinds: ['pentagon', 'hexagon', 'hexagon-flat', 'octagon'] },
  {
    title: 'Stars and sparkles',
    kinds: ['star', 'sparkle', 'sparkles', 'star-4', 'star-6', 'star-8', 'burst'],
  },
  {
    title: 'Arrows',
    kinds: [
      'arrow',
      'arrow-left',
      'arrow-up',
      'arrow-down',
      'arrow-both',
      'chevron',
      'arrow-curved',
    ],
  },
  {
    title: 'Panels',
    kinds: [
      'panel',
      'panel-straight',
      'tab',
      'slanted',
      'ribbon',
      'ticket',
      'frame',
      'frame-round',
      'ring',
    ],
  },
  {
    title: 'Accents',
    kinds: ['pops', 'rays', 'underline', 'swirl', 'slashes', 'grid', 'bracket'],
  },
  {
    title: 'Speech bubbles',
    kinds: ['bubble-round', 'bubble-soft', 'bubble-square', 'thought', 'shout'],
  },
];

/** What every shape looks like until it is changed. */
export const FIGURE_COLOUR = '#e6e6e6';

/**
 * How a shape is drawn in a box: its outline is inside it, so it is never
 * bigger than the box that is dragged. `inset`: how far the path is from the
 * sides; `stroke`: how wide the line along the path is, half of it on each side.
 */
export function outlined(
  w: number,
  h: number,
  thick: number,
  filled: boolean,
): { inset: number; stroke: number } {
  const most = Math.min(w, h) * (filled ? 0.4 : 0.9);
  const real = Math.min(thick, most);
  // Filled, the inner half lies under the colour.
  return filled ? { inset: real, stroke: 2 * real } : { inset: real / 2, stroke: real };
}
