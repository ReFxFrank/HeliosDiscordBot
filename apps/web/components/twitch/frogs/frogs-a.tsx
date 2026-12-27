import { MovePart } from './motion';
import {
  BLUSH,
  CREAM,
  ellipse,
  Eye,
  foot,
  INK,
  Joined,
  Limb,
  limbShape,
  Line,
  loop,
  type FrogDrawing,
  type LimbLine,
} from './parts';

/** A path of absolute "x y" pairs, turned (degrees), stretched, then moved to x, y. */
const place = (d: string, x: number, y: number, turn: number, sx = 1, sy = sx) => {
  const cos = Math.cos((turn * Math.PI) / 180);
  const sin = Math.sin((turn * Math.PI) / 180);
  return d.replace(/(-?[\d.]+) (-?[\d.]+)/g, (_, px: string, py: string) => {
    const [a, b] = [Number(px), Number(py)];
    return `${(x + (a * cos - b * sin) * sx).toFixed(1)} ${(y + (a * sin + b * cos) * sy).toFixed(1)}`;
  });
};

// ── 2 Clover (Common): on its toes, under a lucky parasol ───────────────────

const CLOVER_BODY = [
  'M74 188C74 150 110 134 158 134C206 134 242 150 242 188C242 224 202 238 158 238C114 238 74 224 74 188Z',
  ellipse(116, 138, 29),
  ellipse(200, 138, 29),
  'M116 214H200C214 232 214 252 202 264H114C102 252 102 232 116 214Z',
  'M110 236C100 254 104 278 112 294L140 294C142 280 148 272 152 256Z',
  'M206 236C216 254 212 278 204 294L176 294C174 280 168 272 164 256Z',
];
const CLOVER_LEAF =
  'M0 -2C-10 -18 -40 -30 -40 -56C-40 -82 -10 -86 0 -64C10 -86 40 -82 40 -56C40 -30 10 -18 0 -2Z';
const CLOVER_TURNS = [128, 218, -52, 38];
const CLOVER_LEAVES = CLOVER_TURNS.map((turn) => place(CLOVER_LEAF, 188, 82, turn, 1.1, 0.86));
const CLOVER_VEINS = CLOVER_TURNS.map((turn) =>
  place('M0 -16L0 -34M-23 -56L0 -34L23 -56', 188, 82, turn, 1.1, 0.86),
);
const CLOVER_STEM: LimbLine = [188, 82, 248, 104, 274, 160, 265, 218];
const CLOVER_WAVE: LimbLine = [114, 252, 84, 262, 52, 250, 42, 218];
const CLOVER_HOLD: LimbLine = [202, 252, 230, 262, 256, 250, 264, 220];

const clover: FrogDrawing = {
  colours: {
    skin: '#a9d36c',
    shade: '#86b34e',
    belly: '#f8f3d6',
    cheek: BLUSH,
    prop: '#5da65c',
    propShade: '#43854a',
    trim: '#a8dc8f',
  },
  shiny: {
    skin: '#ffd98a',
    shade: '#e6b355',
    belly: '#fffaf0',
    cheek: '#f6a08f',
    prop: '#e88aa8',
    propShade: '#c4648a',
    trim: '#ffd3df',
  },
  shape: [
    ...CLOVER_BODY,
    ...CLOVER_LEAVES,
    ellipse(180, 97, 32),
    limbShape(CLOVER_STEM, 9),
    limbShape(CLOVER_WAVE, 17),
    limbShape(CLOVER_HOLD, 17),
    ...foot(124, 300, 0.9),
    ...foot(192, 300, 0.9),
  ],
  draw: (c) => (
    <>
      <MovePart moves={loop('fb-breathe', 2200)} origin="50% 100%">
        <MovePart moves={loop('fb-sway', 3200)} origin="88% 100%">
          <Limb line={CLOVER_STEM} fill={c.propShade} w={9} />
          {CLOVER_LEAVES.map((leaf) => (
            <Joined key={leaf} d={[leaf]} fill={c.prop} ink={11} />
          ))}
          {CLOVER_VEINS.map((vein) => (
            <Line key={vein} d={vein} w={5} colour={c.trim} />
          ))}
        </MovePart>
        <Joined d={CLOVER_BODY} fill={c.skin} />
        <path
          d="M74 194C84 218 120 226 158 226C196 226 232 218 242 194C240 226 202 240 158 240C114 240 76 226 74 194Z"
          fill={c.shade}
        />
        <ellipse cx="158" cy="247" rx="29" ry="12" fill={c.belly} />
        <Eye x={116} y={141} late={1500} />
        <Eye x={200} y={141} late={1500} />
        <g fill={c.cheek}>
          <ellipse cx="100" cy="190" rx="15" ry="9" />
          <ellipse cx="216" cy="190" rx="15" ry="9" />
        </g>
        <Line d="M128 184Q158 214 188 184" />
        <Limb line={CLOVER_WAVE} fill={c.skin} w={17} />
        <Limb line={CLOVER_HOLD} fill={c.skin} w={17} />
      </MovePart>
      <Joined d={foot(124, 300, 0.9)} fill={c.shade} ink={10} />
      <Joined d={foot(192, 300, 0.9)} fill={c.shade} ink={10} />
    </>
  ),
};

