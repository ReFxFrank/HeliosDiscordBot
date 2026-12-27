import { MovePart } from './motion';
import { FROGS_A } from './frogs-a';
import { FROGS_B } from './frogs-b';
import { FROGS_C } from './frogs-c';
import { FROGS_D } from './frogs-d';
import {
  BLUSH,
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
  starPath,
  type FrogDrawing,
  type LimbLine,
} from './parts';

export { FROG_VIEW, INK } from './parts';

/**
 * The collectible frogs, one drawing each: original art in the pond's own
 * style (flat colours, cocoa outline, blush cheeks). A drawing is layered SVG
 * whose parts move on their own; a new frog is a new entry here and nothing
 * else. Shiny is never drawn: it's the same drawing in the frog's `shiny`
 * colours, with a gleam over its `shape` (frog-art.tsx).
 */

// ── 1 Puddle (Common): as round as a raindrop, sitting in one ───────────────

const PUDDLE_BODY = [
  'M36 194C36 122 90 88 160 88C230 88 284 122 284 194C284 258 230 288 160 288C90 288 36 258 36 194Z',
  ellipse(102, 88, 37),
  ellipse(218, 88, 37),
];
const PUDDLE_WATER =
  'M-4 286C-4 270 34 262 84 262H236C292 262 324 270 324 288C324 306 270 314 160 314C50 314 -4 304 -4 286Z';

const puddle: FrogDrawing = {
  colours: {
    skin: '#8dbb73',
    shade: '#6f9e5d',
    belly: '#f6ecd9',
    cheek: BLUSH,
    prop: '#a9d8e8',
    propShade: '#7fbdd2',
    trim: CREAM,
  },
  shiny: {
    skin: '#7fd3c8',
    shade: '#4faea5',
    belly: '#fff6d8',
    cheek: '#f6a9b8',
    prop: '#f7d774',
    propShade: '#dcae3f',
    trim: CREAM,
  },
  shape: [...PUDDLE_BODY, PUDDLE_WATER, dropPath(160, 62, 1.25)],
  draw: (c) => (
    <>
      <Joined d={[PUDDLE_WATER]} fill={c.prop} ink={11} />
      <Line d="M26 292Q60 302 110 304" w={6} colour={c.trim} />
      <Line d="M246 300Q276 298 296 290" w={6} colour={c.propShade} />
      <MovePart moves={loop('fb-breathe', 2600)} origin="50% 100%">
        <Joined d={PUDDLE_BODY} fill={c.skin} />
        <path
          d="M40 214C54 262 100 288 160 288C220 288 266 262 280 214C262 250 216 270 160 270C104 270 58 250 40 214Z"
          fill={c.shade}
          opacity=".6"
        />
        <ellipse cx="160" cy="236" rx="62" ry="42" fill={c.belly} />
        <g fill={CREAM} opacity=".5">
          <ellipse cx="86" cy="68" rx="12" ry="7" transform="rotate(-26 86 68)" />
          <ellipse cx="202" cy="68" rx="12" ry="7" transform="rotate(-26 202 68)" />
          <ellipse cx="58" cy="184" rx="6" ry="12" transform="rotate(12 58 184)" />
        </g>
        <Eye x={102} y={92} />
        <Eye x={218} y={92} />
        <g fill={c.cheek}>
          <ellipse cx="76" cy="150" rx="18" ry="11" />
          <ellipse cx="244" cy="150" rx="18" ry="11" />
        </g>
        <Line d="M136 140Q160 163 184 140" />
        <MovePart moves={loop('fb-drip', 3400, 600)} origin="50% 100%">
          <Joined d={[dropPath(160, 62, 1.25)]} fill={c.prop} ink={10} />
          <Line d="M152 68Q152 76 158 79" w={5} colour={c.trim} />
        </MovePart>
      </MovePart>
      <Joined d={foot(92, 290, 1.05)} fill={c.shade} ink={10} />
      <Joined d={foot(228, 290, 1.05)} fill={c.shade} ink={10} />
      <Limb line={[70, 206, 72, 230, 88, 246, 114, 246]} fill={c.skin} />
      <Limb line={[250, 206, 248, 230, 232, 246, 206, 246]} fill={c.skin} />
    </>
  ),
};

// ── 12 Toadstool (Rare): under a cap much too big for it ────────────────────

const CAP =
  'M8 172C0 92 74 30 160 30C246 30 320 92 312 172C308 194 250 200 160 200C70 200 12 194 8 172Z';
const TOADSTOOL_ARMS: readonly LimbLine[] = [
  [62, 266, 38, 256, 24, 232, 28, 204],
  [258, 266, 282, 256, 296, 232, 292, 204],
];
const TOADSTOOL_BODY =
  'M66 178C46 222 44 262 66 282C86 298 122 300 160 300C198 300 234 298 254 282C276 262 274 222 254 178Z';

