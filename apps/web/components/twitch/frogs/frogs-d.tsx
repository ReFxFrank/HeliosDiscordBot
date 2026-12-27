import { MovePart } from './motion';
import {
  CREAM,
  dropPath,
  ellipse,
  Eye,
  foot,
  GOLD,
  INK,
  Joined,
  Limb,
  limbShape,
  Line,
  loop,
  type FrogDrawing,
  type LimbLine,
} from './parts';

// ── Shapes these five share ─────────────────────────────────────────────────

/** An ellipse turned by `deg`. */
const tilted = (cx: number, cy: number, rx: number, ry: number, deg: number) => {
  const a = (deg * Math.PI) / 180;
  const x = rx * Math.cos(a);
  const y = rx * Math.sin(a);
  const arc = `A${rx} ${ry} ${deg} 1 0`;
  return `M${(cx - x).toFixed(1)} ${(cy - y).toFixed(1)}${arc} ${(cx + x).toFixed(1)} ${(cy + y).toFixed(1)}${arc} ${(cx - x).toFixed(1)} ${(cy - y).toFixed(1)}Z`;
};

/** A foot at the end of a leg pointing `deg` away from straight down. */
const turnedFoot = (x: number, y: number, deg: number) => {
  const a = (deg * Math.PI) / 180;
  const lobe = (dx: number, dy: number, rx: number, ry: number) =>
    tilted(
      x + dx * Math.cos(a) - dy * Math.sin(a),
      y + dx * Math.sin(a) + dy * Math.cos(a),
      rx,
      ry,
      deg % 180,
    );
  return [lobe(-15, 0, 11, 8.5), lobe(0, 3, 11, 8.5), lobe(15, 0, 11, 8.5), lobe(0, -5, 21, 11)];
};

/** A curve as a band of one width, round at both ends. */
const ribbon = ([x0, y0, x1, y1, x2, y2, x3, y3]: LimbLine, w: number) => {
  const left: string[] = [];
  const right: string[] = [];
  for (let i = 0; i <= 20; i++) {
    const t = i / 20;
    const s = 1 - t;
    const x = s * s * s * x0 + 3 * s * s * t * x1 + 3 * s * t * t * x2 + t * t * t * x3;
    const y = s * s * s * y0 + 3 * s * s * t * y1 + 3 * s * t * t * y2 + t * t * t * y3;
    const dx = s * s * (x1 - x0) + 2 * s * t * (x2 - x1) + t * t * (x3 - x2);
    const dy = s * s * (y1 - y0) + 2 * s * t * (y2 - y1) + t * t * (y3 - y2);
    const k = w / 2 / (Math.hypot(dx, dy) || 1);
    left.push(`${(x - dy * k).toFixed(1)} ${(y + dx * k).toFixed(1)}`);
    right.unshift(`${(x + dy * k).toFixed(1)} ${(y - dx * k).toFixed(1)}`);
  }
  const cap = `A${w / 2} ${w / 2} 0 0 0 `;
  return `M${left.join('L')}${cap}${right.join('L')}${cap}${left[0] ?? ''}Z`;
};

/** A petal or leaf: where it starts, how long, how wide, and its angle (0 is up, 90 is right). */
type Petal = readonly [x: number, y: number, long: number, wide: number, deg: number];

/** A point on a petal: `u` along it (0 to 1), `v` to its side. */
const onPetal =
  ([x, y, long, wide, deg]: Petal) =>
  (u: number, v: number) => {
    const a = (deg * Math.PI) / 180;
    const px = x + u * long * Math.sin(a) + v * wide * Math.cos(a);
    const py = y - u * long * Math.cos(a) + v * wide * Math.sin(a);
    return `${px.toFixed(1)} ${py.toFixed(1)}`;
  };

const petalPath = (petal: Petal) => {
  const p = onPetal(petal);
  return `M${p(0, 0)}C${p(0.25, 1)} ${p(0.7, 0.8)} ${p(1, 0)}C${p(0.7, -0.8)} ${p(0.25, -1)} ${p(0, 0)}Z`;
};

/** Only the last third of that petal. */
const petalTip = (petal: Petal) => {
  const p = onPetal(petal);
  return `M${p(0.645, 0.594)}C${p(0.772, 0.487)} ${p(0.895, 0.28)} ${p(1, 0)}C${p(0.895, -0.28)} ${p(0.772, -0.487)} ${p(0.645, -0.594)}Q${p(0.82, 0)} ${p(0.645, 0.594)}Z`;
};