// ── 3 Pebble (Common): flat as a skipping stone, two more on its back ───────

const PEBBLE_BODY = [
  'M10 258C10 218 74 204 158 204C248 204 310 220 310 260C310 292 250 302 160 302C70 302 10 292 10 258Z',
  ellipse(82, 206, 27),
  ellipse(166, 206, 27),
];
const PEBBLES = [ellipse(246, 194, 36, 17), ellipse(241, 168, 21, 12)];

const pebble: FrogDrawing = {
  colours: {
    skin: '#a9adad',
    shade: '#868c8f',
    belly: '#eeeae0',
    cheek: BLUSH,
    prop: '#d9cdb9',
    propShade: '#b5a68f',
    trim: '#74797d',
  },
  shiny: {
    skin: '#e9a9a0',
    shade: '#c98078',
    belly: '#fff3e6',
    cheek: '#f4838c',
    prop: '#8fd0c4',
    propShade: '#5fa89c',
    trim: '#fbe0c8',
  },
  shape: [
    ...PEBBLE_BODY,
    ...PEBBLES,
    ...foot(40, 299),
    ...foot(280, 299),
    ...foot(102, 303, 0.8),
    ...foot(158, 303, 0.8),
  ],
  draw: (c) => (
    <>
      <MovePart moves={loop('fb-breathe', 3000)} origin="50% 100%">
        <MovePart moves={loop('fb-sway', 2800)} origin="50% 100%">
          <Joined d={[ellipse(241, 168, 21, 12)]} fill={c.propShade} ink={10} />
          <Joined d={[ellipse(246, 194, 36, 17)]} fill={c.prop} ink={11} />
          <Line d="M224 190Q232 184 244 183" w={5} colour={CREAM} />
        </MovePart>
        <Joined d={PEBBLE_BODY} fill={c.skin} />
        <path
          d="M10 260C22 282 84 288 160 288C236 288 298 282 310 260C310 292 250 302 160 302C70 302 10 292 10 260Z"
          fill={c.shade}
        />
        <path
          d="M74 299C82 282 104 276 130 276C156 276 178 284 186 301.6L130 301.6Z"
          fill={c.belly}
        />
        <g fill={CREAM} opacity=".5">
          <ellipse cx="68" cy="192" rx="9" ry="5" transform="rotate(-26 68 192)" />
          <ellipse cx="152" cy="192" rx="9" ry="5" transform="rotate(-26 152 192)" />
          <ellipse cx="37" cy="229" rx="5" ry="9" transform="rotate(44 37 229)" />
        </g>
        <g fill={c.trim}>
          <ellipse cx="248" cy="232" rx="8" ry="5" />
          <ellipse cx="274" cy="246" rx="5" ry="3.5" />
          <ellipse cx="226" cy="246" rx="4" ry="3" />
          <ellipse cx="124" cy="218" rx="5" ry="3.5" />
        </g>
        <Eye x={82} y={208} r={15} late={2300} />
        <Eye x={166} y={208} r={15} late={2300} />
        <g fill={c.cheek}>
          <ellipse cx="55" cy="252" rx="15" ry="9" />
          <ellipse cx="193" cy="252" rx="15" ry="9" />
        </g>
        <Line d="M80 246Q124 272 168 246" />
      </MovePart>
      <Joined d={foot(40, 299)} fill={c.shade} ink={10} />
      <Joined d={foot(280, 299)} fill={c.shade} ink={10} />
      <Joined d={foot(102, 303, 0.8)} fill={c.skin} ink={10} />
      <Joined d={foot(158, 303, 0.8)} fill={c.skin} ink={10} />
    </>
  ),
};

// ── 4 Biscuit (Common): a biscuit, eating a biscuit ─────────────────────────

