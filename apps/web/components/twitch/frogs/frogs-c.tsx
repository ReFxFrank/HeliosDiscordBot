import { MovePart } from './motion';
import {
  BLUSH,
  CREAM,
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

/** Points around (x, y), turned by `deg` and joined into one filled path. */
const turned = (
  x: number,
  y: number,
  deg: number,
  points: readonly (readonly [number, number])[],
) => {
  const cos = Math.cos((deg * Math.PI) / 180);
  const sin = Math.sin((deg * Math.PI) / 180);
  const at = points.map(
    ([px, py]) => `${(x + px * cos - py * sin).toFixed(1)} ${(y + px * sin + py * cos).toFixed(1)}`,
  );
  return `M${at.join('L')}Z`;
};

/** A petal or leaf growing from (x, y): `long` towards `deg` (0 = up), `wide` at its fullest. */
const petal = (x: number, y: number, deg: number, long: number, wide: number) => {
  const cos = Math.cos((deg * Math.PI) / 180);
  const sin = Math.sin((deg * Math.PI) / 180);
  const at = (px: number, py: number) =>
    `${(x + px * cos + py * sin).toFixed(1)} ${(y + px * sin - py * cos).toFixed(1)}`;
  const w = wide / 2;
  return `M${at(0, 0)}C${at(-w * 1.3, long * 0.25)} ${at(-w * 1.15, long * 0.8)} ${at(0, long)}C${at(w * 1.15, long * 0.8)} ${at(w * 1.3, long * 0.25)} ${at(0, 0)}Z`;
};

/** A stem, a handle or a curl of steam: a limb with both its ends round. */
const Tube = ({
  line,
  fill,
  w,
  ink = 10,
}: {
  line: LimbLine;
  fill: string;
  w: number;
  ink?: number;
}) => {
  const [x, y, x1, y1, x2, y2, x3, y3] = line;
  const d = `M${x} ${y}C${x1} ${y1} ${x2} ${y2} ${x3} ${y3}`;
  return (
    <>
      <Line d={d} w={w + ink} />
      <Line d={d} w={w} colour={fill} />
    </>
  );
};

// ── 13 Marmalade (Rare): in the jar, up to the chin ─────────────────────────

const MARMALADE_HEAD = [
  'M36 128C36 84 82 68 138 68C194 68 240 84 240 128C240 160 226 190 200 196H76C50 190 36 160 36 128Z',
  ellipse(84, 68, 35),
  ellipse(192, 68, 35),
];
const JAR =
  'M60 192C44 200 34 212 34 230V272C34 292 46 302 66 302H210C230 302 242 292 242 272V230C242 212 232 200 216 192Z';
const JAR_RIM =
  'M60 172H216C224 172 228 177 228 184C228 191 224 196 216 196H60C52 196 48 191 48 184C48 177 52 172 60 172Z';
const JAM =
  'M43 226C60 218 82 232 104 229C132 226 160 234 186 228C206 220 222 222 233 226V270C233 286 224 293 208 293H68C52 293 43 286 43 270Z';
const DOLLOP =
  'M112 68C112 52 124 44 138 44C154 44 164 53 164 68C164 80 153 81 151 74C149 69 143 71 143 77V84C143 94 130 94 130 84V80C130 73 124 72 123 78C120 85 112 80 112 68Z';
/** The lid, leaning on the jar: its edge shows behind its face. */
const LID = ellipse(280, 260, 33, 39);
const LID_EDGE = ellipse(291, 262, 33, 39);
const MARMALADE_ARMS: readonly LimbLine[] = [
  [66, 166, 58, 180, 56, 198, 62, 214],
  [210, 166, 218, 180, 220, 198, 214, 214],
];

const marmalade: FrogDrawing = {
  colours: {
    skin: '#f6b46c',
    shade: '#dd8f45',
    belly: '#fdeccb',
    cheek: '#ee8f78',
    prop: '#e27a24',
    propShade: '#b9561a',
    trim: '#8fb98a',
  },
  shiny: {
    skin: '#aab6f2',
    shade: '#7f8cd6',
    belly: '#f0f2ff',
    cheek: '#f0a0c4',
    prop: '#7a4fb8',
    propShade: '#573391',
    trim: '#f7c66a',
  },
  shape: [
    ...MARMALADE_HEAD,
    JAR,
    JAR_RIM,
    DOLLOP,
    LID,
    LID_EDGE,
    ...MARMALADE_ARMS.map((arm) => limbShape(arm)),
  ],
  draw: (c) => (
    <>
      <Joined d={[LID_EDGE, LID]} fill={c.trim} ink={11} />
      <path d={LID_EDGE} fill={INK} opacity=".25" />
      <path d={LID} fill={c.trim} stroke={INK} strokeWidth="5" />
      <ellipse
        cx="280"
        cy="260"
        rx="21"
        ry="27"
        fill="none"
        stroke={INK}
        strokeWidth="5"
        opacity=".3"
      />
      <Line d="M266 246Q269 239 276 236" w={6} colour="rgba(255,250,240,.75)" />
      <MovePart moves={loop('fb-breathe', 2700)} origin="50% 100%">
        <Joined d={MARMALADE_HEAD} fill={c.skin} />
        <path
          d="M39 142C52 164 90 174 138 174C186 174 224 164 237 142C232 172 220 190 200 196H76C56 190 44 172 39 142Z"
          fill={c.shade}
        />
        <Eye x={84} y={72} late={1300} />
        <Eye x={192} y={72} late={1300} />
        <g fill={c.cheek}>
          <ellipse cx="62" cy="128" rx="17" ry="10" />
          <ellipse cx="214" cy="128" rx="17" ry="10" />
        </g>
        <Line d="M104 122Q138 152 172 122" />
        <Joined d={[DOLLOP]} fill={c.prop} ink={10} />
        <Line d="M123 61Q127 54 135 53" w={5} colour="rgba(255,250,240,.65)" />
      </MovePart>
      <Joined d={[JAR]} fill="#dff0ee" />
      <path d={JAM} fill={c.prop} />
      <path
        d="M43 256C60 276 98 282 138 282C178 282 216 276 233 256V270C233 286 224 293 208 293H68C52 293 43 286 43 270Z"
        fill={c.propShade}
      />
      <Line d="M206 240Q220 242 218 254M60 246Q58 258 68 262" w={6} colour={c.skin} />
      <MovePart moves={loop('fb-bubble', 3000, 500)}>
        <circle cx="212" cy="274" r="5" fill={c.skin} />
      </MovePart>
      <rect
        x="90"
        y="226"
        width="96"
        height="54"
        rx="9"
        fill={CREAM}
        stroke={INK}
        strokeWidth="6"
      />
      <rect
        x="99"
        y="235"
        width="78"
        height="36"
        rx="4"
        fill="none"
        stroke={c.trim}
        strokeWidth="4"
      />
      <Joined d={[JAR_RIM]} fill="#dff0ee" ink={11} />
      <Line d="M92 183H150" w={6} colour={CREAM} />
      <Line d="M50 236V262" w={7} colour="rgba(255,250,240,.8)" />
      {MARMALADE_ARMS.map((arm) => (
        <Limb key={arm[0]} line={arm} fill={c.skin} />
      ))}
    </>
  ),
};

// ── 14 Parcel (Rare): a letter for you ──────────────────────────────────────

const PARCEL_BODY = [
  'M62 124C62 82 100 66 150 66C200 66 238 82 238 124C238 152 222 168 222 196C228 240 216 274 150 274C84 274 72 240 78 196C78 168 62 152 62 124Z',
  ellipse(94, 72, 32),
  ellipse(206, 72, 32),
  'M84 246H138V298H96C96 276 92 260 84 246Z',
  'M162 246H216C208 260 204 276 204 298H162Z',
];
const POST_CAP = 'M102 24C110 10 190 10 198 24C202 36 192 44 183 53H117C108 44 98 36 102 24Z';
const POST_PEAK = 'M116 57C128 52 172 52 184 57C186 69 170 75 150 75C130 75 114 69 116 57Z';
const LETTER = [
  [-34, -23],
  [34, -23],
  [34, 23],
  [-34, 23],
] as const;
const SATCHEL =
  'M28 214H104C110 214 113 218 113 224V262C113 272 106 278 96 278H36C26 278 19 272 19 262V224C19 218 22 214 28 214Z';
const PARCEL_WAVE: LimbLine = [212, 204, 244, 204, 264, 172, 268, 134];
const PARCEL_REST: LimbLine = [90, 196, 80, 210, 84, 230, 100, 240];

/** An envelope with a leaf pressed into its wax, around its own middle. */
const Envelope = ({ seal }: { seal: string }) => (
  <>
    <Joined d={[turned(0, 0, 0, LETTER)]} fill={CREAM} ink={10} />
    <Line d="M-32 -20L0 5L32 -20" w={5} />
    <path d={petal(-1, 15, 12, 25, 18)} fill={seal} stroke={INK} strokeWidth="4" />
    <Line d="M0 10L3 0" w={2.5} />
  </>
);

const parcel: FrogDrawing = {
  colours: {
    skin: '#5fb5a2',
    shade: '#40907f',
    belly: '#e6f5df',
    cheek: '#f0a898',
    prop: '#d9985a',
    propShade: '#a9692f',
    trim: '#cf5f4e',
  },
  shiny: {
    skin: '#f6cf73',
    shade: '#d9a544',
    belly: '#fffbe6',
    cheek: '#f2a08c',
    prop: '#93cfd6',
    propShade: '#4f99a6',
    trim: '#5a68b8',
  },
  shape: [
    ...PARCEL_BODY,
    POST_CAP,
    POST_PEAK,
    SATCHEL,
    turned(48, 208, -14, LETTER),
    turned(284, 98, 14, LETTER),
    limbShape(PARCEL_WAVE),
    limbShape(PARCEL_REST),
    ...foot(114, 300, 0.95),
    ...foot(186, 300, 0.95),
  ],
  draw: (c) => (
    <>
      <MovePart moves={loop('fb-breathe', 2500)} origin="50% 100%">
        <Joined d={PARCEL_BODY} fill={c.skin} />
        <path
          d="M65 138C84 160 112 166 150 166C188 166 216 160 235 138C230 156 222 170 222 184C200 180 178 178 150 178C122 178 100 180 78 184C78 170 70 156 65 138Z"
          fill={c.shade}
          opacity=".7"
        />
        <ellipse cx="150" cy="232" rx="48" ry="36" fill={c.belly} />
        <Eye x={92} y={76} late={2100} />
        <Eye x={208} y={76} late={2100} />
        <g fill={c.cheek}>
          <ellipse cx="86" cy="126" rx="16" ry="10" />
          <ellipse cx="214" cy="126" rx="16" ry="10" />
        </g>
        <path
          d="M126 118Q150 112 174 118Q172 144 150 144Q128 144 126 118Z"
          fill="#7b2f33"
          stroke={INK}
          strokeWidth="6"
          strokeLinejoin="round"
        />
        <Joined d={[POST_CAP]} fill={c.trim} ink={11} />
        <Line d="M120 47H180" w={8} colour={CREAM} />
        <Joined d={[POST_PEAK]} fill={c.propShade} ink={10} />
        <circle cx="150" cy="32" r="9" fill={GOLD} stroke={INK} strokeWidth="5" />
        {/* The strap, with the bag on its end. */}
        <Line d="M229 160L92 224" w={21} />
        <Line d="M229 160L92 224" w={10} colour={c.propShade} />
      </MovePart>
      <g transform="translate(48 208) rotate(-14)">
        <Envelope seal={c.trim} />
      </g>
      <Joined d={[SATCHEL]} fill={c.prop} ink={11} />
      <path
        d="M28 214H104C110 214 113 218 113 224V236C102 252 84 256 66 256C48 256 30 252 19 236V224C19 218 22 214 28 214Z"
        fill={c.propShade}
      />
      <Line d="M19 236C30 252 48 256 66 256C84 256 102 252 113 236" w={5} />
      <circle cx="58" cy="252" r="7" fill={GOLD} stroke={INK} strokeWidth="5" />
      <Joined d={foot(114, 300, 0.95)} fill={c.shade} ink={10} />
      <Joined d={foot(186, 300, 0.95)} fill={c.shade} ink={10} />
      <Limb line={PARCEL_REST} fill={c.skin} />
      {/* The letter waves about the hand that holds it. */}
      <MovePart moves={loop('fb-wave', 3200, 400)} origin="29% 100%">
        <g transform="translate(284 98) rotate(14)">
          <Envelope seal={c.trim} />
        </g>
      </MovePart>
      <Limb line={PARCEL_WAVE} fill={c.skin} />
    </>
  ),
};

// ── 15 Bluebell (Rare): in a bonnet that grew that way ──────────────────────

const BLUEBELL_HEAD = [
  'M78 162C78 124 112 110 160 110C208 110 242 124 242 162C242 200 206 214 160 214C114 214 78 200 78 162Z',
  ellipse(108, 116, 28),
  ellipse(212, 116, 28),
];
/** The bell from its stem down to two curled tips, one more petal on the forehead. */
const BELL =
  'M160 38C210 38 236 62 244 102C250 134 268 152 306 148C304 184 270 206 236 198C242 160 234 134 214 122C202 112 182 104 160 126C138 104 118 112 106 122C86 134 78 160 84 198C50 206 16 184 14 148C52 152 70 134 76 102C84 62 110 38 160 38Z';
const BELL_STEM: LimbLine = [160, 44, 154, 18, 184, 10, 194, 29];
const BELL_PETALS = [petal(100, 172, 240, 78, 74), petal(220, 172, 120, 78, 74)];
const LEAF_COLLAR = (
  [
    [112, 216],
    [208, 144],
    [134, 198],
    [186, 162],
    [160, 180],
  ] as const
).map(([x, deg]) => petal(x, 198, deg, 46, 38));
const BLUEBELL_BODY =
  'M110 204C94 240 90 280 110 294C128 304 192 304 210 294C230 280 226 240 210 204Z';
const BLUEBELL_ARMS: readonly LimbLine[] = [
  [116, 240, 112, 262, 128, 272, 148, 269],
  [204, 240, 208, 262, 192, 272, 172, 269],
];

const bluebell: FrogDrawing = {
  colours: {
    skin: '#b9d99b',
    shade: '#90b873',
    belly: '#fbf6e0',
    cheek: BLUSH,
    prop: '#8a90e0',
    propShade: '#646ac0',
    trim: '#5f9c69',
  },
  shiny: {
    skin: '#fbe3a6',
    shade: '#e3bd6c',
    belly: '#fffdf0',
    cheek: '#f5a58f',
    prop: '#f293ad',
    propShade: '#cf6685',
    trim: '#5fb3a8',
  },
  shape: [
    ...BLUEBELL_HEAD,
    BELL,
    ...BELL_PETALS,
    ...LEAF_COLLAR,
    BLUEBELL_BODY,
    limbShape(BELL_STEM, 12),
    ...BLUEBELL_ARMS.map((arm) => limbShape(arm, 18)),
    ...foot(122, 300, 0.95),
    ...foot(198, 300, 0.95),
  ],
  draw: (c) => (
    <>
      <MovePart moves={loop('fb-breathe', 2900)} origin="50% 100%">
        <Joined d={[BLUEBELL_BODY]} fill={c.skin} />
        <ellipse cx="160" cy="276" rx="36" ry="24" fill={c.belly} />
        {BLUEBELL_ARMS.map((arm) => (
          <Limb key={arm[0]} line={arm} fill={c.skin} w={18} />
        ))}
        <MovePart moves={loop('fb-sway', 4200)} origin="50% 100%">
          <Tube line={BELL_STEM} fill={c.trim} w={12} />
          <Joined d={BELL_PETALS} fill={c.propShade} ink={11} />
          {LEAF_COLLAR.map((p) => (
            <Joined key={p} d={[p]} fill={c.trim} ink={9} />
          ))}
          <Joined d={BLUEBELL_HEAD} fill={c.skin} ink={12} />
          <path
            d="M80 176C92 200 124 206 160 206C196 206 228 200 240 176C232 204 200 214 160 214C120 214 88 204 80 176Z"
            fill={c.shade}
          />
          <Joined d={[BELL]} fill={c.prop} ink={12} />
          <Line
            d="M136 52Q112 70 104 98M184 52Q208 70 216 98M160 54V104"
            w={6}
            colour={c.propShade}
          />
          <Line d="M30 164Q48 182 72 184M290 164Q272 182 248 184" w={6} colour={c.propShade} />
          {/* Its eyes, on their bumps, in front of the brim. */}
          <Joined d={[ellipse(108, 116, 28)]} fill={c.skin} ink={12} />
          <Joined d={[ellipse(212, 116, 28)]} fill={c.skin} ink={12} />
          <path d="M97 120H133L138 156H90Z" fill={c.skin} />
          <path d="M187 120H223L230 156H182Z" fill={c.skin} />
          <Eye x={108} y={118} late={600} />
          <Eye x={212} y={118} late={600} />
          <g fill={c.cheek}>
            <ellipse cx="106" cy="168" rx="14" ry="9" />
            <ellipse cx="214" cy="168" rx="14" ry="9" />
          </g>
          <Line d="M134 164Q160 188 186 164" />
        </MovePart>
      </MovePart>
      <Joined d={foot(122, 300, 0.95)} fill={c.shade} ink={10} />
      <Joined d={foot(198, 300, 0.95)} fill={c.shade} ink={10} />
    </>
  ),
};

// ── 16 Mocha (Rare): made this one just for you ─────────────────────────────

const MOCHA_BODY = [
  'M90 126C88 84 128 70 182 70C236 70 276 84 274 126C274 152 262 170 264 196C270 230 276 252 270 274C262 298 226 300 182 300C138 300 102 298 94 274C88 252 94 230 100 196C102 170 90 152 90 126Z',
  ellipse(128, 74, 34),
  ellipse(236, 74, 34),
];
const APRON =
  'M142 186H222L228 216C244 220 256 224 260 228C264 262 262 284 252 298C206 301 158 301 112 298C102 284 100 262 104 228C108 224 120 220 136 216Z';
const MUG = [
  'M18 184H88V228C88 244 78 250 66 250H40C28 250 18 244 18 228Z',
  ellipse(53, 184, 35, 17),
];
const MUG_HANDLE: LimbLine = [22, 198, -10, 194, -10, 238, 24, 234];
const STEAM: readonly LimbLine[] = [
  [40, 152, 26, 138, 52, 128, 38, 108],
  [64, 150, 52, 132, 78, 118, 62, 94],
];
const MOCHA_ARM: LimbLine = [106, 196, 100, 216, 90, 226, 72, 224];
const MOCHA_HIP: LimbLine = [258, 186, 314, 188, 320, 228, 268, 236];

const mocha: FrogDrawing = {
  colours: {
    skin: '#a9774f',
    shade: '#845636',
    belly: '#f7e6cb',
    cheek: '#e39a80',
    prop: '#a3bf95',
    propShade: '#7b9c6d',
    trim: '#f1c27c',
  },
  shiny: {
    skin: '#f7b8c4',
    shade: '#dc8c9f',
    belly: '#fff7ea',
    cheek: '#ee7f94',
    prop: '#72b8bd',
    propShade: '#48929a',
    trim: '#fff0b0',
  },
  shape: [
    ...MOCHA_BODY,
    ...MUG,
    limbShape(MUG_HANDLE, 10),
    ...STEAM.map((s) => limbShape(s, 9)),
    limbShape(MOCHA_ARM),
    limbShape(MOCHA_HIP),
    ...foot(134, 300),
    ...foot(230, 300),
  ],
  draw: (c) => (
    <>
      <MovePart moves={loop('fb-breathe', 2700)} origin="50% 100%">
        <Joined d={MOCHA_BODY} fill={c.skin} />
        <path
          d="M182 164C218 164 238 172 243 200C250 250 236 290 182 290C128 290 114 250 121 200C126 172 146 164 182 164Z"
          fill={c.belly}
        />
        <g fill={c.shade}>
          <ellipse cx="170" cy="86" rx="8" ry="6" />
          <ellipse cx="190" cy="80" rx="6" ry="4.5" />
          <ellipse cx="196" cy="94" rx="5" ry="4" />
        </g>
        <Eye x={128} y={78} late={1700} />
        <Eye x={236} y={78} late={1700} />
        <g fill={c.cheek}>
          <ellipse cx="112" cy="128" rx="16" ry="10" />
          <ellipse cx="252" cy="128" rx="16" ry="10" />
        </g>
        <Line d="M142 120Q182 152 222 120" />
        <Line d="M148 188L142 170M216 188L222 170" w={17} />
        <Line d="M148 188L142 170M216 188L222 170" w={7} colour={c.propShade} />
        {/* Its chin, over the straps. */}
        <path
          d="M92 134C104 152 136 160 182 160C228 160 260 152 272 134C270 152 264 162 263 170C242 176 212 178 182 178C152 178 122 176 101 170C100 162 94 152 92 134Z"
          fill={c.shade}
        />
        <Joined d={[APRON]} fill={c.prop} ink={11} />
        <Line d="M106 230Q182 244 258 230" w={6} colour={c.propShade} />
        <path
          d="M152 248H212V268C212 278 206 282 198 282H166C158 282 152 278 152 268Z"
          fill={c.propShade}
          stroke={INK}
          strokeWidth="5"
          strokeLinejoin="round"
        />
      </MovePart>
      <Joined d={foot(134, 300)} fill={c.shade} ink={10} />
      <Joined d={foot(230, 300)} fill={c.shade} ink={10} />
      <Limb line={MOCHA_HIP} fill={c.skin} />
      {STEAM.map((s, i) => (
        <MovePart key={s[0]} moves={loop('fb-sway', 2600, i * 500)} origin="50% 100%">
          <Tube line={s} fill={CREAM} w={9} ink={9} />
        </MovePart>
      ))}
      <Tube line={MUG_HANDLE} fill={c.trim} w={10} />
      <Joined d={MUG} fill={c.trim} ink={11} />
      <ellipse cx="53" cy="184" rx="30" ry="13" fill={CREAM} stroke={INK} strokeWidth="5" />
      <path
        d="M53 193C44 187 40 183 42 179C44 175 51 175 53 180C55 175 62 175 64 179C66 183 62 187 53 193Z"
        fill={c.shade}
      />
      <Line d="M30 214V228" w={6} colour="rgba(255,250,240,.7)" />
      <Limb line={MOCHA_ARM} fill={c.skin} />
    </>
  ),
};

// ── 17 Lantern (Rare): lights the way home ──────────────────────────────────

const LANTERN_BODY = [
  'M14 154C14 112 48 94 102 94C156 94 190 112 190 154C190 184 172 196 164 208C172 240 168 296 102 296C36 296 32 240 40 208C32 196 14 184 14 154Z',
  ellipse(58, 92, 34),
  ellipse(146, 92, 34),
];
const LANTERN_LEGS = [ellipse(32, 256, 34, 38), ellipse(172, 256, 34, 38)];
const TWIG: LimbLine = [196, 224, 214, 150, 222, 50, 289, 44];
const TWIG_LEAF = petal(221, 104, -48, 36, 26);
const JAR_STRINGS: readonly LimbLine[] = [
  [262, 104, 262, 78, 278, 66, 289, 48],
  [316, 104, 316, 78, 300, 66, 289, 48],
];
const GLASS =
  'M262 116H316C324 124 327 134 327 146V184C327 196 319 204 307 204H268C256 204 248 196 248 184V146C248 134 252 124 262 116Z';
const GLASS_NECK = 'M262 102H316C323 102 323 118 316 118H262C255 118 255 102 262 102Z';
const LANTERN_ARM: LimbLine = [150, 220, 174, 236, 206, 228, 204, 190];
const LANTERN_REST: LimbLine = [56, 223, 54, 247, 70, 266, 92, 260];
const FIREFLIES = [
  [270, 146, 0],
  [309, 160, 700],
  [274, 182, 1300],
] as const;

const lantern: FrogDrawing = {
  colours: {
    skin: '#4f8b93',
    shade: '#356870',
    belly: '#cfe8dc',
    cheek: '#e59a94',
    prop: '#fbf3c8',
    propShade: '#a5744a',
    trim: '#ffd34d',
  },
  shiny: {
    skin: '#ee9279',
    shade: '#cb6a56',
    belly: '#fff0dc',
    cheek: '#f7c06a',
    prop: '#d9f7f2',
    propShade: '#7c5aa6',
    trim: '#5fd8cf',
  },
  shape: [
    ...LANTERN_BODY,
    ...LANTERN_LEGS,
    limbShape(TWIG, 12),
    TWIG_LEAF,
    ...JAR_STRINGS.map((string) => limbShape(string, 3)),
    GLASS,
    GLASS_NECK,
    limbShape(LANTERN_ARM),
    ...foot(30, 300),
    ...foot(174, 300),
  ],
  draw: (c) => (
    <>
      <MovePart moves={loop('fb-breathe', 3000)} origin="50% 100%">
        <Joined d={LANTERN_BODY} fill={c.skin} />
        <path
          d="M17 170C38 192 66 198 102 198C138 198 166 192 187 170C182 190 172 198 164 208C146 214 126 216 102 216C78 216 58 214 40 208C32 198 22 190 17 170Z"
          fill={c.shade}
        />
        {/* The side of its face the light falls on. */}
        <path
          d="M150 60C168 62 178 78 176 94C175 104 171 110 168 115C180 124 187 138 187 154C187 162 186 168 182 173C164 170 150 154 150 134C150 116 162 108 162 92C162 78 158 68 150 60Z"
          fill="#fff"
          opacity=".2"
        />
        <ellipse cx="102" cy="262" rx="42" ry="34" fill={c.belly} />
        <Eye x={60} y={94} late={2700} />
        <Eye x={148} y={94} late={2700} />
        <g fill={c.cheek}>
          <ellipse cx="38" cy="150" rx="16" ry="10" />
          <ellipse cx="166" cy="150" rx="16" ry="10" />
        </g>
        <Line d="M72 146Q102 174 132 146" />
      </MovePart>
      {LANTERN_LEGS.map((leg) => (
        <Joined key={leg} d={[leg]} fill={c.skin} />
      ))}
      <Joined d={foot(30, 300)} fill={c.shade} ink={10} />
      <Joined d={foot(174, 300)} fill={c.shade} ink={10} />
      <Limb line={LANTERN_REST} fill={c.skin} />
      {/* The jar swings from the end of its twig. */}
      <MovePart moves={loop('fb-sway', 3400)} origin="50% 0%">
        <Line d="M262 104C262 78 278 66 289 48C300 66 316 78 316 104" w={5} />
        <Joined d={[GLASS]} fill={c.prop} ink={12} />
        <Joined d={[GLASS_NECK]} fill={c.propShade} ink={10} />
        {FIREFLIES.map(([x, y, late]) => (
          <MovePart key={y} moves={loop('fb-bob', 1800, late)}>
            <circle cx={x} cy={y} r="15" fill={c.trim} opacity=".45" />
            <g stroke={INK} strokeWidth="3">
              <ellipse
                cx={x - 7}
                cy={y - 8}
                rx="7"
                ry="4.5"
                fill={CREAM}
                transform={`rotate(32 ${x - 7} ${y - 8})`}
              />
              <ellipse
                cx={x + 7}
                cy={y - 8}
                rx="7"
                ry="4.5"
                fill={CREAM}
                transform={`rotate(-32 ${x + 7} ${y - 8})`}
              />
              <ellipse cx={x} cy={y + 2} rx="7" ry="9" fill={c.trim} />
            </g>
            <circle cx={x} cy={y - 6} r="4.5" fill={INK} />
          </MovePart>
        ))}
      </MovePart>
      <Joined d={[TWIG_LEAF]} fill={c.shade} ink={9} />
      <Tube line={TWIG} fill={c.propShade} w={12} />
      <Limb line={LANTERN_ARM} fill={c.skin} />
    </>
  ),
};

export const FROGS_C: Readonly<Record<number, FrogDrawing>> = {
  13: marmalade,
  14: parcel,
  15: bluebell,
  16: mocha,
  17: lantern,
};