const toadstool: FrogDrawing = {
  colours: {
    skin: '#a9cb84',
    shade: '#85aa63',
    belly: '#fff6e2',
    cheek: '#eda292',
    prop: '#d4635a',
    propShade: '#ad463f',
    trim: '#fff6e2',
  },
  shiny: {
    skin: '#f3c3a4',
    shade: '#d99a78',
    belly: '#fffbe9',
    cheek: '#f6a9b8',
    prop: '#5f8fd0',
    propShade: '#4069a8',
    trim: '#ffe9a3',
  },
  shape: [
    CAP,
    TOADSTOOL_BODY,
    ...TOADSTOOL_ARMS.map((arm) => limbShape(arm, 19)),
    ...foot(100, 300),
    ...foot(220, 300),
  ],
  draw: (c) => (
    <>
      <MovePart moves={loop('fb-breathe', 2400)} origin="50% 100%">
        <Joined d={[TOADSTOOL_BODY]} fill={c.skin} />
        <path
          d="M66 178H254Q264 198 267 216C206 226 114 226 53 216Q56 198 66 178Z"
          fill={c.shade}
          opacity=".7"
        />
        <path d="M96 300C100 278 126 270 160 270C194 270 220 278 224 300Z" fill={c.belly} />
        <MovePart moves={loop('fb-bob', 2400, 120)} origin="50% 100%">
          <Joined d={[CAP]} fill={c.prop} />
          <path
            d="M9 164C24 184 90 190 160 190C230 190 296 184 311 164C316 190 292 200 160 200C28 200 4 190 9 164Z"
            fill={c.propShade}
          />
          <g fill={c.trim}>
            <ellipse cx="160" cy="80" rx="30" ry="24" />
            <ellipse cx="80" cy="112" rx="22" ry="19" transform="rotate(-22 80 112)" />
            <ellipse cx="240" cy="112" rx="22" ry="19" transform="rotate(22 240 112)" />
            <ellipse cx="124" cy="146" rx="13" ry="10" />
            <ellipse cx="200" cy="148" rx="14" ry="10" />
            <ellipse cx="38" cy="156" rx="11" ry="9" />
            <ellipse cx="282" cy="156" rx="11" ry="9" />
          </g>
          <Line d="M46 96Q62 74 84 62" w={7} colour="rgba(255,250,240,.55)" />
        </MovePart>
      </MovePart>
      {/* Its eyes, on their bumps, in front of the rim. */}
      <Joined d={[ellipse(106, 204, 29)]} fill={c.skin} ink={12} />
      <Joined d={[ellipse(214, 204, 29)]} fill={c.skin} ink={12} />
      <path d="M80 208H132L136 247H76Z" fill={c.skin} />
      <path d="M188 208H240L244 247H184Z" fill={c.skin} />
      <Eye x={106} y={206} late={400} />
      <Eye x={214} y={206} late={400} />
      <Joined d={foot(100, 300)} fill={c.shade} ink={10} />
      <Joined d={foot(220, 300)} fill={c.shade} ink={10} />
      {TOADSTOOL_ARMS.map((arm) => (
        <Limb key={arm[0]} line={arm} fill={c.skin} w={19} />
      ))}
      <g fill={c.cheek}>
        <ellipse cx="88" cy="250" rx="15" ry="9" />
        <ellipse cx="232" cy="250" rx="15" ry="9" />
      </g>
      <Line d="M124 246Q160 272 196 246" />
    </>
  ),
};

// ── 18 Stargazer (Epic): up late with a telescope ───────────────────────────

const STARGAZER_BODY = [
  'M84 292C56 280 52 214 82 164H222C252 214 248 280 220 292C196 302 108 302 84 292Z',
  'M48 118C48 78 92 62 152 62C212 62 256 78 256 118C256 158 212 178 152 178C92 178 48 158 48 118Z',
  ellipse(98, 64, 34),
  ellipse(206, 64, 34),
];
const SCOPE = [
  { x: -40, y: -13, w: 50, h: 26 },
  { x: 8, y: -18, w: 46, h: 36 },
  { x: 52, y: -23, w: 44, h: 46 },
] as const;
const SCOPE_SHAPE =
  'M197 238L228 198L223 197L251 160L246 159L273 124L298 130L309 152L282 187L279 183L251 219L248 214L218 254Z';

