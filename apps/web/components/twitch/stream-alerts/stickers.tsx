'use client';

import { Component, useState, type CSSProperties, type ReactNode } from 'react';
import type { RaidPartyConfig, StreamAlertDesign, StreamAlertVars } from '@refx/shared';
import { u } from '../../../lib/stream-alert-motion';
import { Art } from '../../pond/art';
import { Motion } from './motion-layer';

/**
 * The pond's day stickers for Stream Alerts and the Raid Party: a cream card
 * with a cocoa outline and a hard shadow, and the frogs that come with it.
 *
 * It is the look an alert has until the streamer gives it one of her own. As
 * soon as a design has its own colours, outline, backdrop or picture, none of
 * this is used and the alert is drawn exactly as it was made.
 *
 * Everything moves with plain CSS keyframes on transform and opacity (no
 * `scale` or `rotate` properties, no `linear()`), so OBS's older browser
 * plays it too. Sizes are in 1080p units, like everything on the stage.
 */

export const STICKER = {
  cream: '#FFFAF0',
  outline: '#4A2C24',
  text: '#2B1A15',
  sage: '#8DBB73',
  sageInk: '#3F6B36',
  ribbon: '#E9A595',
  ribbonDark: '#D98F7E',
  berry: '#9B4A3C',
  gold: '#F3C969',
} as const;

/** What the pond's confetti is made of: leaves, stars and blossoms in these colours. */
export const POND_CONFETTI: readonly string[] = [
  STICKER.sage,
  STICKER.ribbon,
  STICKER.cream,
  STICKER.gold,
  '#A9CF8F',
];

// ── Which designs wear the stickers ─────────────────────────────────────────

/** The colours an alert starts with: the schema's own, and the "Pond Card" every new alert is made from. */
const STARTER_BACKDROPS = [
  { color: '#9147FF', opacity: 85 },
  { color: '#1D7A4B', opacity: 90 },
] as const;
const STARTER_RADIUS = 24;

type TextColours = Pick<
  StreamAlertDesign['text'],
  'color' | 'highlight' | 'outline' | 'outlineColor' | 'shadow'
>;

/** Text whose colours, outline and shadow are still the ones it started with. */
function starterText(text: TextColours): boolean {
  return (
    text.color.toUpperCase() === '#FFFFFF' &&
    text.highlight.toUpperCase() === '#A6F28B' &&
    text.outline === 'thin' &&
    text.outlineColor.toUpperCase() === '#000000' &&
    text.shadow
  );
}

/** An alert nobody has given colours or a picture yet. Font, size, place and motion may be anything. */
export function wearsStickers(design: StreamAlertDesign): boolean {
  const { backdrop, media, text } = design;
  return (
    !media.url &&
    backdrop.style === 'card' &&
    STARTER_BACKDROPS.some(
      (start) => start.color === backdrop.color.toUpperCase() && start.opacity === backdrop.opacity,
    ) &&
    starterText(text)
  );
}

/**
 * An alert still just as it was made, words, sound and seconds aside. "None" is
 * the effect every alert starts with, so only here does it come with a few
 * leaves as the frog lands: anywhere else, None is none.
 */
export function stillAsMade(design: StreamAlertDesign): boolean {
  const { layout, position, text, backdrop, animation, extras } = design;
  return (
    wearsStickers(design) &&
    extras.effect === 'none' &&
    extras.effectColors.length === 0 &&
    layout === 'stack-image-top' &&
    position.x === 50 &&
    position.y === 50 &&
    position.width === 40 &&
    position.rotate === 0 &&
    text.font === 'fredoka' &&
    text.size === 56 &&
    text.weight === 800 &&
    text.align === 'center' &&
    !text.uppercase &&
    backdrop.radius === STARTER_RADIUS &&
    animation.in === 'pop' &&
    animation.inMs === 500 &&
    animation.out === 'fade' &&
    animation.outMs === 400 &&
    (animation.idle === 'none' || animation.idle === 'float')
  );
}