// ── 19 Captain Reed (Epic): a paper boat for a hat, a cattail for an oar ────

const PAPER_HAT = 'M54 42L112 60L160 16L208 60L266 42L212 104H108Z';
const REED_COAT =
  'M104 164H216C238 192 248 238 244 266C216 280 104 280 76 266C72 238 82 192 104 164Z';
const REED_HEAD =
  'M66 132C66 98 108 84 160 84C212 84 254 98 254 132C254 166 210 182 160 182C110 182 66 166 66 132Z';
const REED_EYES = [ellipse(108, 94, 30), ellipse(212, 94, 30)];
const REED_LEGS = ['M104 262H138V298H104Z', 'M182 262H216V298H182Z'];
const REED_ARMS: readonly [LimbLine, LimbLine] = [
  [88, 210, 22, 198, 20, 262, 70, 255],
  [234, 214, 250, 222, 266, 212, 280, 198],
];
const CATTAIL_STEM = 'M289 22H293L296 306H286Z';
const CATTAIL_LEAF: Petal = [292, 286, 88, 14, 21];
const CATTAIL = 'M277 62C277 42 305 42 305 62V112C305 132 277 132 277 112Z';

const captainReed: FrogDrawing = {
  colours: {
    skin: '#79bd9d',
    shade: '#549a7d',
    belly: '#fff6e2',
    cheek: '#efab9d',
    prop: '#3d5390',
    propShade: '#2b3c6d',
    trim: '#b0713f',
  },
  shiny: {
    skin: '#f4b26a',
    shade: '#d68b45',
    belly: '#e2f3fb',
    cheek: '#ee8577',
    prop: '#a83f5b',
    propShade: '#7d2a43',
    trim: '#5d9fc4',
  },
  shape: [
    PAPER_HAT,
    REED_COAT,
    REED_HEAD,
    ...REED_EYES,
    ...REED_LEGS,
    ...REED_ARMS.map((arm) => limbShape(arm, 21)),
    ellipse(80, 255, 14, 13),
    ellipse(290, 190, 15),
    CATTAIL_STEM,
    petalPath(CATTAIL_LEAF),
    CATTAIL,
    ...foot(114, 299),
    ...foot(206, 299),
  ],
  draw: (c) => (
    <>
      <Joined d={REED_LEGS} fill={c.skin} />
      <Joined d={foot(114, 299)} fill={c.shade} ink={10} />
      <Joined d={foot(206, 299)} fill={c.shade} ink={10} />
      <MovePart moves={loop('fb-breathe', 3000)} origin="50% 100%">
        <Joined d={[REED_COAT]} fill={c.prop} />
        <path
          d="M76 250C104 264 216 264 244 250L244 266C216 280 104 280 76 266Z"
          fill={c.propShade}
        />
        <path d="M136 200H184L198 274Q160 280 122 275Z" fill={c.belly} />
        <Line d="M136 200L122 274M184 200L198 274" />
        <g fill={GOLD} stroke={INK} strokeWidth="4">
          <circle cx="114" cy="230" r="7" />
          <circle cx="110" cy="254" r="7" />
          <circle cx="206" cy="230" r="7" />
          <circle cx="210" cy="254" r="7" />
        </g>
        {/* The collar stands up around its neck. */}
        <Joined
          d={['M160 190L98 160L92 192L136 222Z', 'M160 190L222 160L228 192L184 222Z']}
          fill={c.prop}
          ink={11}
        />
        <Line d="M97 189L134 214L152 193M223 189L186 214L168 193" w={5} colour={GOLD} />
        <Joined d={[REED_HEAD]} fill={c.skin} />
        <path
          d="M69 146C78 172 118 182 160 182C202 182 242 172 251 146C234 164 200 170 160 170C120 170 86 164 69 146Z"
          fill={c.shade}
        />
        <MovePart moves={loop('fb-sway', 4200)} origin="50% 100%">
          <Joined d={[PAPER_HAT]} fill={c.belly} ink={11} />
          <path d="M160 16L208 60L160 74Z" fill={c.shade} opacity=".3" />
          <Line d="M112 60L160 74L208 60" w={5} />
          {/* Its badge: a little gold lily pad. */}
          <path
            d="M160 88L155 79A10 10 0 1 0 165 79Z"
            fill={GOLD}
            stroke={INK}
            strokeWidth="4"
            strokeLinejoin="round"
          />
        </MovePart>
        <Joined d={REED_EYES} fill={c.skin} ink={12} />
        <path d="M88 106L80 109L74 112L69 134H143V109Z" fill={c.skin} />
        <path d="M232 106L240 109L246 112L251 134H177V109Z" fill={c.skin} />
        <Eye x={108} y={97} late={1300} />
        <Eye x={212} y={97} late={1300} />
        <g fill={c.cheek}>
          <ellipse cx="90" cy="142" rx="16" ry="10" />
          <ellipse cx="230" cy="142" rx="16" ry="10" />
        </g>
        <Line d="M124 140Q160 168 196 140" />
      </MovePart>
      <MovePart moves={loop('fb-sway', 3400)} origin="0% 100%">
        <Joined d={[petalPath(CATTAIL_LEAF)]} fill={c.shade} ink={10} />
        <Line d="M301 262L316 224" w={4} colour={c.skin} />
      </MovePart>
      <Joined d={[CATTAIL_STEM]} fill={c.shade} ink={10} />
      <Joined d={[CATTAIL]} fill={c.trim} ink={11} />
      <g opacity=".5">
        <Line d="M286 66V98" w={5} colour={CREAM} />
      </g>
      <Limb line={REED_ARMS[0]} fill={c.prop} w={21} />
      <Limb line={REED_ARMS[1]} fill={c.prop} w={21} />
      <Joined d={[ellipse(290, 190, 14)]} fill={c.skin} ink={11} />
      <Joined d={[ellipse(80, 255, 14, 13)]} fill={c.skin} ink={11} />
      <Line d="M57 248L56 262" w={6} colour={GOLD} />
      <Line d="M265 201L273 212" w={6} colour={GOLD} />
    </>
  ),
};