/** A biscuit's crinkled edge; `bitten` crinkles are missing, up and to the left. */
const biscuitPath = (cx: number, cy: number, r: number, crinkles: number, bitten = 0) => {
  const step = (2 * Math.PI) / crinkles;
  const start = (-3 * Math.PI) / 4 + (bitten * step) / 2;
  const at = (i: number, far = r) =>
    `${(cx + far * Math.cos(start + i * step)).toFixed(1)} ${(cy + far * Math.sin(start + i * step)).toFixed(1)}`;
  const arc = (r * step * 0.8).toFixed(1);
  const edge = Array.from(
    { length: crinkles - bitten },
    (_, i) => `A${arc} ${arc} 0 0 1 ${at(i + 1)}`,
  ).join('');
  if (!bitten) return `M${at(0)}${edge}Z`;
  const tooth = (r * 0.34).toFixed(1);
  const bite = [
    at(crinkles - bitten * 0.72, r * 0.5),
    at(crinkles - bitten * 0.28, r * 0.5),
    at(crinkles),
  ].map((to) => `A${tooth} ${tooth} 0 0 0 ${to}`);
  return `M${at(0)}${edge}${bite.join('')}Z`;
};
const BISCUIT_BODY = [biscuitPath(152, 192, 104, 22), ellipse(102, 98, 33), ellipse(202, 98, 33)];
const BISCUIT_SNACK = biscuitPath(280, 197, 42, 14, 5);
const BISCUIT_CRUMBS = [ellipse(292, 297, 9, 7), ellipse(312, 303, 5, 4), ellipse(18, 300, 7, 5)];
const BISCUIT_HOLD: LimbLine = [222, 248, 242, 264, 274, 262, 281, 230];

const biscuit: FrogDrawing = {
  colours: {
    skin: '#e3b778',
    shade: '#c49253',
    belly: '#fbeed0',
    cheek: '#eda28c',
    prop: '#c98a4b',
    propShade: '#95602f',
    trim: '#f3d6a0',
  },
  shiny: {
    skin: '#b5e0c4',
    shade: '#86bd9d',
    belly: '#fffbe9',
    cheek: '#f6a9b8',
    prop: '#9a6250',
    propShade: '#6d4034',
    trim: '#fff6e2',
  },
  shape: [
    ...BISCUIT_BODY,
    BISCUIT_SNACK,
    ellipse(254, 232, 14),
    ...BISCUIT_CRUMBS,
    limbShape(BISCUIT_HOLD),
    ...foot(104, 299),
    ...foot(200, 299),
  ],
  draw: (c) => (
    <>
      <MovePart moves={loop('fb-breathe', 2500)} origin="50% 100%">
        <Joined d={BISCUIT_BODY} fill={c.skin} />
        <path
          d="M54 214C64 262 104 288 152 288C200 288 240 262 250 214C234 250 198 270 152 270C106 270 70 250 54 214Z"
          fill={c.shade}
          opacity=".6"
        />
        <ellipse cx="152" cy="246" rx="48" ry="34" fill={c.belly} />
        <g fill={c.shade}>
          <circle cx="152" cy="104" r="5" />
          <circle cx="132" cy="122" r="5" />
          <circle cx="172" cy="122" r="5" />
          <circle cx="64" cy="188" r="5" />
          <circle cx="234" cy="188" r="5" />
        </g>
        <Eye x={102} y={102} late={700} />
        <Eye x={202} y={102} late={700} />
        <g fill={c.cheek}>
          <ellipse cx="82" cy="158" rx="17" ry="10" />
          <ellipse cx="222" cy="158" rx="17" ry="10" />
        </g>
        <Line d="M122 154Q152 182 182 154" />
        <g fill={c.propShade}>
          <circle cx="190" cy="168" r="4.5" />
          <circle cx="178" cy="178" r="3.5" />
          <circle cx="198" cy="180" r="3" />
        </g>
        <Limb line={[86, 214, 84, 240, 96, 254, 120, 252]} fill={c.skin} />
        <MovePart moves={loop('fb-sway', 2500)} origin="45% 100%">
          <Joined d={[BISCUIT_SNACK]} fill={c.prop} ink={11} />
          <g fill={c.propShade}>
            <circle cx="295" cy="183" r="4.5" />
            <circle cx="282" cy="201" r="4.5" />
            <circle cx="304" cy="207" r="4.5" />
            <circle cx="264" cy="218" r="4.5" />
          </g>
        </MovePart>
        <circle cx="256" cy="240" r="7" fill={INK} />
        <Limb line={BISCUIT_HOLD} fill={c.skin} />
      </MovePart>
      <Joined d={foot(104, 299)} fill={c.shade} ink={10} />
      <Joined d={foot(200, 299)} fill={c.shade} ink={10} />
      <Joined d={BISCUIT_CRUMBS} fill={c.prop} ink={9} />
    </>
  ),
};