/** Party text still in its first colours (its ring too). */
export function partyWearsStickers(party: RaidPartyConfig): boolean {
  return starterText(party.text) && party.text.avatarRing.toUpperCase() === '#A6F28B';
}

/** Why the party's frogs can't come, or null when they can. */
export function frogsStayAway(party: RaidPartyConfig): 'pictures' | 'colours' | 'words' | null {
  if (party.items.length > 0) return 'pictures';
  if (!partyWearsStickers(party)) return 'colours';
  // They dance along the bottom, so not when the words are down there.
  const { title, subtitle, showAvatar, position } = party.text;
  const words = Boolean(title.trim() || subtitle.trim() || showAvatar);
  return words && position.y > 50 ? 'words' : null;
}

/** How many dance: the raider and a friend for each viewer, never more than the party allows. */
export function partyFrogs(party: RaidPartyConfig, viewers: number): number {
  if (frogsStayAway(party)) return 0;
  const came = 1 + Math.max(0, Math.floor(Number(viewers) || 0));
  return Math.min(DANCERS.length, came, Math.max(0, Math.floor(Number(party.frogs) || 0)));
}

// ── What happened ───────────────────────────────────────────────────────────

export type Occasion = 'goal' | 'raid' | 'bits' | 'gift' | 'sub' | 'follow';

/** What an alert is about, from the values that came with it (each kind of event brings its own set). */
export function occasionOf(vars: StreamAlertVars): Occasion {
  if (vars.goal !== undefined || vars.target !== undefined) return 'goal';
  if (vars.raider !== undefined || vars.viewers !== undefined) return 'raid';
  if (vars.recipient !== undefined) return 'gift';
  if (vars.amount !== undefined) return vars.tier !== undefined ? 'gift' : 'bits';
  if (vars.tier !== undefined || vars.months !== undefined) return 'sub';
  return 'follow';
}

/** The colour a name or number gets on the cream card (all at least 5:1 on it). */
export function stickerHighlight(occasion: Occasion): string {
  if (occasion === 'gift' || occasion === 'sub') return STICKER.berry;
  if (occasion === 'bits') return '#6B3FB8';
  return STICKER.sageInk;
}

// ── The card ────────────────────────────────────────────────────────────────

/** The cream card. The "Corners" setting still works; the starting value is a rounder sticker. */
export function stickerCardStyle(radius: number): CSSProperties {
  return {
    background: STICKER.cream,
    border: `${u(7)} solid ${STICKER.outline}`,
    borderRadius: u(radius === STARTER_RADIUS ? 40 : Math.min(48, Math.max(0, radius))),
    boxShadow: `0 ${u(13)} 0 ${STICKER.outline}`,
    padding: `${u(34)} ${u(38)} ${u(30)}`,
  };
}

/** The text on it: cocoa on cream needs no outline or shadow to be read. */
export function stickerText<T extends TextColours>(text: T, occasion: Occasion): T {
  return {
    ...text,
    color: STICKER.text,
    highlight: stickerHighlight(occasion),
    outline: 'none',
    shadow: false,
  };
}

// ── Motion ──────────────────────────────────────────────────────────────────