// ── 20 Tealeaf (Epic): having a bath in somebody's tea ──────────────────────

const CUP_RIM = ellipse(146, 162, 112, 36);
const CUP_FRONT = 'M34 162A112 36 0 0 0 258 162C256 214 230 256 196 278H96C62 256 36 214 34 162Z';
const CUP_HANDLE: LimbLine = [244, 188, 326, 166, 326, 252, 222, 240];
const SAUCER =
  'M-4 284C-4 274 60 270 146 270C232 270 296 274 296 284C296 300 232 310 146 310C60 310 -4 300 -4 284Z';
const TEA_FROG = [
  'M68 156C64 118 96 98 146 98C196 98 228 118 224 156C222 170 190 176 146 176C102 176 70 170 68 156Z',
  ellipse(98, 96, 30),
  ellipse(194, 96, 30),
];
const TEA_HANDS = [80, 212].map((x) => [
  ellipse(x - 14, 197, 9, 11),
  ellipse(x, 201, 9, 11),
  ellipse(x + 14, 197, 9, 11),
  ellipse(x, 188, 21, 11),
]);
const SPRIG: readonly Petal[] = [
  [146, 70, 52, 17, -62],
  [146, 70, 52, 17, 62],
  [146, 70, 54, 18, 0],
];
const STEAM: readonly LimbLine[] = [
  [36, 122, 10, 96, 60, 74, 34, 44],
  [262, 116, 288, 92, 238, 66, 264, 34],
];
const TAG_STRING: LimbLine = [44, 186, 34, 192, 28, 202, 28, 214];
const TEA_TAG = 'M28 208L42 220V252H14V220Z';