const stargazer: FrogDrawing = {
  colours: {
    skin: '#5b6fae',
    shade: '#43548c',
    belly: '#d6def6',
    cheek: '#c98fb4',
    prop: '#d9a63f',
    propShade: '#a8772a',
    trim: GOLD,
  },
  shiny: {
    skin: '#8a5fb0',
    shade: '#6a438e',
    belly: '#ffe3ef',
    cheek: '#ff9db0',
    prop: '#6cc3bd',
    propShade: '#3f938e',
    trim: '#fff0a8',
  },
  shape: [...STARGAZER_BODY, SCOPE_SHAPE, ...foot(100, 299), ...foot(204, 299)],
  draw: (c) => (
    <>
      <MovePart moves={loop('fb-breathe', 2800)} origin="50% 100%">
        <Joined d={STARGAZER_BODY} fill={c.skin} />
        <path
          d="M52 132C64 164 104 178 152 178C200 178 240 164 252 132C238 152 200 164 152 164C104 164 66 152 52 132Z"
          fill={c.shade}
        />
        <ellipse cx="154" cy="246" rx="50" ry="42" fill={c.belly} />
        {/* A constellation of its own. */}
        <Line d="M148 264L164 238L186 254" w={3.5} colour={c.skin} />
        <g fill={c.shade}>
          <path d={starPath(148, 264, 8)} />
          <path d={starPath(164, 238, 10)} />
          <path d={starPath(186, 254, 9)} />
        </g>
        <g fill={c.trim}>
          <path d={starPath(152, 84, 11)} />
          <path d={starPath(130, 98, 6)} />
          <path d={starPath(174, 98, 6)} />
        </g>
        <Eye x={98} y={68} late={900} />
        <Eye x={206} y={68} late={900} />
        <g fill={c.cheek}>
          <ellipse cx="80" cy="122" rx="17" ry="10" />
          <ellipse cx="224" cy="122" rx="17" ry="10" />
        </g>
        <path
          d="M134 118Q152 112 170 118Q168 140 152 140Q136 140 134 118Z"
          fill="#7b2f33"
          stroke={INK}
          strokeWidth="6"
          strokeLinejoin="round"
        />
        {/* The scarf. */}
        <Joined
          d={[
            'M82 172C104 190 200 190 222 172L228 190C206 212 98 212 76 190Z',
            'M108 196L102 240L130 236L130 200Z',
          ]}
          fill={c.trim}
          ink={10}
        />
        <Line d="M108 224L127 222" w={5} colour={c.prop} />
      </MovePart>
      <Joined d={foot(100, 299)} fill={c.shade} ink={10} />
      <Joined d={foot(204, 299)} fill={c.shade} ink={10} />
      <Limb line={[76, 218, 74, 244, 88, 260, 114, 260]} fill={c.skin} />
      <MovePart moves={loop('fb-sway', 3600)} origin="20% 85%">
        <g transform="translate(232 214) rotate(-52)">
          <g fill={INK} stroke={INK} strokeWidth="12" strokeLinejoin="round">
            {SCOPE.map((s) => (
              <rect key={s.x} x={s.x} y={s.y} width={s.w} height={s.h} rx="4" />
            ))}
          </g>
          {SCOPE.map((s, i) => (
            <g key={s.x}>
              <rect
                x={s.x}
                y={s.y}
                width={s.w}
                height={s.h}
                rx="4"
                fill={i === 1 ? c.propShade : c.prop}
                stroke={INK}
                strokeWidth="4"
              />
              <rect
                x={s.x + 5}
                y={s.y + 6}
                width={s.w - 10}
                height="5"
                rx="2.5"
                fill={CREAM}
                opacity=".5"
              />
            </g>
          ))}
          <ellipse cx="98" cy="0" rx="9" ry="24" fill="#bfe3ee" stroke={INK} strokeWidth="6" />
        </g>
      </MovePart>
      <Limb line={[213, 268, 230, 269, 244, 252, 234, 228]} fill={c.skin} />
    </>
  ),
};

// ── 23 Moonpond (Legendary): asleep in the crescent moon ────────────────────

const MOON =
  'M14 82C16 196 84 262 166 262C250 262 312 200 314 96C294 150 238 184 164 184C92 184 38 146 14 82Z';
const MOON_FROG = [
  'M66 150C64 108 108 92 162 92C216 92 260 108 258 150C256 186 214 196 162 196C110 196 68 186 66 150Z',
  ellipse(104, 98, 33),
  ellipse(220, 98, 33),
];
const NIGHTCAP = 'M134 90C130 48 154 16 200 13C248 10 282 38 286 82C268 66 252 64 238 74L192 90Z';
const CAP_BAND = 'M144 84Q163 77 182 84';
const THREADS = [
  [20, 138, 194],
  [312, 126, 182],
] as const;
const MOON_WATER =
  'M52 298C52 286 100 282 164 282C230 282 278 286 278 298C278 310 226 314 164 314C102 314 52 310 52 298Z';