/** Names start with "sa-pond-" so nothing else clashes. */
export const STICKER_KEYFRAMES = [
  // A hop: sideways at a steady pace, up and down with gravity, a squash on landing.
  '@keyframes sa-pond-hop-x{0%{opacity:0;transform:translateX(var(--hop-x))}12%{opacity:1}68%,100%{opacity:1;transform:none}}',
  '@keyframes sa-pond-hop-y{0%{transform:translateY(var(--hop-y));animation-timing-function:cubic-bezier(.2,.7,.5,1)}34%{transform:translateY(var(--hop-top)) scale(.96,1.06);animation-timing-function:cubic-bezier(.5,0,.8,.4)}68%{transform:translateY(0) scale(1,1);animation-timing-function:ease-out}76%{transform:translateY(0) scale(1.14,.82);animation-timing-function:ease-in-out}88%{transform:translateY(0) scale(.97,1.05);animation-timing-function:ease-in-out}100%{transform:none}}',
  // Grows out of the edge it sits on.
  '@keyframes sa-pond-grow{0%{opacity:0;transform:translateY(12%) scale(.2)}15%{opacity:1}60%{transform:translateY(0) scale(1.1,1.12)}80%{transform:scale(.97,.96)}100%{opacity:1;transform:none}}',
  // Comes down and settles.
  '@keyframes sa-pond-drop{0%{opacity:0;transform:translateY(calc(var(--u)*-420)) rotate(-16deg);animation-timing-function:cubic-bezier(.5,0,.8,.5)}14%{opacity:1}55%{transform:translateY(0) rotate(0);animation-timing-function:ease-out}72%{transform:translateY(calc(var(--u)*-34)) rotate(5deg);animation-timing-function:ease-in}88%,100%{opacity:1;transform:none}}',
  '@keyframes sa-pond-star{0%{opacity:0;transform:translateY(60%) scale(.2) rotate(-60deg)}60%{opacity:1;transform:translateY(-10%) scale(1.15) rotate(10deg)}100%{opacity:1;transform:none}}',
  '@keyframes sa-pond-sway{0%,100%{transform:rotate(-4deg)}50%{transform:rotate(4deg)}}',
  '@keyframes sa-pond-flag{0%,100%{transform:skewY(-3deg)}50%{transform:skewY(5deg)}}',
  // A frog dancing on the spot.
  '@keyframes sa-pond-dance{0%,100%{transform:scale(1.07,.92);animation-timing-function:cubic-bezier(.2,.7,.4,1)}50%{transform:translateY(-16%) scale(.97,1.05);animation-timing-function:cubic-bezier(.6,0,.8,.3)}}',
  '@keyframes sa-pond-nod{0%,100%{transform:rotate(-7deg)}50%{transform:rotate(7deg)}}',
  '@keyframes sa-pond-bulb{0%,100%{opacity:1}50%{opacity:.35}}',
  '@keyframes sa-pond-unfurl{from{transform:translateY(calc(var(--u)*-240))}to{transform:none}}',
  '@keyframes sa-pond-furl{from{transform:none}to{transform:translateY(calc(var(--u)*-240))}}',
  '@keyframes sa-pond-dive{0%{transform:none;animation-timing-function:ease-out}25%{transform:translateY(-14%);animation-timing-function:ease-in}100%{transform:translateY(220%)}}',
].join('');

/** A drawing that fills the width of its box. */
const fill: CSSProperties = { display: 'block', width: '100%', height: 'auto' };

/**
 * Something that hops into place from the side. `x` and `y` are how far away
 * it starts, `top` the height of the jump (1080p pixels). It stands on the
 * bottom of its box.
 */
function Hop({
  x,
  y = 0,
  top,
  ms = 950,
  delay = 0,
  still,
  style,
  children,
}: {
  x: number;
  y?: number;
  top: number;
  ms?: number;
  delay?: number;
  still: boolean;
  style?: CSSProperties;
  children: ReactNode;
}) {
  return (
    <Motion
      animation={still ? null : `sa-pond-hop-x ${ms}ms linear ${delay}ms both`}
      style={{ ...style, '--hop-x': u(x) } as CSSProperties}
    >
      <Motion
        animation={still ? null : `sa-pond-hop-y ${ms}ms linear ${delay}ms both`}
        style={
          {
            transformOrigin: '50% 100%',
            '--hop-y': u(y),
            '--hop-top': u(-top),
          } as CSSProperties
        }
      >
        {children}
      </Motion>
    </Motion>
  );
}

// ── Who sits on the card ────────────────────────────────────────────────────

/** The gem's colour goes up with the cheer, as on Twitch. */
function gemTone(amount: string | number | undefined): string {
  const n = Number(amount);
  if (!Number.isFinite(n)) return '100';
  return n >= 10_000 ? '10000' : n >= 5000 ? '5000' : n >= 1000 ? '1000' : n >= 100 ? '100' : '1';
}