const tealeaf: FrogDrawing = {
  colours: {
    skin: '#b3cd62',
    shade: '#8aa83e',
    belly: '#fff6e2',
    cheek: '#eda98f',
    prop: '#e79a94',
    propShade: '#c67470',
    trim: '#d18f45',
  },
  shiny: {
    skin: '#9fb6ee',
    shade: '#7089cf',
    belly: '#fff3cf',
    cheek: '#f3a3c4',
    prop: '#58b0a2',
    propShade: '#3a8679',
    trim: '#ee9ab2',
  },
  shape: [
    SAUCER,
    CUP_RIM,
    CUP_FRONT,
    limbShape(CUP_HANDLE, 18),
    ...TEA_FROG,
    'M142 74H150V104H142Z',
    ...SPRIG.map(petalPath),
    ...STEAM.map((curl) => ribbon(curl, 11)),
    ribbon(TAG_STRING, 5),
    TEA_TAG,
  ],
  draw: (c) => (
    <>
      {STEAM.map((curl, i) => (
        <MovePart key={curl[0]} moves={loop('fb-bob', 3200, i * 700)}>
          <Joined d={[ribbon(curl, 11)]} fill={CREAM} ink={10} />
        </MovePart>
      ))}
      <Joined d={[SAUCER]} fill={c.belly} ink={11} />
      <Line d="M28 292Q80 301 146 301Q212 301 264 292" w={5} colour={c.prop} />
      <Limb line={CUP_HANDLE} fill={c.prop} w={18} />
      <Joined d={[CUP_RIM]} fill={c.propShade} />
      <path d={ellipse(146, 165, 100, 27)} fill={c.trim} />
      <MovePart moves={loop('fb-breathe', 2800)} origin="50% 100%">
        <MovePart moves={loop('fb-sway', 3000)} origin="50% 100%">
          <Line d="M146 102V74" w={15} />
          <Joined d={SPRIG.map(petalPath)} fill={c.shade} ink={11} />
          <Line d="M146 102V74" w={5} colour={c.shade} />
          <Line d="M146 60V36M136 65L116 54M156 65L176 54" w={4} colour={c.skin} />
        </MovePart>
        <Joined d={TEA_FROG} fill={c.skin} />
        <g fill={CREAM} opacity=".5">
          <ellipse cx="82" cy="80" rx="10" ry="6" transform="rotate(-26 82 80)" />
          <ellipse cx="178" cy="80" rx="10" ry="6" transform="rotate(-26 178 80)" />
        </g>
        <Eye x={98} y={99} late={2100} />
        <Eye x={194} y={99} late={2100} />
        <g fill={c.cheek}>
          <ellipse cx="90" cy="140" rx="15" ry="9" />
          <ellipse cx="202" cy="140" rx="15" ry="9" />
        </g>
        <Line d="M116 138Q146 162 176 138" />
      </MovePart>
      <Joined d={[CUP_FRONT]} fill={c.prop} />
      <path
        d="M43 206C54 240 74 264 96 278H196C218 264 238 240 249 206C226 238 190 256 146 256C102 256 66 238 43 206Z"
        fill={c.propShade}
      />
      <g fill={c.belly}>
        <path d={petalPath([146, 246, 34, 13, 0])} />
        <path d={petalPath([142, 247, 32, 12, -58])} />
        <path d={petalPath([150, 247, 32, 12, 58])} />
      </g>
      {TEA_HANDS.map((hand) => (
        <Joined key={hand[0]} d={hand} fill={c.skin} ink={10} />
      ))}
      <Line d="M44 186C34 192 28 202 28 214" w={5} />
      <MovePart moves={loop('fb-sway', 2600)} origin="50% 0%">
        <Joined d={[TEA_TAG]} fill={c.belly} ink={10} />
        <path d={petalPath([28, 247, 24, 10, 0])} fill={c.shade} />
      </MovePart>
    </>
  ),
};

// ── 21 Snowdrop (Epic): out in the first snow, dressed for it ───────────────

/** A ball of fluff. */
const fluff = (x: number, y: number) => [
  ellipse(x, y, 21),
  ...Array.from({ length: 8 }, (_, i) => {
    const a = (Math.PI * i) / 4;
    return ellipse(Math.round(x + 18 * Math.cos(a)), Math.round(y + 18 * Math.sin(a)), 10.5);
  }),
];
const SNOW_BODY = 'M90 180C70 214 64 268 86 290C110 300 170 300 194 290C216 268 210 214 190 180Z';
const SNOW_HEAD = [
  'M52 118C52 82 90 66 140 66C190 66 228 82 228 118C228 160 190 178 140 178C90 178 52 160 52 118Z',
  ellipse(94, 68, 32),
  ellipse(186, 68, 32),
];
const MUFF_BAND: LimbLine = [48, 112, 58, 30, 222, 30, 232, 112];
const MUFFS = [fluff(46, 120), fluff(234, 120)];
const SCARF =
  'M70 160C100 178 180 178 210 160C228 168 228 194 214 202C180 222 100 222 66 202C52 194 52 168 70 160Z';