// ── 5 Dewdrop (Common): a drop of dew that grew eyes, on its leaf ───────────

const DEWDROP_BODY = [
  'M176 18C172 60 204 88 230 130C244 152 252 176 252 202C252 256 212 292 160 292C108 292 68 256 68 202C68 176 76 152 90 130C112 92 150 74 176 18Z',
  ellipse(92, 134, 27),
  ellipse(228, 134, 27),
];
const DEWDROP_LEAF =
  'M-8 296C30 264 96 256 164 258C232 260 290 274 326 258C322 292 252 308 164 308C96 308 34 308 -8 296Z';

const dewdrop: FrogDrawing = {
  colours: {
    skin: '#a5dcd6',
    shade: '#76bcb9',
    belly: '#e6f7f1',
    cheek: '#f0b3ab',
    prop: '#8fbf6a',
    propShade: '#6a994b',
    trim: CREAM,
  },
  shiny: {
    skin: '#d3b8f0',
    shade: '#a98bd0',
    belly: '#fbeffc',
    cheek: '#f59fc0',
    prop: '#f3b27a',
    propShade: '#cf8650',
    trim: CREAM,
  },
  shape: [...DEWDROP_BODY, DEWDROP_LEAF, ...foot(118, 292, 0.9), ...foot(202, 292, 0.9)],
  draw: (c) => (
    <>
      <Joined d={[DEWDROP_LEAF]} fill={c.prop} ink={11} />
      <Line d="M18 293C60 284 100 284 160 285C220 286 270 284 306 274" w={5} colour={c.propShade} />
      <MovePart moves={loop('fb-breathe', 2000)} origin="50% 100%">
        <Joined d={DEWDROP_BODY} fill={c.skin} />
        <path
          d="M250 178C246 236 210 270 156 270C116 270 86 252 70.6 225C80.3 266 115.8 292 160 292C212 292 252 256 252 202C252 194 251 186 250 178Z"
          fill={c.shade}
        />
        <ellipse cx="156" cy="240" rx="50" ry="28" fill={c.belly} />
        <g fill={c.trim}>
          <path d="M160 68C152 84 138 94 130 106C124 116 134 122 142 114C152 104 162 88 160 68Z" />
          <ellipse cx="128" cy="130" rx="6" ry="8" transform="rotate(30 128 130)" />
        </g>
        <Eye x={92} y={137} r={15} late={3000} />
        <Eye x={228} y={137} r={15} late={3000} />
        <g fill={c.cheek}>
          <ellipse cx="100" cy="188" rx="16" ry="10" />
          <ellipse cx="220" cy="188" rx="16" ry="10" />
        </g>
        <Line d="M130 180Q160 206 190 180" />
        <Limb line={[98, 216, 96, 234, 106, 246, 128, 244]} fill={c.skin} w={17} />
        <Limb line={[222, 216, 224, 234, 214, 246, 192, 244]} fill={c.skin} w={17} />
      </MovePart>
      <Joined d={foot(118, 292, 0.9)} fill={c.shade} ink={10} />
      <Joined d={foot(202, 292, 0.9)} fill={c.shade} ink={10} />
    </>
  ),
};

// ── 6 Fern (Common): crouching, a fiddlehead for a tail ─────────────────────

const FERN_BODY = [
  'M16 192C16 146 54 128 102 128C150 128 184 148 202 186C238 196 264 226 264 262C264 290 242 299 214 300C170 303 120 303 82 299C48 298 38 272 38 238C24 226 16 210 16 192Z',
  ellipse(62, 134, 30),
  ellipse(142, 134, 30),
];