/** The flag the raid's first frog carries. */
function PondFlag({ still }: { still: boolean }) {
  return (
    <div style={{ position: 'relative' }}>
      <svg
        viewBox="0 0 190 330"
        aria-hidden
        focusable="false"
        style={{ ...fill, overflow: 'visible' }}
      >
        <path d="M18 326 V14" stroke="#4a2c24" strokeWidth="17" strokeLinecap="round" />
        <path d="M18 326 V14" stroke="#f3c969" strokeWidth="6" strokeLinecap="round" />
      </svg>
      <Motion
        animation={still ? null : 'sa-pond-flag 1500ms ease-in-out infinite'}
        style={{ position: 'absolute', inset: 0, transformOrigin: '10% 20%' }}
      >
        <svg
          viewBox="0 0 190 330"
          aria-hidden
          focusable="false"
          style={{ ...fill, overflow: 'visible' }}
        >
          <path
            d="M22 24 C66 6 104 46 178 26 L154 72 L178 120 C104 138 66 98 22 116 Z"
            fill="#8dbb73"
            stroke="#4a2c24"
            strokeWidth="7"
            strokeLinejoin="round"
          />
          <path
            d="M92 70 L98 44 A27 27 0 1 0 110 51 Z"
            fill="#f6ecd9"
            stroke="#4a2c24"
            strokeWidth="5"
            strokeLinejoin="round"
          />
        </svg>
      </Motion>
    </div>
  );
}

/** A present, open, with its lid worn as a hat by whoever was inside. */
function GiftBox({ size, delay, still }: { size: number; delay: number; still: boolean }) {
  const box = size * 1.3;
  return (
    <div style={{ position: 'relative', width: u(box), height: u(size * 1.35) }}>
      <Motion
        animation={
          still ? null : `sa-pond-grow 620ms cubic-bezier(.3,.6,.4,1) ${delay + 420}ms both`
        }
        style={{
          position: 'absolute',
          left: '14%',
          bottom: u(size * 0.5),
          width: '72%',
          transformOrigin: '50% 100%',
        }}
      >
        <Art n="peek" mood="happy" style={fill} />
        <div
          style={{
            position: 'absolute',
            left: '7%',
            bottom: '74%',
            width: '86%',
            transform: 'rotate(-7deg)',
          }}
        >
          <svg viewBox="4 4 372 138" aria-hidden focusable="false" style={fill}>
            <g stroke="#4a2c24" strokeWidth="11" strokeLinejoin="round" strokeLinecap="round">
              <path d="M190 74 C150 10 92 8 88 38 C86 66 140 78 190 74 Z" fill="#8dbb73" />
              <path d="M190 74 C230 10 288 8 292 38 C294 66 240 78 190 74 Z" fill="#8dbb73" />
              <path d="M12 78 H368 V126 Q368 136 356 136 H24 Q12 136 12 126 Z" fill="#d98f7e" />
              <path d="M162 78 H218 V136 H162 Z" fill="#6f9e5d" />
              <circle cx="190" cy="66" r="19" fill="#6f9e5d" />
            </g>
          </svg>
        </div>
      </Motion>
      <Motion
        animation={still ? null : `sa-pond-drop 760ms linear ${delay}ms both`}
        style={{ position: 'absolute', left: 0, right: 0, bottom: 0 }}
      >
        <svg viewBox="0 0 260 112" aria-hidden focusable="false" style={fill}>
          <g stroke="#4a2c24" strokeWidth="9" strokeLinejoin="round">
            <path d="M12 6 H248 L238 106 H22 Z" fill="#e9a595" />
            <path d="M108 6 H152 V106 H108 Z" fill="#8dbb73" />
          </g>
          <g fill="#fffaf0" opacity=".7">
            <circle cx="52" cy="38" r="7" />
            <circle cx="80" cy="76" r="7" />
            <circle cx="184" cy="34" r="7" />
            <circle cx="208" cy="74" r="7" />
          </g>
        </svg>
      </Motion>
    </div>
  );
}