const SCARF_TAIL =
  'M84 176C56 166 36 192 -2 178L-8 188L2 194L-6 202L4 208L-2 218C38 230 58 210 90 208Z';
const SNOW =
  'M-8 298C-8 282 14 274 34 280C52 266 84 266 102 276H182C204 262 236 264 250 278C272 266 298 272 304 286C324 286 330 296 326 304C318 314 0 314 -8 298Z';
const SNOW_ARMS: readonly [LimbLine, LimbLine] = [
  [84, 226, 78, 250, 94, 262, 118, 254],
  [192, 234, 214, 252, 254, 246, 268, 214],
];
const SNOWDROP_STEM: LimbLine = [266, 246, 274, 180, 268, 88, 302, 120];
const SNOWDROP_PETALS: readonly Petal[] = [
  [302, 126, 52, 20, 208],
  [302, 126, 52, 20, 152],
  [302, 128, 56, 18, 180],
];

const snowdrop: FrogDrawing = {
  colours: {
    skin: '#c9e3f2',
    shade: '#98c1dc',
    belly: '#fffaf0',
    cheek: '#f2a6b4',
    prop: '#d6607a',
    propShade: '#aa4059',
    trim: '#6fae74',
  },
  shiny: {
    skin: '#d9ccf5',
    shade: '#ab98dc',
    belly: '#fff7dc',
    cheek: '#ffb795',
    prop: '#3f9f9b',
    propShade: '#2b7673',
    trim: '#e3b04b',
  },
  shape: [
    SNOW,
    SNOW_BODY,
    ...SNOW_HEAD,
    ribbon(MUFF_BAND, 14),
    'M112 54H168V70H112Z',
    ...MUFFS.flat(),
    SCARF,
    SCARF_TAIL,
    ...SNOW_ARMS.map((arm) => limbShape(arm)),
    ribbon(SNOWDROP_STEM, 7),
    ...SNOWDROP_PETALS.map(petalPath),
  ],
  draw: (c) => (
    <>
      <MovePart moves={loop('fb-breathe', 2700)} origin="50% 100%">
        <Joined d={[SNOW_BODY]} fill={c.skin} />
        <ellipse cx="140" cy="252" rx="42" ry="42" fill={c.belly} />
        <MovePart moves={loop('fb-sway', 2900)} origin="100% 50%">
          <Joined d={[SCARF_TAIL]} fill={c.prop} ink={11} />
          <Line d="M18 187V214M36 186V216M54 182V211" w={5} colour={c.propShade} />
        </MovePart>
        <Joined d={[ribbon(MUFF_BAND, 14)]} fill={c.prop} ink={11} />
        <Joined d={SNOW_HEAD} fill={c.skin} />
        <path
          d="M54 132C64 164 100 178 140 178C180 178 216 164 226 132C208 154 176 164 140 164C104 164 72 154 54 132Z"
          fill={c.shade}
        />
        <Eye x={94} y={71} late={2700} />
        <Eye x={186} y={71} late={2700} />
        <g fill={c.cheek}>
          <ellipse cx="98" cy="126" rx="14" ry="9" />
          <ellipse cx="182" cy="126" rx="14" ry="9" />
        </g>
        <Line d="M118 120Q140 142 162 120" />
        <Joined d={[SCARF]} fill={c.prop} ink={12} />
        <Line
          d="M78 177L74 195M98 184L95 205M119 188L118 209M140 189V211M161 188L162 209M182 184L185 205M202 177L206 195"
          w={6}
          colour={c.propShade}
        />
        {MUFFS.map((muff) => (
          <Joined key={muff[0]} d={muff} fill={c.cheek} ink={11} />
        ))}
      </MovePart>
      <Joined d={[SNOW]} fill={CREAM} ink={11} />
      <Line d="M20 298H70M250 300H296" w={6} colour={c.skin} />
      <Joined d={foot(104, 290)} fill={c.shade} ink={10} />
      <Joined d={foot(178, 290)} fill={c.shade} ink={10} />
      <Limb line={SNOW_ARMS[0]} fill={c.skin} />
      <Joined d={[ribbon(SNOWDROP_STEM, 7)]} fill={c.trim} ink={10} />
      <MovePart moves={loop('fb-sway', 2300)} origin="50% 0%">
        <Joined d={SNOWDROP_PETALS.slice(0, 2).map(petalPath)} fill={CREAM} ink={10} />
        <Joined d={SNOWDROP_PETALS.slice(2).map(petalPath)} fill={CREAM} ink={10} />
        <Joined d={[ellipse(302, 125, 9, 8)]} fill={c.trim} ink={9} />
      </MovePart>
      <Limb line={SNOW_ARMS[1]} fill={c.skin} />
    </>
  ),
};