const moonpond: FrogDrawing = {
  colours: {
    skin: '#bdb6e6',
    shade: '#968dcb',
    belly: '#f5f0ff',
    cheek: '#eda9c4',
    prop: '#f5d885',
    propShade: '#dcb453',
    trim: '#4f5f9c',
  },
  shiny: {
    skin: '#f7c3d0',
    shade: '#df98ad',
    belly: '#fffaf0',
    cheek: '#ee8ba2',
    prop: '#d8f0fa',
    propShade: '#a2cfe2',
    trim: '#3c8f92',
  },
  shape: [
    MOON,
    ...MOON_FROG,
    NIGHTCAP,
    'M134 78H192V98H134Z',
    MOON_WATER,
    ellipse(288, 92, 15),
    ...THREADS.map(([x, , y]) => starPath(x, y + 12, 17)),
  ],
  draw: (c) => (
    <>
      <Joined d={[MOON_WATER]} fill="#a9d8e8" ink={10} />
      <Line d="M96 298H168" w={6} colour={CREAM} />
      <Line d="M196 301H226" w={6} colour={CREAM} />
      <MovePart moves={loop('fb-sway', 5200)} origin="50% 0%">
        {/* Stars on threads. */}
        {THREADS.map(([x, from, y]) => (
          <g key={x}>
            <Line d={`M${x} ${from}V${y}`} w={4} />
            <Joined d={[starPath(x, y + 12, 17)]} fill={c.prop} ink={9} />
          </g>
        ))}
        <Joined d={[MOON]} fill={c.prop} />
        <path
          d="M40 160C66 224 114 250 166 250C226 250 276 216 300 152C290 218 236 262 166 262C104 262 54 226 40 160Z"
          fill={c.propShade}
        />
        <g fill={c.propShade}>
          <ellipse cx="112" cy="214" rx="13" ry="9" />
          <ellipse cx="216" cy="216" rx="10" ry="7" />
          <ellipse cx="160" cy="232" rx="7" ry="5" />
        </g>
        <MovePart moves={loop('fb-breathe', 3600)} origin="50% 100%">
          {/* The nightcap falls behind one eye. */}
          <Joined d={[NIGHTCAP]} fill={c.trim} />
          <g fill={c.prop}>
            <path d={starPath(164, 52, 9)} />
            <path d={starPath(202, 36, 8)} />
            <path d={starPath(244, 40, 7)} />
          </g>
          <Joined d={MOON_FROG} fill={c.skin} />
          <path
            d="M68 162C76 188 116 196 162 196C208 196 248 188 256 162C240 178 206 184 162 184C118 184 84 178 68 162Z"
            fill={c.shade}
          />
          <g fill={c.belly} opacity=".6">
            <circle cx="80" cy="172" r="5" />
            <circle cx="244" cy="170" r="6" />
            <circle cx="232" cy="182" r="3.5" />
          </g>
          <Line d="M86 98Q104 115 122 98" w={7} />
          <Line d="M202 98Q220 115 238 98" w={7} />
          <g fill={c.cheek}>
            <ellipse cx="90" cy="148" rx="16" ry="10" />
            <ellipse cx="234" cy="148" rx="16" ry="10" />
          </g>
          <Line d="M128 144Q162 168 196 144" />
          <g fill={INK}>
            <circle cx="153" cy="126" r="3" />
            <circle cx="171" cy="126" r="3" />
          </g>
          <MovePart moves={loop('fb-bubble', 3600)} origin="0% 100%">
            <circle cx="188" cy="120" r="12" fill="#e3f4fa" stroke={INK} strokeWidth="5" />
            <path
              d="M182 118Q183 113 188 112"
              fill="none"
              stroke={CREAM}
              strokeWidth="4"
              strokeLinecap="round"
            />
          </MovePart>
          <g fill="none" strokeLinecap="round">
            <path d={CAP_BAND} stroke={INK} strokeWidth="29" />
            <path d={CAP_BAND} stroke={CREAM} strokeWidth="17" />
          </g>
          <MovePart moves={loop('fb-sway', 2600)} origin="50% 0%">
            <Joined d={[ellipse(288, 92, 13)]} fill={CREAM} ink={10} />
          </MovePart>
        </MovePart>
        <Limb line={[106, 176, 99, 190, 98, 204, 104, 216]} fill={c.skin} />
        <Limb line={[220, 176, 227, 188, 228, 198, 223, 210]} fill={c.skin} />
      </MovePart>
    </>
  ),
};

/** Every drawing, by the frog's permanent id. */
export const FROG_DRAWINGS: Readonly<Record<number, FrogDrawing>> = {
  1: puddle,
  12: toadstool,
  18: stargazer,
  23: moonpond,
  ...FROGS_A,
  ...FROGS_B,
  ...FROGS_C,
  ...FROGS_D,
};