/** What the alert is about, sitting on the top edge of its card. `size` is one frog's width (1080p pixels). */
export function StickerTopper({
  occasion,
  vars,
  size,
  delay,
  align,
  still,
}: {
  occasion: Occasion;
  vars: StreamAlertVars;
  size: number;
  /** When it starts to arrive, in ms (the card comes first). */
  delay: number;
  align: 'left' | 'center' | 'right';
  still: boolean;
}) {
  const frog = (look: { mood?: string; wear?: string }) => <Art n="frog" {...look} style={fill} />;
  let art: ReactNode;
  if (occasion === 'raid') {
    const friend = size * 0.72;
    art = (
      <div style={{ display: 'flex', alignItems: 'flex-end', gap: u(size * 0.04) }}>
        <Hop x={-520} top={90} delay={delay + 260} still={still} style={{ width: u(friend) }}>
          {frog({ mood: 'wow' })}
        </Hop>
        <Hop
          x={-520}
          top={140}
          delay={delay}
          still={still}
          style={{ width: u(size), position: 'relative' }}
        >
          <div style={{ position: 'absolute', left: '-22%', bottom: 0, width: '62%' }}>
            <PondFlag still={still} />
          </div>
          <div style={{ position: 'relative' }}>{frog({ mood: 'happy' })}</div>
        </Hop>
        <Hop x={-620} top={110} delay={delay + 420} still={still} style={{ width: u(friend) }}>
          {frog({ mood: 'awake', wear: 'headphones' })}
        </Hop>
      </div>
    );
  } else if (occasion === 'bits') {
    art = (
      <Motion animation={still ? null : `sa-pond-drop 820ms linear ${delay}ms both`}>
        <Motion
          animation={still ? null : 'sa-pond-sway 2600ms ease-in-out infinite'}
          style={{ width: u(size * 1.05), transformOrigin: '50% 95%' }}
        >
          <Art n="gem" tone={gemTone(vars.amount)} style={fill} />
        </Motion>
      </Motion>
    );
  } else if (occasion === 'gift') {
    art = <GiftBox size={size} delay={delay} still={still} />;
  } else if (occasion === 'sub') {
    art = (
      <div style={{ position: 'relative', width: u(size) }}>
        <Motion
          animation={still ? null : `sa-pond-grow 700ms cubic-bezier(.3,.6,.4,1) ${delay}ms both`}
          style={{
            position: 'absolute',
            left: '-42%',
            bottom: 0,
            width: '184%',
            transformOrigin: '50% 100%',
          }}
        >
          <Art n="lotus" style={fill} />
        </Motion>
        <Motion
          animation={
            still ? null : `sa-pond-grow 620ms cubic-bezier(.3,.6,.4,1) ${delay + 380}ms both`
          }
          style={{ position: 'relative', transformOrigin: '50% 100%' }}
        >
          {frog({ mood: 'happy', wear: 'crown' })}
        </Motion>
      </div>
    );
  } else if (occasion === 'goal') {
    const star = (left: string, bottom: string, width: string, wait: number) => (
      <Motion
        animation={
          still ? null : `sa-pond-star 640ms cubic-bezier(.2,.8,.3,1) ${delay + wait}ms both`
        }
        style={{ position: 'absolute', left, bottom, width }}
      >
        <Art n="star" tone="gold" style={fill} />
      </Motion>
    );
    art = (
      <div style={{ position: 'relative', width: u(size) }}>
        {star('-62%', '34%', '44%', 720)}
        {star('118%', '34%', '44%', 820)}
        <Hop x={-460} top={190} delay={delay} still={still}>
          {frog({ mood: 'happy', wear: 'crown' })}
        </Hop>
      </div>
    );
  } else {
    art = (
      <Hop x={-460} top={190} delay={delay} still={still} style={{ width: u(size) }}>
        {frog({ mood: 'happy' })}
      </Hop>
    );
  }
  return (
    <div
      aria-hidden
      style={{
        position: 'absolute',
        left: align === 'left' ? '22%' : align === 'right' ? '78%' : '50%',
        // It sits on the card's outline, feet a little over the edge.
        bottom: `calc(100% - ${u(occasion === 'gift' ? 6 : size * 0.13)})`,
        transform: 'translateX(-50%)',
        pointerEvents: 'none',
      }}
    >
      {art}
    </div>
  );
}