// ── 22 Boogie (Epic): this is its song ──────────────────────────────────────

const BOOGIE_HEAD = [tilted(140, 126, 84, 50, -12), ellipse(86, 92, 30), ellipse(176, 73, 30)];
const BOOGIE_BODY = tilted(166, 210, 50, 60, -14);
const BOOGIE_LEGS: readonly [LimbLine, LimbLine] = [
  [158, 246, 162, 264, 152, 274, 146, 284],
  [194, 236, 226, 268, 262, 262, 284, 226],
];
const BOOGIE_ARMS: readonly [LimbLine, LimbLine] = [
  [124, 202, 92, 236, 60, 238, 34, 216],
  [204, 178, 250, 182, 264, 136, 266, 88],
];
const HEADBAND: LimbLine = [57, 140, 34, 33, 199, -2, 221, 105];
const EAR_CUPS = [tilted(54, 142, 21, 33, -12), tilted(225, 105, 21, 33, -12)];
const KICKED_FOOT = turnedFoot(290, 215, 211);
const NOTES = [
  [
    tilted(300, 74, 10, 8, -20),
    'M304 72V30H309V72Z',
    'M304 30C308 42 324 42 322 60C316 52 310 50 304 50Z',
  ],
  [
    tilted(2, 86, 9, 7, -20),
    tilted(30, 78, 9, 7, -20),
    'M6 84V46H11V84Z',
    'M34 76V38H39V76Z',
    'M6 46L39 38V50L6 58Z',
  ],
];

const boogie: FrogDrawing = {
  colours: {
    skin: '#e2659c',
    shade: '#b94479',
    belly: '#ffe6ee',
    cheek: '#ffb09a',
    prop: '#56469c',
    propShade: '#3a2e74',
    trim: '#ffd45e',
  },
  shiny: {
    skin: '#56c7d6',
    shade: '#2f9bb0',
    belly: '#fff8d6',
    cheek: '#f7a6c4',
    prop: '#f08a4b',
    propShade: '#c2612a',
    trim: '#c6e86b',
  },
  shape: [
    ...BOOGIE_HEAD,
    BOOGIE_BODY,
    ...BOOGIE_LEGS.map((leg) => limbShape(leg, 26)),
    ...BOOGIE_ARMS.map((arm) => limbShape(arm, 22)),
    ribbon(HEADBAND, 14),
    ...EAR_CUPS,
    ...KICKED_FOOT,
    ...foot(142, 299),
    ...NOTES.flat(),
  ],
  draw: (c) => (
    <>
      {NOTES.map((note, i) => (
        <MovePart key={note[0]} moves={loop('fb-bob', 1200, i * 300)}>
          <Joined d={note} fill={c.trim} ink={10} />
        </MovePart>
      ))}
      {/* All of it swings on the foot it stands on. */}
      <MovePart moves={loop('fb-sway', 1200)} origin="42% 100%">
        <Joined d={[BOOGIE_BODY]} fill={c.skin} />
        <path d={tilted(163, 200, 28, 32, -14)} fill={c.belly} />
        <Limb line={BOOGIE_LEGS[0]} fill={c.skin} w={26} />
        <Limb line={BOOGIE_LEGS[1]} fill={c.skin} w={26} />
        <Joined d={foot(142, 299)} fill={c.shade} ink={10} />
        <Joined d={KICKED_FOOT} fill={c.shade} ink={10} />
        <Limb line={BOOGIE_ARMS[0]} fill={c.skin} w={22} />
        <Limb line={BOOGIE_ARMS[1]} fill={c.skin} w={22} />
        <Joined d={[ribbon(HEADBAND, 14)]} fill={c.prop} ink={11} />
        <Joined d={BOOGIE_HEAD} fill={c.skin} />
        <g transform="rotate(-12 140 126)">
          <path
            d="M58 138C70 164 102 176 140 176C178 176 210 164 222 138C204 154 176 162 140 162C104 162 76 154 58 138Z"
            fill={c.shade}
          />
          <g fill={c.cheek}>
            <ellipse cx="94" cy="132" rx="15" ry="9" />
            <ellipse cx="186" cy="132" rx="15" ry="9" />
          </g>
          <path
            d="M114 122Q140 130 166 122Q164 152 140 152Q116 152 114 122Z"
            fill={INK}
            stroke={INK}
            strokeWidth="6"
            strokeLinejoin="round"
          />
          <path d="M123 143Q140 131 157 143Q152 152 140 152Q128 152 123 143Z" fill={c.cheek} />
        </g>
        <Joined d={EAR_CUPS} fill={c.prop} ink={12} />
        <path d={tilted(52, 142, 10, 20, -12)} fill={c.trim} />
        <path d={tilted(228, 105, 10, 20, -12)} fill={c.trim} />
        <Eye x={87} y={95} late={500} />
        <Eye x={176} y={76} late={500} />
      </MovePart>
    </>
  ),
};