/** The frond's middle: up the stem, then round and round, t from 0 to 1. */
const fernAt = (t: number): readonly [x: number, y: number] => {
  if (t < 0.4) {
    const [u, s] = [t / 0.4, 1 - t / 0.4];
    return [
      s * s * s * 226 + 3 * s * s * u * 292 + 3 * s * u * u * 276 + u * u * u * 270,
      s * s * s * 272 + 3 * s * s * u * 236 + 3 * s * u * u * 170 + u * u * u * 100,
    ];
  }
  const u = (t - 0.4) / 0.6;
  const r = 50 - 43.5 * u;
  const a = -u * 1.5 * 2 * Math.PI;
  return [220 + r * Math.cos(a), 100 + r * Math.sin(a)];
};
/** Which way it grows there, in degrees. */
const fernTurn = (t: number) => {
  const [ax, ay] = fernAt(t - 0.004);
  const [bx, by] = fernAt(t + 0.004);
  return (Math.atan2(by - ay, bx - ax) * 180) / Math.PI;
};
const FERN_FROND = (() => {
  const left: string[] = [];
  const right: string[] = [];
  for (let i = 0; i <= 150; i++) {
    const t = i / 150;
    const [x, y] = fernAt(t);
    const across = ((fernTurn(t) + 90) * Math.PI) / 180;
    const half = 12 - 2.5 * t;
    const [dx, dy] = [half * Math.cos(across), half * Math.sin(across)];
    left.push(`${(x - dx).toFixed(1)} ${(y - dy).toFixed(1)}`);
    right.unshift(`${(x + dx).toFixed(1)} ${(y + dy).toFixed(1)}`);
  }
  return `M${left.join('L')}L${right.join('L')}Z`;
})();
/** A leaflet, growing to the right from its foot. */
const LEAFLET = 'M-6 0C-4 -17 28 -19 36 -3C32 14 2 16 -6 0Z';
const FERN_LEAFLETS = [
  [0.17, 55, 1],
  [0.25, 55, 1],
  [0.33, 55, 0.95],
  [0.4, 55, 0.9],
  [0.443, 55, 0.85],
  [0.487, 55, 0.8],
  [0.53, 55, 0.75],
  [0.2, -60, 0.8],
  [0.28, -60, 0.7],
].map(([t = 0, lean = 0, size = 1]) => {
  const [x, y] = fernAt(t);
  return place(LEAFLET, x, y, fernTurn(t) + lean, size);
});
const FERN_TAIL = [...FERN_LEAFLETS, FERN_FROND, ellipse(...fernAt(1), 9)];
const FERN_ARM: LimbLine = [66, 236, 60, 252, 58, 268, 62, 288];

const fern: FrogDrawing = {
  colours: {
    skin: '#5c9463',
    shade: '#437550',
    belly: '#e9efcf',
    cheek: '#e0a48f',
    prop: '#a3c65f',
    propShade: '#7da142',
    trim: '#7fb27a',
  },
  shiny: {
    skin: '#d9775f',
    shade: '#b3543f',
    belly: '#ffeccb',
    cheek: '#ffb49c',
    prop: '#f5cf6b',
    propShade: '#d3a23c',
    trim: '#f0a083',
  },
  shape: [...FERN_BODY, ...FERN_TAIL, ...foot(62, 299), ...foot(222, 299, 1.15)],
  draw: (c) => (
    <>
      <MovePart moves={loop('fb-sway', 4200)} origin="40% 100%">
        <Joined d={FERN_TAIL} fill={c.prop} ink={11} />
      </MovePart>
      <MovePart moves={loop('fb-breathe', 2700)} origin="50% 100%">
        <Joined d={FERN_BODY} fill={c.skin} />
        <path
          d="M18 202C32 230 66 238 102 238C142 238 176 228 194 200C190 236 150 250 104 250C64 250 36 240 18 202Z"
          fill={c.shade}
        />
        <path
          d="M84 299.2C80 270 96 250 124 250C152 250 164 274 160 301.8Q122 302.5 84 299.2Z"
          fill={c.belly}
        />
        <g fill={c.trim}>
          <ellipse cx="222" cy="222" rx="9" ry="6" transform="rotate(35 222 222)" />
          <ellipse cx="240" cy="242" rx="6" ry="4" transform="rotate(45 240 242)" />
        </g>
        <Eye x={62} y={138} late={1900} />
        <Eye x={142} y={138} late={1900} />
        <g fill={c.cheek}>
          <ellipse cx="44" cy="190" rx="15" ry="9" />
          <ellipse cx="160" cy="190" rx="15" ry="9" />
        </g>
        <Line d="M66 184Q102 212 138 184" />
        <Line d="M174 286C168 256 190 238 214 242" />
      </MovePart>
      <Limb line={FERN_ARM} fill={c.skin} />
      <Joined d={foot(62, 299)} fill={c.shade} ink={10} />
      <Joined d={foot(222, 299, 1.15)} fill={c.shade} ink={10} />
    </>
  ),
};

export const FROGS_A: Readonly<Record<number, FrogDrawing>> = {
  2: clover,
  3: pebble,
  4: biscuit,
  5: dewdrop,
  6: fern,
};