// ── Letters that read over any game ─────────────────────────────────────────

/**
 * Cream letters with a thick cocoa outline and a hard shadow. The outline is
 * a second copy underneath, made of text-shadows: `paint-order` on HTML text
 * only works in newer browsers than OBS's, and shadows on the letters
 * themselves would cover their neighbours.
 */
export function StickerLetters({
  children,
  size,
  sizeUnit,
}: {
  children: ReactNode;
  /** The letters' size, which the outline follows. */
  size: number;
  /** How a length is written: 1080p units on the stage, plain pixels elsewhere. */
  sizeUnit: (n: number) => string;
}) {
  const reach = size * 0.095;
  const drop = size * 0.085;
  const shadows: string[] = [];
  const ringOf = (radius: number, steps: number, down: number) => {
    for (let i = 0; i < steps; i += 1) {
      const angle = (i / steps) * Math.PI * 2;
      shadows.push(
        `${sizeUnit(Math.cos(angle) * radius)} ${sizeUnit(Math.sin(angle) * radius + down)} 0 ${STICKER.outline}`,
      );
    }
  };
  ringOf(reach, 24, 0);
  ringOf(reach * 0.55, 10, 0);
  ringOf(reach, 24, drop);
  return (
    <span style={{ position: 'relative', display: 'block' }}>
      <span
        aria-hidden
        style={{
          position: 'absolute',
          inset: 0,
          color: STICKER.outline,
          textShadow: shadows.join(', '),
        }}
      >
        {children}
      </span>
      <span style={{ position: 'relative' }}>{children}</span>
    </span>
  );
}