// ── 24 Lotus Regent (Legendary): the whole pond bows ────────────────────────

const LOTUS_CROWN: readonly Petal[] = [
  [160, 112, 104, 28, -62],
  [160, 112, 104, 28, 62],
  [160, 112, 102, 30, -33],
  [160, 112, 102, 30, 33],
  [160, 114, 95, 30, 0],
];
const CROWN_BAND: LimbLine = [141, 105, 150, 111, 170, 111, 179, 105];
const LOTUS_BACK: readonly Petal[] = [
  [148, 308, 146, 30, -84],
  [172, 308, 146, 30, 84],
  [138, 308, 112, 36, -64],
  [182, 308, 112, 36, 64],
];
const LOTUS_FRONT: readonly Petal[] = [
  [104, 312, 62, 34, -38],
  [216, 312, 62, 34, 38],
  [160, 313, 54, 40, 0],
];
/** The scalloped hem of the cape, down one side from the shoulder: x from the middle, y. */
const HEM = [
  [118, 168],
  [146, 200],
  [156, 238],
  [132, 266],
  [96, 270],
  [60, 266],
] as const;
/** The lily pad cape, `k` times its size, so a smaller one leaves a rim. */
const cape = (k: number) => {
  const at = (x: number, y: number) =>
    `${(160 + x * k).toFixed(1)} ${(196 + (y - 196) * k).toFixed(1)}`;
  const side = (way: 1 | -1) => {
    const [top, ...rest] = HEM;
    const hem = rest.map(
      ([x, y]) => `A${24 * k} ${24 * k} 0 0 ${way > 0 ? 1 : 0} ${at(x * way, y)}`,
    );
    return `M${at(0, 160)}C${at(40 * way, 152)} ${at(80 * way, 152)} ${at(top[0] * way, top[1])}${hem.join('')}L${at(0, 266)}Z`;
  };
  return [side(-1), side(1)];
};
const REGENT_BODY = 'M96 178C74 212 72 258 90 290H230C248 258 246 212 224 178Z';
const REGENT_HEAD =
  'M72 148C72 118 110 104 160 104C210 104 248 118 248 148C248 180 208 194 160 194C112 194 72 180 72 148Z';
const REGENT_EYES = [ellipse(108, 114, 30), ellipse(212, 114, 30)];
const REGENT_ARMS: readonly [LimbLine, LimbLine] = [
  [92, 224, 84, 250, 104, 262, 142, 254],
  [228, 224, 236, 250, 216, 262, 178, 254],
];
/** Gold dew in the air around it. */
const DEW: readonly (readonly [x: number, y: number, s: number])[] = [
  [20, 114, 0.55],
  [40, 62, 0.75],
  [280, 62, 0.75],
  [300, 114, 0.55],
];

