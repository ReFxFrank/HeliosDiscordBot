import { MovePart } from './motion';
import {
  BLUSH,
  CREAM,
  dropPath,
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

// ── 7 Muddle (Common): two boots far too big, and mud on everything ─────────

const MUDDLE_BODY = [
  'M160 52C222 52 260 84 258 130C257 156 246 172 244 196C240 226 208 236 160 236C112 236 80 226 76 196C74 172 63 156 62 130C60 84 98 52 160 52Z',
  ellipse(108, 58, 34),
  ellipse(212, 58, 34),
];
/** One hand at the back of its head, one on a boot. */
const MUDDLE_HAND_UP: LimbLine = [86, 162, 26, 174, -4, 114, 60, 98];
const MUDDLE_HAND_DOWN: LimbLine = [240, 148, 266, 154, 280, 182, 254, 203];
const MUD =
  'M-8 288C-8 272 18 276 36 268C80 256 112 266 160 264C214 262 250 256 286 268C304 274 328 272 328 288C328 304 292 298 262 304C232 310 206 304 160 306C110 308 92 304 62 305C30 306 -8 304 -8 288Z';
/** A boot, its toe out to one side: 1 the right one, -1 the left. */
const boot = (side: 1 | -1) => {
  const x = (out: number) => 160 + side * out;
  const sole = `C${x(146)} 288 ${x(140)} 292 ${x(130)} 292H${x(24)}C${x(16)} 292 ${x(14)} 288 ${x(14)} 280`;
  return {
    whole: `M${x(14)} 200H${x(88)}C${x(88)} 218 ${x(92)} 230 ${x(102)} 234C${x(130)} 238 ${x(146)} 250 ${x(146)} 272V278${sole}Z`,
    cuff: `M${x(16)} 192H${x(88)}C${x(100)} 192 ${x(100)} 213 ${x(88)} 213H${x(16)}C${x(6)} 213 ${x(6)} 192 ${x(16)} 192Z`,
    mud: `M${x(14)} 262Q${x(24)} 246 ${x(38)} 256Q${x(50)} 270 ${x(62)} 260Q${x(76)} 244 ${x(90)} 260Q${x(102)} 272 ${x(116)} 262Q${x(130)} 252 ${x(146)} 272V278${sole}Z`,
    shine: `M${x(73)} 224Q${x(74)} 236 ${x(82)} 243`,
  };
};
const BOOTS = [boot(-1), boot(1)];

const muddle: FrogDrawing = {
  colours: {
    skin: '#a3a35c',
    shade: '#7f7f41',
    belly: '#f1e6c4',
    cheek: '#e3a58c',
    prop: '#6f9dc4',
    propShade: '#4f7aa3',
    trim: '#8a6244',
  },
  shiny: {
    skin: '#e7a6c4',
    shade: '#c67da1',
    belly: '#fff3e4',
    cheek: '#ee7f9c',
    prop: '#7ccfb4',
    propShade: '#50a78b',
    trim: '#d9a63f',
  },
  shape: [
    MUD,
    ...MUDDLE_BODY,
    limbShape(MUDDLE_HAND_UP),
    limbShape(MUDDLE_HAND_DOWN),
    ...BOOTS.flatMap((b) => [b.whole, b.cuff]),
  ],
  draw: (c) => (
    <>
      <Joined d={[MUD]} fill={c.trim} ink={11} />
      <MovePart moves={loop('fb-breathe', 2500)} origin="50% 100%">
        <Joined d={MUDDLE_BODY} fill={c.skin} />
        <path
          d="M68 166C90 194 230 194 252 166C250 178 246 184 244 196C240 226 208 236 160 236C112 236 80 226 76 196C74 184 70 176 66 160Z"
          fill={c.shade}
          opacity=".6"
        />
        <ellipse cx="160" cy="182" rx="60" ry="36" fill={c.belly} />
        {/* Mud splashes. */}
        <g fill={c.trim}>
          <path d="M150 161C156 153 170 154 172 163C184 162 187 175 177 179C174 189 158 189 155 181C143 182 140 166 150 161Z" />
          <circle cx="131" cy="178" r="6" />
          <circle cx="195" cy="168" r="5" />
          <circle cx="128" cy="163" r="3.5" />
          <path d="M218 84C223 79 231 82 231 88C237 90 236 98 230 98C226 103 218 101 218 95C212 93 212 86 218 84Z" />
        </g>
        <Eye x={108} y={62} late={1300} />
        <Eye x={212} y={62} late={1300} />
        <Line d="M92 43Q99 35 110 35" w={5} />
        <Line d="M228 43Q221 35 210 35" w={5} />
        <g fill={c.cheek}>
          <ellipse cx="98" cy="122" rx="16" ry="10" />
          <ellipse cx="224" cy="118" rx="16" ry="10" />
        </g>
        <path
          d="M126 104Q160 114 194 104Q192 134 160 134Q128 134 126 104Z"
          fill={CREAM}
          stroke={INK}
          strokeWidth="6"
          strokeLinejoin="round"
        />
        <Line d="M131 118Q160 126 189 118" w={4} />
        <Limb line={MUDDLE_HAND_UP} fill={c.skin} />
      </MovePart>
      {BOOTS.map((b) => (
        <g key={b.whole}>
          <Joined d={[b.whole]} fill={c.prop} />
          <path d={b.mud} fill={c.trim} />
          <Line d={b.shine} w={6} colour="rgba(255,250,240,.55)" />
          <Joined d={[b.cuff]} fill={c.propShade} ink={11} />
        </g>
      ))}
      <Limb line={MUDDLE_HAND_DOWN} fill={c.skin} />
    </>
  ),
};

// ── 8 Button (Common): the smallest one, and all eyes ───────────────────────

const BUTTON_BODY = [
  'M64 234C64 206 98 182 140 182C182 182 216 206 216 234C216 262 204 296 140 296C76 296 64 262 64 234Z',
  ellipse(100, 194, 38),
  ellipse(180, 194, 38),
];
const BUTTON_ARM: LimbLine = [192, 262, 206, 270, 222, 268, 233, 254];
const BUTTON = ellipse(258, 264, 37);

const button: FrogDrawing = {
  colours: {
    skin: '#cbd877',
    shade: '#a3b352',
    belly: '#fdf8de',
    cheek: BLUSH,
    prop: '#e5806f',
    propShade: '#bd5a4c',
    trim: '#f6b3a2',
  },
  shiny: {
    skin: '#9fd0f2',
    shade: '#6fa8d3',
    belly: '#fffaf0',
    cheek: '#f6a9c4',
    prop: '#f5cf62',
    propShade: '#cf9f35',
    trim: '#ffeaa6',
  },
  shape: [
    ...BUTTON_BODY,
    BUTTON,
    limbShape(BUTTON_ARM, 14),
    ...foot(104, 298, 0.85),
    ...foot(176, 298, 0.85),
  ],
  draw: (c) => (
    <>
      <MovePart moves={loop('fb-breathe', 2000)} origin="50% 100%">
        <Joined d={BUTTON_BODY} fill={c.skin} ink={12} />
        <path
          d="M67 250C78 270 104 280 140 280C176 280 202 270 213 250C205 278 184 296 140 296C96 296 75 278 67 250Z"
          fill={c.shade}
          opacity=".6"
        />
        <ellipse cx="140" cy="280" rx="38" ry="16" fill={c.belly} />
        <Eye x={101} y={197} r={29} late={2100} />
        <Eye x={179} y={197} r={29} late={2100} />
        <g fill={c.cheek}>
          <ellipse cx="84" cy="242" rx="12" ry="8" />
          <ellipse cx="196" cy="242" rx="12" ry="8" />
        </g>
        <Line d="M114 240Q140 260 166 240" w={6} />
      </MovePart>
      <Joined d={foot(104, 298, 0.85)} fill={c.shade} ink={10} />
      <Joined d={foot(176, 298, 0.85)} fill={c.shade} ink={10} />
      <Joined d={[BUTTON]} fill={c.prop} ink={11} />
      <circle cx="258" cy="264" r="26" fill="none" stroke={c.propShade} strokeWidth="5" />
      <Line d="M264 233Q280 236 287 248" w={5} colour={c.trim} />
      <g fill={INK}>
        <circle cx="251" cy="257" r="5" />
        <circle cx="267" cy="257" r="5" />
        <circle cx="251" cy="273" r="5" />
        <circle cx="267" cy="273" r="5" />
      </g>
      <Limb line={BUTTON_ARM} fill={c.skin} w={14} />
    </>
  ),
};

// ── 9 Drizzle (Common): dressed for rain, and hoping for some ───────────────

const DRIZZLE_HAT = [
  'M94 86C92 44 118 19 160 19C202 19 228 44 226 86Z',
  'M22 114C34 78 96 66 160 66C224 66 286 78 298 114C304 134 282 138 262 126C236 112 200 106 160 106C120 106 84 112 58 126C38 138 16 134 22 114Z',
];
const DRIZZLE_HEAD =
  'M60 146C60 108 104 96 160 96C216 96 260 108 260 146C260 184 216 200 160 200C104 200 60 184 60 146Z';
const DRIZZLE_LEGS = 'M112 240H208V292C208 300 112 300 112 292Z';
const CAPE =
  'M104 190H216C240 212 254 240 260 268C250 280 236 280 226 270C216 282 200 284 190 274C180 284 140 284 130 274C120 284 104 282 94 270C84 280 70 280 60 268C66 240 80 212 104 190Z';
const DRIZZLE_ARMS: readonly LimbLine[] = [
  [222, 222, 246, 234, 272, 236, 284, 220],
  [98, 214, 70, 218, 48, 232, 42, 252],
];
/** Held out for the drop. */
const DRIZZLE_PALM = [ellipse(275, 211, 8), ellipse(286, 207, 8), ellipse(297, 211, 8)];
const DRIZZLE_DROP = dropPath(286, 160, 0.9);

const drizzle: FrogDrawing = {
  colours: {
    skin: '#7fbfb4',
    shade: '#579a90',
    belly: '#eaf6ea',
    cheek: '#eeb0a4',
    prop: '#f4c84f',
    propShade: '#d19c2c',
    trim: '#a9d8e8',
  },
  shiny: {
    skin: '#c7b2ea',
    shade: '#9c84c9',
    belly: '#fff6fb',
    cheek: '#f39bb8',
    prop: '#f08aa0',
    propShade: '#c75f79',
    trim: '#f9e08a',
  },
  shape: [
    ...DRIZZLE_HAT,
    DRIZZLE_HEAD,
    CAPE,
    DRIZZLE_LEGS,
    ...DRIZZLE_ARMS.map((arm) => limbShape(arm)),
    DRIZZLE_DROP,
    ...DRIZZLE_PALM,
    ...foot(122, 297),
    ...foot(198, 297),
  ],
  draw: (c) => (
    <>
      <Joined d={[DRIZZLE_LEGS]} fill={c.skin} />
      <Joined d={foot(122, 297)} fill={c.shade} ink={10} />
      <Joined d={foot(198, 297)} fill={c.shade} ink={10} />
      <MovePart moves={loop('fb-breathe', 2700)} origin="50% 100%">
        <Joined d={DRIZZLE_PALM} fill={c.skin} ink={12} />
        {DRIZZLE_ARMS.map((arm) => (
          <Limb key={arm[0]} line={arm} fill={c.skin} />
        ))}
        <path d={DRIZZLE_PALM.join('')} fill={c.skin} />
        <Joined d={[CAPE]} fill={c.prop} />
        <path
          d="M104 190H216C224 197 230 204 235 213C200 222 120 222 85 213C90 204 96 197 104 190Z"
          fill={c.propShade}
          opacity=".7"
        />
        <Line d="M160 226V268" w={5} colour={c.propShade} />
        <g fill={c.propShade}>
          <circle cx="174" cy="236" r="5" />
          <circle cx="174" cy="256" r="5" />
        </g>
        <Joined d={[DRIZZLE_HEAD]} fill={c.skin} />
        <Joined d={DRIZZLE_HAT} fill={c.prop} />
        <path d="M95 72C130 62 190 62 225 72L226 86C190 76 130 76 94 86Z" fill={c.propShade} />
        <Line d="M116 53Q124 40 138 35" w={7} colour="rgba(255,250,240,.6)" />
        {/* Its eyes, on their bumps, in front of the brim. */}
        <Joined d={[ellipse(108, 116, 30)]} fill={c.skin} ink={12} />
        <Joined d={[ellipse(212, 116, 30)]} fill={c.skin} ink={12} />
        <path d="M82 122H134L140 160H78Z" fill={c.skin} />
        <path d="M186 122H238L242 160H180Z" fill={c.skin} />
        <Eye x={108} y={118} late={600} />
        <Eye x={212} y={118} late={600} />
        <g fill={c.cheek}>
          <ellipse cx="90" cy="158" rx="16" ry="10" />
          <ellipse cx="230" cy="158" rx="16" ry="10" />
        </g>
        <Line d="M130 156Q160 182 190 156" />
        {/* The drop swells at the brim's edge. */}
        <MovePart moves={loop('fb-bubble', 3200)} origin="50% 0%">
          <Joined d={[DRIZZLE_DROP]} fill={c.trim} ink={9} />
          <Line d="M280 162Q280 168 284 170" w={4} colour={CREAM} />
        </MovePart>
      </MovePart>
    </>
  ),
};

// ── 10 Snooze (Common): flat out on a pillow, under a leaf ──────────────────

const SNOOZE_BACK =
  'M120 226C170 200 206 184 254 180C304 184 328 220 324 262C322 288 306 296 280 296H120Z';
const SNOOZE_HEAD = [
  'M18 212C18 180 56 170 106 170C156 170 194 180 194 212C194 246 156 258 106 258C56 258 18 246 18 212Z',
  ellipse(62, 172, 28),
  ellipse(150, 172, 28),
];
const PILLOW =
  'M8 246C0 232 16 226 30 234C70 244 146 244 186 234C200 226 216 232 208 246C202 260 202 276 208 290C214 304 198 308 186 300C146 294 70 294 30 300C18 308 2 304 8 290C14 276 14 260 8 246Z';
/** Two hands under its chin. */
const SNOOZE_HANDS = [foot(62, 260), foot(150, 260)];
const LEAF =
  'M168 230C160 178 206 148 262 158C294 164 314 184 326 206C320 236 296 262 254 264C214 266 176 256 168 230Z';
/** A sleepy z, `s` = 1 about 26 wide. */
const zPath = (x: number, y: number, s: number) =>
  `M${x} ${y}h${26 * s}v${7 * s}l${-15 * s} ${14 * s}h${15 * s}v${8 * s}h${-26 * s}v${-7 * s}l${15 * s} ${-14 * s}h${-15 * s}Z`;
const SNORES = [zPath(182, 112, 0.85), zPath(216, 66, 1.1), zPath(262, 14, 1.4)];

const snooze: FrogDrawing = {
  colours: {
    skin: '#e6b67c',
    shade: '#c28f55',
    belly: '#fff3dc',
    cheek: '#e8927c',
    prop: '#86b567',
    propShade: '#64914a',
    trim: '#c9dcee',
  },
  shiny: {
    skin: '#92dcc0',
    shade: '#62b597',
    belly: '#f7fff2',
    cheek: '#f7a3ae',
    prop: '#f49bb0',
    propShade: '#cf6d88',
    trim: '#fbe39b',
  },
  shape: [SNOOZE_BACK, ...SNOOZE_HEAD, PILLOW, LEAF, ...SNORES, ...foot(286, 297)],
  draw: (c) => (
    <>
      <MovePart moves={loop('fb-breathe', 3800)} origin="50% 100%">
        <Joined d={[SNOOZE_BACK]} fill={c.skin} />
        <Joined d={[LEAF]} fill={c.prop} ink={12} />
        <Line d="M186 232Q250 222 316 207" w={5} colour={c.propShade} />
        <Line
          d="M222 225L236 188M262 217L280 184M226 227L246 248M266 219L290 236"
          w={5}
          colour={c.propShade}
        />
      </MovePart>
      <Joined d={foot(286, 297)} fill={c.shade} ink={10} />
      <Joined d={[PILLOW]} fill={c.trim} />
      <MovePart moves={loop('fb-breathe', 3800)} origin="50% 100%">
        {SNOOZE_HANDS.map((hand) => (
          <Joined key={hand[0]} d={hand} fill={c.skin} ink={10} />
        ))}
        <Joined d={SNOOZE_HEAD} fill={c.skin} />
        <path
          d="M20 224C32 242 64 246 106 246C148 246 180 242 192 224C184 248 150 258 106 258C62 258 28 248 20 224Z"
          fill={c.shade}
          opacity=".7"
        />
        <Line d="M46 172Q62 187 78 172" w={7} />
        <Line d="M134 172Q150 187 166 172" w={7} />
        <g fill={c.cheek}>
          <ellipse cx="46" cy="216" rx="16" ry="10" />
          <ellipse cx="166" cy="216" rx="16" ry="10" />
        </g>
        <Line d="M76 214Q106 236 136 214" />
      </MovePart>
      {SNORES.map((z, i) => (
        <MovePart key={z} moves={loop('fb-bob', 2600, i * 350)}>
          <Joined d={[z]} fill={c.belly} ink={9} />
        </MovePart>
      ))}
    </>
  ),
};

// ── 11 Gingham (Rare): brought the picnic ───────────────────────────────────

const GINGHAM_BODY = [
  'M160 40C216 40 250 68 250 106C250 134 240 146 242 164C248 186 262 204 262 236C262 280 226 294 160 294C94 294 58 280 58 236C58 204 72 186 78 164C80 146 70 134 70 106C70 68 104 40 160 40Z',
  ellipse(108, 48, 33),
  ellipse(212, 48, 33),
];
const GINGHAM_HAND: LimbLine = [92, 218, 88, 242, 102, 256, 126, 252];
const GINGHAM_ARM: LimbLine = [236, 200, 252, 184, 279, 180, 281, 200];
const BANDANA = 'M76 146Q160 168 244 146L240 166L160 240L80 166Z';
const KNOT = [
  'M76 158C60 138 42 126 20 124C14 142 16 156 24 170C44 172 60 168 76 158Z',
  'M76 160C56 164 38 174 26 190C32 204 44 212 60 214C70 198 76 180 76 160Z',
];
/** The cloth's stripes, each cut off where the cloth ends; where two cross it's darker. */
const STRIPES = [
  'M88 149L104 152V188L88 173Z',
  'M120 154.5L136 156V218L120 203Z',
  'M152 157H168V233L160 240L152 233Z',
  'M184 156L200 154.5V203L184 218Z',
  'M216 152L232 149V173L216 188Z',
  'M79 160H241L240 166L231 174H89L80 166Z',
  'M106 190H214L197 206H123Z',
  'M140 222H180L163 238H157Z',
];
const BASKET = 'M241 236H321L314 292C313 298 310 300 304 300H258C252 300 249 298 248 292Z';
const BASKET_RIM = 'M240 228H322C330 228 330 244 322 244H240C232 244 232 228 240 228Z';
const CLOTH = 'M255 226H307Q303 247 281 265Q259 247 255 226Z';
const HANDLE = 'M249 232C249 184 313 184 313 232';
const HANDLE_SHAPE = 'M243 232C243 176 319 176 319 232H307C307 192 255 192 255 232Z';

const gingham: FrogDrawing = {
  colours: {
    skin: '#b4d99a',
    shade: '#8ab86f',
    belly: '#fdf6e0',
    cheek: '#f0a698',
    prop: '#cf4b48',
    propShade: '#d2a064',
    trim: '#fff6e2',
  },
  shiny: {
    skin: '#ffc59b',
    shade: '#e39a6a',
    belly: '#fff8e8',
    cheek: '#f58f8f',
    prop: '#3e8fb0',
    propShade: '#c9b3e6',
    trim: '#fffbe6',
  },
  shape: [
    ...GINGHAM_BODY,
    BANDANA,
    ...KNOT,
    limbShape(GINGHAM_ARM),
    HANDLE_SHAPE,
    BASKET,
    BASKET_RIM,
    ...foot(112, 297),
    ...foot(196, 297),
  ],
  draw: (c) => (
    <>
      <MovePart moves={loop('fb-breathe', 2600)} origin="50% 100%">
        <Joined d={GINGHAM_BODY} fill={c.skin} />
        <path
          d="M59 244C72 270 110 280 160 280C210 280 248 270 261 244C258 281 226 294 160 294C94 294 62 281 59 244Z"
          fill={c.shade}
          opacity=".6"
        />
        <ellipse cx="160" cy="250" rx="56" ry="36" fill={c.belly} />
        <Joined d={[BANDANA]} fill={c.trim} ink={11} />
        {STRIPES.map((d) => (
          <path key={d} d={d} fill={c.prop} opacity=".62" />
        ))}
        {KNOT.map((d) => (
          <Joined key={d} d={[d]} fill={c.trim} ink={11} />
        ))}
        <g fill={c.prop} opacity=".62">
          <path d="M34 128L48 132V164L34 165Z" />
          <path d="M17 140H56L68 152H17Z" />
          <path d="M43 176L72 186L67 200L32 185Z" />
        </g>
        <Joined d={[ellipse(78, 160, 10, 12)]} fill={c.prop} ink={10} />
        <Eye x={108} y={52} late={2900} />
        <Eye x={212} y={52} late={2900} />
        <g fill={c.cheek}>
          <ellipse cx="96" cy="104" rx="16" ry="10" />
          <ellipse cx="224" cy="104" rx="16" ry="10" />
        </g>
        <Line d="M124 98Q160 130 196 98" />
      </MovePart>
      <Joined d={foot(112, 297)} fill={c.shade} ink={10} />
      <Joined d={foot(196, 297)} fill={c.shade} ink={10} />
      <Limb line={GINGHAM_HAND} fill={c.skin} />
      <MovePart moves={loop('fb-sway', 3000)} origin="50% 0%">
        <Line d={HANDLE} w={24} />
        <Line d={HANDLE} w={12} colour={c.propShade} />
        <Joined d={[BASKET]} fill={c.propShade} ink={11} />
        <g opacity=".45">
          <Line d="M252 262H310M254 280H308" w={4} />
          <Line d="M264 250V262M298 250V262M281 262V280M267 280V294M295 280V294" w={4} />
        </g>
        <Joined d={[BASKET_RIM]} fill={c.propShade} ink={11} />
        {/* The picnic cloth hangs over its edge. */}
        <Joined d={[CLOTH]} fill={c.trim} ink={9} />
        <g fill={c.prop} opacity=".62">
          <path d="M266 226H276V261L266 251Z" />
          <path d="M286 226H296V251L286 261Z" />
          <path d="M258 235H304L299 246H263Z" />
        </g>
      </MovePart>
      <Limb line={GINGHAM_ARM} fill={c.skin} />
    </>
  ),
};

export const FROGS_B: Readonly<Record<number, FrogDrawing>> = {
  7: muddle,
  8: button,
  9: drizzle,
  10: snooze,
  11: gingham,
};