/** A blush ribbon with cut ends. */
export function StickerRibbon({ children }: { children: ReactNode }) {
  const tail = (side: 'left' | 'right'): ReactNode => (
    <svg
      viewBox="0 0 44 48"
      preserveAspectRatio="none"
      aria-hidden
      focusable="false"
      style={{
        position: 'absolute',
        zIndex: -1,
        top: u(16),
        [side]: u(-58),
        width: u(84),
        height: '100%',
        transform: side === 'right' ? 'scaleX(-1)' : undefined,
      }}
    >
      <path
        d="M41 3H3l12 21L3 45h38Z"
        fill={STICKER.ribbonDark}
        stroke={STICKER.outline}
        strokeWidth="7"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
  return (
    <span
      style={{
        position: 'relative',
        zIndex: 0,
        isolation: 'isolate',
        display: 'inline-block',
        boxSizing: 'border-box',
        maxWidth: '84%',
        padding: `${u(8)} ${u(30)} ${u(11)}`,
      }}
    >
      {tail('left')}
      {tail('right')}
      <span
        style={{
          position: 'absolute',
          inset: 0,
          background: STICKER.ribbon,
          border: `${u(6)} solid ${STICKER.outline}`,
          borderRadius: u(16),
        }}
      />
      <span style={{ position: 'relative' }}>{children}</span>
    </span>
  );
}

// ── The Raid Party's dressing ───────────────────────────────────────────────

/** Where the string of flags hangs, 0 to 1 across the screen: two swags meeting in the middle. */
function swag(t: number): { x: number; y: number; angle: number } {
  const first = t < 0.5;
  const k = first ? t * 2 : t * 2 - 1;
  const [a, b, c] = first
    ? ([
        [-20, 14],
        [480, 150],
        [960, 30],
      ] as const)
    : ([
        [960, 30],
        [1440, 150],
        [1940, 14],
      ] as const);
  const at = (i: 0 | 1) => (1 - k) ** 2 * a[i] + 2 * (1 - k) * k * b[i] + k * k * c[i];
  const slope = (i: 0 | 1) => 2 * (1 - k) * (b[i] - a[i]) + 2 * k * (c[i] - b[i]);
  return { x: at(0), y: at(1), angle: (Math.atan2(slope(1), slope(0)) * 180) / Math.PI };
}
const FLAG_COLOURS = [STICKER.sage, STICKER.cream, STICKER.ribbon, STICKER.gold] as const;
const FLAGS = Array.from({ length: 22 }, (_, i) => ({
  ...swag((i + 0.5) / 22),
  colour: FLAG_COLOURS[i % FLAG_COLOURS.length],
}));

/** Party flags along the top of the screen. */
export function Bunting({
  leaving,
  outMs,
  still,
}: {
  leaving: boolean;
  outMs: number;
  still: boolean;
}) {
  return (
    <Motion
      animation={
        still
          ? null
          : leaving
            ? `sa-pond-furl ${Math.min(outMs, 700)}ms cubic-bezier(.6,0,.9,.4) both`
            : 'sa-pond-unfurl 900ms cubic-bezier(.2,1.2,.4,1) both'
      }
      style={{
        position: 'absolute',
        left: 0,
        right: 0,
        top: 0,
        opacity: still && leaving ? 0 : undefined,
      }}
    >
      <svg viewBox="0 0 1920 190" aria-hidden focusable="false" style={fill}>
        <path
          d="M-20 14 Q480 150 960 30 Q1440 150 1940 14"
          fill="none"
          stroke={STICKER.outline}
          strokeWidth="9"
        />
        {FLAGS.map((flag, i) => (
          <path
            key={i}
            transform={`translate(${flag.x.toFixed(0)} ${flag.y.toFixed(0)}) rotate(${flag.angle.toFixed(1)})`}
            d="M-33 0 H33 L0 72 Z"
            fill={flag.colour}
            stroke={STICKER.outline}
            strokeWidth="8"
            strokeLinejoin="round"
          />
        ))}
      </svg>
    </Motion>
  );
}

/** The dancers, in the order they hop in: the one at the front carries the flag. */
const DANCERS = [
  { x: 1238, w: 226, mood: 'happy', wear: '' },
  { x: 1012, w: 160, mood: 'happy', wear: 'crown' },
  { x: 832, w: 150, mood: 'wow', wear: '' },
  { x: 652, w: 150, mood: 'happy', wear: 'glasses' },
  { x: 472, w: 160, mood: 'happy', wear: 'headphones' },
  { x: 292, w: 150, mood: 'wow', wear: '' },
  { x: 112, w: 156, mood: 'happy', wear: 'nightcap' },
] as const;
const BEAT_MS = 1200;

/** Frogs hopping in along the bottom of the screen to dance, the raider first (see partyFrogs). */
export function DancingFrogs({
  count,
  leaving,
  outMs,
  still,
}: {
  count: number;
  leaving: boolean;
  outMs: number;
  still: boolean;
}) {
  if (still && leaving) return null;
  return (
    <div aria-hidden style={{ position: 'absolute', inset: 0 }}>
      {DANCERS.slice(0, count).map((dancer, i) => {
        const wait = 500 + i * 230;
        return (
          <Motion
            key={dancer.x}
            animation={
              leaving && !still
                ? `sa-pond-dive ${Math.round(Math.min(outMs * 0.7, 800))}ms linear ${Math.round(Math.min(outMs * 0.04, 60) * i)}ms both`
                : null
            }
            style={{
              position: 'absolute',
              left: u(dancer.x - dancer.w / 2),
              bottom: u(78),
              width: u(dancer.w),
            }}
          >
            <Hop x={-(dancer.x + 200)} top={240} ms={1100} delay={wait} still={still}>
              {i === 0 && (
                <div style={{ position: 'absolute', left: '-26%', bottom: 0, width: '64%' }}>
                  <PondFlag still={still} />
                </div>
              )}
              <Motion
                animation={
                  still
                    ? null
                    : `sa-pond-dance ${BEAT_MS / 2}ms linear ${wait + 1100 + (i % 2) * (BEAT_MS / 4)}ms infinite`
                }
                style={{ position: 'relative', transformOrigin: '50% 100%' }}
              >
                <Art n="frog" mood={dancer.mood} wear={dancer.wear} style={fill} />
              </Motion>
            </Hop>
          </Motion>
        );
      })}
    </div>
  );
}

const BULBS = Array.from({ length: 16 }, (_, i) => ({
  x: 150 + 124 * Math.cos((i * Math.PI) / 8),
  y: 150 + 124 * Math.sin((i * Math.PI) / 8),
}));

/** The raider's picture in a ring of bulbs, or a dancing frog when there is none (or it won't load). */
export function StickerPortrait({
  url,
  size,
  still,
}: {
  url: string | null;
  size: number;
  still: boolean;
}) {
  const [broken, setBroken] = useState<string | null>(null);
  const bulbs = (even: boolean) => (
    <svg
      viewBox="0 0 300 300"
      aria-hidden
      focusable="false"
      style={{ ...fill, position: 'absolute', inset: 0 }}
    >
      {BULBS.map(
        (bulb, i) =>
          (i % 2 === 0) === even && (
            <circle
              key={i}
              cx={bulb.x.toFixed(1)}
              cy={bulb.y.toFixed(1)}
              r="10"
              fill={even ? STICKER.gold : STICKER.cream}
              stroke={STICKER.outline}
              strokeWidth="4"
            />
          ),
      )}
    </svg>
  );
  // One soft change of the bulbs a beat: far slower than a flash.
  const glow = (delay: number) =>
    still ? null : `sa-pond-bulb ${BEAT_MS}ms ease-in-out ${delay}ms infinite`;
  return (
    <div
      aria-hidden
      style={{
        position: 'relative',
        width: u(size),
        height: u(size),
        margin: `0 auto ${u(16)}`,
      }}
    >
      <div
        style={{
          position: 'absolute',
          inset: '16%',
          borderRadius: '50%',
          overflow: 'hidden',
          background: '#CFE3BD',
        }}
      >
        {url && broken !== url ? (
          <img
            src={url}
            alt=""
            draggable={false}
            referrerPolicy="no-referrer"
            onError={() => setBroken(url)}
            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
          />
        ) : (
          <Motion
            animation={still ? null : `sa-pond-nod ${BEAT_MS}ms ease-in-out infinite`}
            style={{ marginTop: '9%', transformOrigin: '50% 90%' }}
          >
            <Art n="frog" mood="happy" style={fill} />
          </Motion>
        )}
      </div>
      <svg
        viewBox="0 0 300 300"
        aria-hidden
        focusable="false"
        style={{ ...fill, position: 'absolute', inset: 0 }}
      >
        <circle cx="150" cy="150" r="124" fill="none" stroke="#4a2c24" strokeWidth="50" />
        <circle cx="150" cy="150" r="124" fill="none" stroke="#e9a595" strokeWidth="34" />
      </svg>
      <Motion animation={glow(0)} style={{ position: 'absolute', inset: 0 }}>
        {bulbs(true)}
      </Motion>
      <Motion animation={glow(-BEAT_MS / 2)} style={{ position: 'absolute', inset: 0 }}>
        {bulbs(false)}
      </Motion>
    </div>
  );
}

// ── Never in the way ────────────────────────────────────────────────────────

/**
 * Keeps one failing piece from taking the rest of the overlay with it: what
 * threw is left out, and `onError` runs once.
 */
export class KeepPlaying extends Component<
  { children: ReactNode; onError?: () => void },
  { failed: boolean }
> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override componentDidCatch(): void {
    this.props.onError?.();
  }

  override render(): ReactNode {
    return this.state.failed ? null : this.props.children;
  }
}