const lotusRegent: FrogDrawing = {
  colours: {
    skin: '#35a472',
    shade: '#1d7350',
    belly: '#e9f4cd',
    cheek: '#f0a3a0',
    prop: '#f6afc3',
    propShade: '#dd7f9f',
    trim: GOLD,
  },
  shiny: {
    skin: '#8d7be0',
    shade: '#5a48ab',
    belly: '#ffeef6',
    cheek: '#f79fc0',
    prop: '#a5e6df',
    propShade: '#66bdb9',
    trim: '#ffe38a',
  },
  shape: [
    ...LOTUS_CROWN.map(petalPath),
    ...LOTUS_BACK.map(petalPath),
    ...LOTUS_FRONT.map(petalPath),
    ...cape(1),
    REGENT_BODY,
    'M120 284H200V304H120Z',
    REGENT_HEAD,
    ...REGENT_EYES,
    ...DEW.map((dew) => dropPath(...dew)),
  ],
  draw: (c) => (
    <>
      {DEW.map((dew, i) => (
        <MovePart key={dew[0]} moves={loop('fb-bob', 2600, i * 500)}>
          <Joined d={[dropPath(...dew)]} fill={c.trim} ink={9} />
        </MovePart>
      ))}
      <Joined d={cape(1)} fill={c.trim} />
      {cape(0.93).map((half) => (
        <path key={half} d={half} fill={c.shade} />
      ))}
      <Line
        d="M96 182Q56 184 32 206M92 196Q52 206 24 238M88 214Q60 232 44 258M224 182Q264 184 288 206M228 196Q268 206 296 238M232 214Q260 232 276 258"
        w={5}
        colour={c.skin}
      />
      {LOTUS_BACK.map((petal) => (
        <Joined key={petal[0]} d={[petalPath(petal)]} fill={c.propShade} ink={11} />
      ))}
      <MovePart moves={loop('fb-breathe', 3600)} origin="50% 100%">
        <Joined d={[REGENT_BODY]} fill={c.skin} />
        <ellipse cx="160" cy="258" rx="46" ry="40" fill={c.belly} />
        {/* The cape closes under its chin. */}
        <Joined
          d={['M88 176C116 200 204 200 232 176L240 196C208 224 112 224 80 196Z']}
          fill={c.shade}
          ink={11}
        />
        <Line d="M84 195C114 218 206 218 236 195" w={5} colour={c.trim} />
        <Joined d={[REGENT_HEAD]} fill={c.skin} />
        <path
          d="M74 158C84 184 120 194 160 194C200 194 236 184 246 158C230 176 200 182 160 182C120 182 90 176 74 158Z"
          fill={c.shade}
        />
        {LOTUS_CROWN.map((petal) => (
          <g key={petal[4]}>
            <Joined d={[petalPath(petal)]} fill={c.prop} ink={11} />
            <path d={petalTip(petal)} fill={c.trim} />
          </g>
        ))}
        <Joined d={REGENT_EYES} fill={c.skin} ink={12} />
        <path d="M118 114H202L236 121L242 129L246 141V156H74V141L78 129L84 121Z" fill={c.skin} />
        <Joined d={[ribbon(CROWN_BAND, 9)]} fill={c.trim} ink={10} />
        {[108, 212].map((x) => (
          <g key={x}>
            <Eye x={x} y={118} late={1700} />
            <path
              d={`M${x - 21} 119Q${x} 100 ${x + 21} 119Q${x} 78 ${x - 21} 119Z`}
              fill={c.shade}
            />
            <Line d={`M${x - 21} 119Q${x} 100 ${x + 21} 119`} />
          </g>
        ))}
        <g fill={c.cheek}>
          <ellipse cx="92" cy="154" rx="15" ry="9" />
          <ellipse cx="228" cy="154" rx="15" ry="9" />
        </g>
        <Line d="M128 152Q160 174 192 152" />
        {/* The clasp: a gold bud with a pink heart. */}
        <Joined d={[ellipse(160, 208, 15)]} fill={c.trim} ink={10} />
        <circle cx="160" cy="208" r="6.5" fill={c.propShade} />
      </MovePart>
      {LOTUS_FRONT.map((petal) => (
        <Joined key={petal[0]} d={[petalPath(petal)]} fill={c.prop} ink={11} />
      ))}
      <Limb line={REGENT_ARMS[0]} fill={c.skin} />
      <Limb line={REGENT_ARMS[1]} fill={c.skin} />
    </>
  ),
};

export const FROGS_D: Readonly<Record<number, FrogDrawing>> = {
  19: captainReed,
  20: tealeaf,
  21: snowdrop,
  22: boogie,
  24: lotusRegent,
};
