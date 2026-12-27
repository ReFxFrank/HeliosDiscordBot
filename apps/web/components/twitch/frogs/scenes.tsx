'use client';

import type { CSSProperties, ReactNode } from 'react';
import {
  FROG_COPIES_PER_SHINY,
  FROG_RARITY_LOOK,
  frogBoxRattles,
  frogBoxTiming,
  type FrogBoxTiming,
  type FrogRarity,
  type FrogRarityLook,
} from '../../../lib/frog-box';
import { streamAlertFontFamily } from '../../../lib/stream-alert-fonts';
import { u } from '../../../lib/stream-alert-motion';
import { STICKER } from '../stream-alerts/stickers';
import { BoxBack, BoxEyes, BoxFront, BoxLid, BOX_RATIO } from './box-art';
import { FrogArt, FrogSilhouette, FROG_RATIO } from './frog-art';
import { MoveBox, type Move } from './motion';

/**
 * What the frog box shows on stream, drawn on the 1920 × 1080 stage
 * (StreamAlertStage): opening a box, a viewer's collection, and one frog shown
 * off. Each is a fixed scene played from its start; which one is up, and for
 * how long, is the player's business.
 */

const DISPLAY = streamAlertFontFamily('fredoka');
const BODY = streamAlertFontFamily('nunito');
const INK = STICKER.outline;
const MIDDLE = 960;
/** Where the frogs stand. */
const GROUND = 712;

export interface FrogBoxResult {
  viewer: string;
  frog: { id: number; name: string; rarity: FrogRarity };
  isNew: boolean;
  /** What the viewer has of it now. */
  copies: number;
  shinies: number;
  /** This was the fifth copy: it became a Shiny. */
  merged: boolean;
  owned: number;
  total: number;
}

const box = (left: number, top: number, width: number, height?: number): CSSProperties => ({
  position: 'absolute',
  left: u(left),
  top: u(top),
  width: u(width),
  ...(height === undefined ? {} : { height: u(height) }),
});

const card: CSSProperties = {
  boxSizing: 'border-box',
  background: STICKER.cream,
  color: STICKER.text,
  border: `${u(7)} solid ${INK}`,
  boxShadow: `0 ${u(11)} 0 ${INK}`,
  borderRadius: u(38),
};

const oneLine: CSSProperties = {
  overflow: 'hidden',
  whiteSpace: 'nowrap',
  textOverflow: 'ellipsis',
};

/** How an id is written on screen and in chat. */
export const frogNumber = (id: number): string => `#${id}`;

// ── Pieces ──────────────────────────────────────────────────────────────────

function Pip({ size, fill = STICKER.cream }: { size: number; fill?: string }) {
  return (
    <svg
      viewBox="0 0 40 40"
      aria-hidden
      focusable="false"
      style={{ display: 'block', width: u(size), height: u(size), overflow: 'visible' }}
    >
      <g fill={fill} stroke={INK} strokeWidth="4">
        {[0, 72, 144, 216, 288].map((turn) => (
          <ellipse
            key={turn}
            cx="20"
            cy="10.5"
            rx="6.6"
            ry="8"
            transform={`rotate(${turn} 20 20)`}
          />
        ))}
      </g>
      <circle cx="20" cy="20" r="6" fill={INK} />
    </svg>
  );
}

/** The rarity's ribbon: its name between its blossoms. */
function RarityRibbon({ look, size = 40 }: { look: FrogRarityLook; size?: number }) {
  return (
    <div
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: u(size * 0.3),
        padding: `${u(size * 0.12)} ${u(size * 0.6)}`,
        borderRadius: u(size),
        border: `${u(6)} solid ${INK}`,
        background: look.main,
        color: STICKER.text,
        fontFamily: DISPLAY,
        fontWeight: 700,
        fontSize: u(size),
        lineHeight: 1.15,
        letterSpacing: '.03em',
        textTransform: 'uppercase',
        whiteSpace: 'nowrap',
      }}
    >
      <span>{look.label}</span>
      <span style={{ display: 'flex', gap: u(size * 0.08) }}>
        {Array.from({ length: look.pips }, (_, i) => (
          <Pip key={i} size={size * 0.82} />
        ))}
      </span>
    </div>
  );
}

const RAYS = Array.from({ length: 14 }, (_, i) => {
  const at = (turn: number) => {
    const a = (Math.PI * 2 * turn) / 14;
    return `${(200 + 190 * Math.cos(a)).toFixed(1)} ${(200 + 190 * Math.sin(a)).toFixed(1)}`;
  };
  return `M200 200L${at(i)}A190 190 0 0 1 ${at(i + 0.5)}Z`;
}).join('');
/** A ring of scallops, like the edge of a doily. */
const SCALLOPS = Array.from({ length: 28 }, (_, i) => {
  const a = (Math.PI * 2 * i) / 28;
  return { x: (200 + 186 * Math.cos(a)).toFixed(1), y: (200 + 186 * Math.sin(a)).toFixed(1) };
});

/** The round sunburst behind a frog, so it reads over any game. */
function Sunburst({ look, spin }: { look: FrogRarityLook; spin: boolean }) {
  const svg: CSSProperties = {
    position: 'absolute',
    inset: 0,
    width: '100%',
    height: '100%',
    overflow: 'visible',
  };
  return (
    <>
      <svg viewBox="0 0 400 400" aria-hidden focusable="false" style={svg}>
        {/* All the outlines first, so none crosses the next scallop. */}
        {[
          { r: 28.5, fill: INK },
          { r: 20, fill: look.main },
        ].map(({ r, fill }) => (
          <g key={r} fill={fill}>
            {SCALLOPS.map((s) => (
              <circle key={`${s.x},${s.y}`} cx={s.x} cy={s.y} r={r} />
            ))}
          </g>
        ))}
        <circle cx="200" cy="200" r="186" fill={look.main} />
        <circle cx="200" cy="200" r="168" fill={look.disc} stroke={INK} strokeWidth="6" />
      </svg>
      <MoveBox
        moves={spin ? { name: 'fb-turn', ms: 40_000, ease: 'linear', times: Infinity } : null}
        style={{ position: 'absolute', inset: '9.3%' }}
      >
        <svg viewBox="10 10 380 380" aria-hidden focusable="false" style={svg}>
          <path d={RAYS} fill={look.rays} />
        </svg>
      </MoveBox>
    </>
  );
}

/** The lily pad everyone stands on, in a little water. */
function Pad() {
  return (
    <svg
      viewBox="0 0 640 170"
      aria-hidden
      focusable="false"
      style={{ display: 'block', width: '100%', height: 'auto', overflow: 'visible' }}
    >
      <ellipse cx="320" cy="96" rx="308" ry="62" fill="#a9d8e8" stroke={INK} strokeWidth="9" />
      <g fill="none" stroke={STICKER.cream} strokeWidth="6" strokeLinecap="round" opacity=".9">
        <path d="M40 112C60 128 96 138 130 143" />
        <path d="M600 108C588 120 570 128 548 134" />
      </g>
      <path
        d="M74 74V92C74 120 184 136 320 136C456 136 566 120 566 92V74Z"
        fill="#6f9e5d"
        stroke={INK}
        strokeWidth="9"
        strokeLinejoin="round"
      />
      <path
        d="M392 58L446 34C520 40 566 56 566 74C566 102 456 118 320 118C184 118 74 102 74 74C74 46 184 30 320 30C344 30 366 30.500 388 31.500Z"
        fill={STICKER.sage}
        stroke={INK}
        strokeWidth="9"
        strokeLinejoin="round"
      />
      <g fill="none" stroke="#6f9e5d" strokeWidth="5" strokeLinecap="round">
        <path d="M290 72L132 64" />
        <path d="M296 80L176 98" />
        <path d="M330 84L338 108" />
        <path d="M352 80L478 96" />
        <path d="M360 72L520 70" />
      </g>
    </svg>
  );
}

/** A puff of cloud: uneven bumps round a middle. */
const PUFFS = [46, 58, 42, 62, 48, 56, 44, 60, 50]
  .map((r, i) => {
    const a = (Math.PI * 2 * i) / 9 - 0.4;
    return {
      x: +(200 + 122 * Math.cos(a)).toFixed(1),
      y: +(200 + 122 * Math.sin(a)).toFixed(1),
      r,
    };
  })
  .concat([
    // A wide foot, so nothing shows beside it.
    { x: 74, y: 336, r: 54 },
    { x: 150, y: 346, r: 52 },
    { x: 250, y: 346, r: 52 },
    { x: 326, y: 336, r: 54 },
  ]);

function Puff() {
  return (
    <svg
      viewBox="0 0 400 400"
      aria-hidden
      focusable="false"
      style={{ display: 'block', width: '100%', height: '100%', overflow: 'visible' }}
    >
      <g fill={INK}>
        {PUFFS.map((p) => (
          <circle key={p.x} cx={p.x} cy={p.y} r={p.r + 6} />
        ))}
      </g>
      <g fill={STICKER.cream}>
        {PUFFS.map((p) => (
          <circle key={p.x} cx={p.x} cy={p.y} r={p.r} />
        ))}
        <circle cx="200" cy="200" r="128" />
      </g>
      <g fill="none" stroke="#e6d5b8" strokeWidth="8" strokeLinecap="round">
        <path d="M128 168C132 140 152 126 176 126" />
        <path d="M272 232C268 260 248 274 224 274" />
        <path d="M150 262C158 272 168 278 180 280" />
      </g>
    </svg>
  );
}

const CONFETTI_SHAPES = [
  'M0 -14C11 -9 13 5 0 14C-13 5 -11 -9 0 -14Z',
  'M0 -13L3.500 -4L13 -4L5.500 2.500L8 12L0 6.500L-8 12L-5.500 2.500L-13 -4L-3.500 -4Z',
  'M-9 -9H9V9H-9Z',
] as const;

/** Leaves, stars and paper flying out of the box. The spread is fixed: every box bursts alike. */
function Confetti({ look, at, count }: { look: FrogRarityLook; at: number; count: number }) {
  return (
    <>
      {Array.from({ length: count }, (_, i) => {
        const turn = (i * 137.5 * Math.PI) / 180;
        const reach = 260 + ((i * 53) % 7) * 42;
        const x = Math.cos(turn) * reach * 1.25;
        const y = Math.sin(turn) * reach * 0.72 - 130;
        const spin = ((i * 71) % 360) - 180;
        return (
          <MoveBox
            key={i}
            moves={{
              name: 'fb-fly',
              ms: 1_500 + ((i * 97) % 600),
              at: at + ((i * 31) % 120),
              ease: 'cubic-bezier(.15,.7,.4,1)',
            }}
            style={
              {
                ...box(MIDDLE - 22, GROUND - 330, 44),
                '--x': u(x),
                '--y': u(y),
                '--x2': u(x * 1.12),
                '--y2': u(y + 280),
                '--r': `${spin}deg`,
                '--r2': `${spin * 2.4}deg`,
              } as CSSProperties
            }
          >
            <svg viewBox="-18 -18 36 36" aria-hidden style={{ display: 'block', width: '100%' }}>
              <path
                d={CONFETTI_SHAPES[i % CONFETTI_SHAPES.length]}
                fill={look.confetti[i % look.confetti.length]}
                stroke={INK}
                strokeWidth="3"
                strokeLinejoin="round"
              />
            </svg>
          </MoveBox>
        );
      })}
    </>
  );
}

/** A viewer's name and the words after it. A name too long is cut; the words never are. */
function Named({ viewer, children }: { viewer: string; children: ReactNode }) {
  return (
    <span style={{ display: 'flex', justifyContent: 'center', minWidth: 0 }}>
      <span style={{ ...oneLine, minWidth: 0, color: STICKER.sageInk }}>{viewer}</span>
      <span style={{ flex: 'none', whiteSpace: 'pre' }}>{children}</span>
    </span>
  );
}

// ── The name card ───────────────────────────────────────────────────────────

/** Five little pads filling up toward the next Shiny. */
function CopyPads({ copies }: { copies: number }) {
  return (
    <span style={{ display: 'inline-flex', gap: u(7) }}>
      {Array.from({ length: FROG_COPIES_PER_SHINY }, (_, i) => (
        <span
          key={i}
          style={{
            boxSizing: 'border-box',
            width: u(30),
            height: u(30),
            borderRadius: '50%',
            border: `${u(5)} solid ${INK}`,
            background: i < copies ? STICKER.sage : 'transparent',
          }}
        />
      ))}
    </span>
  );
}

function NameCard({
  look,
  frog,
  shiny,
  top,
  children,
}: {
  look: FrogRarityLook;
  frog: FrogBoxResult['frog'];
  shiny: boolean;
  /** The small line above the name. */
  top: ReactNode;
  children: ReactNode;
}) {
  return (
    <div
      style={{
        ...card,
        position: 'relative',
        padding: `${u(40)} ${u(40)} ${u(20)}`,
        textAlign: 'center',
        fontFamily: BODY,
      }}
    >
      <div style={{ position: 'absolute', left: 0, right: 0, top: u(-36), textAlign: 'center' }}>
        <RarityRibbon look={look} />
      </div>
      <div style={{ ...oneLine, fontSize: u(36), fontWeight: 800, lineHeight: 1.2 }}>{top}</div>
      <div
        style={{
          display: 'flex',
          alignItems: 'baseline',
          justifyContent: 'center',
          gap: u(20),
          fontFamily: DISPLAY,
          fontWeight: 700,
          lineHeight: 1.22,
        }}
      >
        <span style={{ ...oneLine, minWidth: 0, fontSize: u(86) }}>
          {shiny && <span style={{ color: '#a3620e' }}>Shiny </span>}
          {frog.name}
        </span>
        <span style={{ fontSize: u(50), color: STICKER.berry }}>{frogNumber(frog.id)}</span>
      </div>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          gap: u(26),
          fontSize: u(36),
          fontWeight: 800,
          lineHeight: 1.2,
          whiteSpace: 'nowrap',
        }}
      >
        {children}
      </div>
    </div>
  );
}

const Dot = () => <span style={{ color: STICKER.ribbonDark }}>•</span>;

/** The rubber stamp for a frog this viewer didn't have. */
function Stamp({ text, colour }: { text: string; colour: string }) {
  return (
    <div
      style={{
        display: 'inline-block',
        padding: `${u(4)} ${u(26)}`,
        borderRadius: u(22),
        border: `${u(7)} solid ${INK}`,
        background: colour,
        color: STICKER.cream,
        fontFamily: DISPLAY,
        fontWeight: 700,
        fontSize: u(58),
        lineHeight: 1.1,
      }}
    >
      {text}
    </div>
  );
}

// ── Opening a box ───────────────────────────────────────────────────────────

const FROG_W = 590;
const FROG_H = FROG_W / FROG_RATIO;
const BOX_W = 470;
const BOX_H = BOX_W / BOX_RATIO;
const FILL: CSSProperties = { position: 'absolute', inset: 0 };

/**
 * What the box as a whole does: drop in, shake, squash, vanish. Used twice, so
 * the frog can come up between its back and its front.
 */
function BoxLayers({
  t,
  quick,
  gone,
  children,
}: {
  t: FrogBoxTiming;
  quick: boolean;
  /** What vanishes at the pop. */
  gone: ReactNode;
  /** What doesn't: the lid, which flies off. */
  children?: ReactNode;
}) {
  const base: CSSProperties = { ...FILL, transformOrigin: '50% 95%' };
  return (
    <MoveBox
      moves={{ name: 'fb-drop', ms: quick ? 400 : 900, at: quick ? 0 : 80, ease: 'ease-in-out' }}
      style={{
        ...box(MIDDLE - BOX_W / 2, GROUND - BOX_H + 26, BOX_W, BOX_H),
        transformOrigin: '50% 95%',
      }}
    >
      <MoveBox
        moves={{ name: 'fb-squash', ms: 220, at: t.popAt - 220, ease: 'ease-in' }}
        style={base}
      >
        <MoveBox
          moves={frogBoxRattles(t).map((shake) => ({
            name: 'fb-rattle',
            ...shake,
            ease: 'ease-in-out',
            fill: 'none' as const,
          }))}
          style={base}
        >
          <MoveBox
            moves={{ name: 'fb-box-gone', ms: 420, at: t.popAt, ease: 'ease-in' }}
            style={base}
          >
            {gone}
          </MoveBox>
          {children}
        </MoveBox>
      </MoveBox>
    </MoveBox>
  );
}

/** The four copies already owned, and which way each hops in from. */
const COPY_W = 240;
const OLD_COPIES = [
  { x: 700, from: -640, down: 62 },
  { x: 500, from: -520, down: 14 },
  { x: 1_220, from: 640, down: 62 },
  { x: 1_420, from: 520, down: 14 },
] as const;

/** One box, from landing to leaving. `quick` is the short version for a rush. */
export function BoxScene({ result, quick = false }: { result: FrogBoxResult; quick?: boolean }) {
  const { frog, merged, isNew } = result;
  const look = FROG_RARITY_LOOK[frog.rarity];
  const t = frogBoxTiming({ quick, merged, rarity: frog.rarity });
  const joinAt = t.popAt + 1_550;
  const leave: Move = { name: 'fb-leave', ms: t.endAt - t.leaveAt, at: t.leaveAt, ease: 'ease-in' };
  const grand = frog.rarity === 'legendary' || merged;
  const boxMoves = { t, quick };

  return (
    <MoveBox moves={leave} style={{ ...FILL, transformOrigin: '50% 80%' }}>
      {/* The sunburst opens as the lid goes. */}
      <MoveBox
        moves={{ name: 'fb-pop', ms: 520, at: t.popAt, ease: 'ease-out' }}
        style={box(MIDDLE - 345, 44, 690, 690)}
      >
        <Sunburst look={look} spin />
      </MoveBox>
      {grand &&
        [0, 260, 520].map((wait) => (
          <MoveBox
            key={wait}
            moves={{ name: 'fb-ring', ms: 1_300, at: t.revealAt - 200 + wait }}
            style={{
              ...box(MIDDLE - 400, -10, 800, 800),
              boxSizing: 'border-box',
              borderRadius: '50%',
              border: `${u(14)} solid ${look.main}`,
            }}
          />
        ))}

      <MoveBox
        moves={{ name: 'fb-rise', ms: quick ? 300 : 500 }}
        style={box(MIDDLE - 400, GROUND - 82, 800)}
      >
        <Pad />
      </MoveBox>

      {/* The back of the box, and who's looking out. */}
      <BoxLayers
        {...boxMoves}
        gone={
          <>
            <BoxBack />
            {!quick && (
              <MoveBox
                moves={{ name: 'fb-eyes', ms: 900, at: t.popAt - 1_120, ease: 'ease-in-out' }}
                style={FILL}
              >
                <BoxEyes />
              </MoveBox>
            )}
          </>
        }
      />

      {/* The frog. */}
      <MoveBox
        moves={{ name: 'fb-leap', ms: 760, at: t.popAt, ease: 'linear' }}
        style={{
          ...box(MIDDLE - FROG_W / 2, GROUND - FROG_H + 34, FROG_W, FROG_H),
          transformOrigin: '50% 94%',
        }}
      >
        <MoveBox moves={merged ? { name: 'fb-hide', ms: 80, at: joinAt + 700 } : null} style={FILL}>
          <FrogArt id={frog.id} />
        </MoveBox>
      </MoveBox>

      {/* The front of the box, and its lid. */}
      <BoxLayers {...boxMoves} gone={<BoxFront />}>
        <MoveBox
          moves={{ name: 'fb-lid-off', ms: 900, at: t.popAt, ease: 'ease-out' }}
          style={{ ...FILL, transformOrigin: '50% 35%' }}
        >
          <MoveBox
            moves={
              quick
                ? null
                : { name: 'fb-lid-peek', ms: 900, at: t.popAt - 1_120, ease: 'ease-in-out' }
            }
            style={{ ...FILL, transformOrigin: '15% 40%' }}
          >
            <BoxLid />
          </MoveBox>
        </MoveBox>
      </BoxLayers>

      {merged &&
        OLD_COPIES.map((copy, i) => (
          <MoveBox
            key={copy.x}
            moves={{ name: 'fb-copy-in', ms: 620, at: t.popAt + 620 + i * 90 }}
            style={
              {
                ...box(copy.x - COPY_W / 2, GROUND - COPY_W / FROG_RATIO + copy.down, COPY_W),
                // Beside the screen's edge they hop in from nearer by (FrogPlace).
                '--x': `calc(${u(copy.from)} * var(--fb-hop, 1))`,
                transformOrigin: '50% 100%',
              } as CSSProperties
            }
          >
            <MoveBox
              moves={{ name: 'fb-copy-join', ms: 640, at: joinAt, ease: 'ease-in' }}
              style={
                {
                  '--j': u(MIDDLE - copy.x),
                  '--r': `${copy.from > 0 ? -90 : 90}deg`,
                } as CSSProperties
              }
            >
              <FrogArt id={frog.id} />
            </MoveBox>
          </MoveBox>
        ))}
      {merged && (
        <>
          <MoveBox
            moves={{ name: 'fb-pop', ms: 620, at: t.revealAt - 260 }}
            style={{
              ...box(MIDDLE - FROG_W / 2, GROUND - FROG_H + 34, FROG_W, FROG_H),
              transformOrigin: '50% 94%',
            }}
          >
            <FrogArt id={frog.id} shiny />
          </MoveBox>
          {/* One soft cream puff covers the swap. */}
          <MoveBox
            moves={{ name: 'fb-flash', ms: 620, at: joinAt + 420, ease: 'ease-in-out' }}
            style={{
              ...box(MIDDLE - 330, GROUND - 570, 660, 660),
            }}
          >
            <Puff />
          </MoveBox>
        </>
      )}

      <Confetti look={look} at={t.popAt} count={grand && !merged ? 44 : 20} />
      {merged && <Confetti look={FROG_RARITY_LOOK.legendary} at={t.revealAt - 200} count={36} />}

      {/* Whose box it is, until the frog is out. */}
      <MoveBox
        moves={{ name: 'fb-hide', ms: 160, at: t.popAt - 60 }}
        style={box(MIDDLE - 640, 794, 1_280)}
      >
        <MoveBox
          moves={{ name: 'fb-rise', ms: quick ? 300 : 480, at: quick ? 80 : 520 }}
          style={{ display: 'flex', justifyContent: 'center' }}
        >
          <div
            style={{
              ...card,
              maxWidth: '100%',
              padding: `${u(16)} ${u(44)}`,
              fontFamily: DISPLAY,
              fontWeight: 600,
              fontSize: u(54),
              lineHeight: 1.2,
            }}
          >
            <Named viewer={result.viewer}>{' opens a frog box'}</Named>
          </div>
        </MoveBox>
      </MoveBox>

      <MoveBox
        moves={{ name: 'fb-rise', ms: quick ? 320 : 460, at: t.cardAt }}
        style={box(MIDDLE - 500, 784, 1_000)}
      >
        <NameCard
          look={look}
          frog={frog}
          shiny={merged}
          top={
            <Named viewer={result.viewer}>
              {merged ? ` merged ${FROG_COPIES_PER_SHINY} copies into` : ' found'}
            </Named>
          }
        >
          {!merged && (
            <>
              <CopyPads copies={result.copies} />
              <span>
                {result.copies} of {FROG_COPIES_PER_SHINY} to a Shiny
              </span>
              <Dot />
            </>
          )}
          <span>
            {result.owned} of {result.total} frogs
          </span>
        </NameCard>
      </MoveBox>
      {(isNew || merged) && (
        <MoveBox
          moves={{ name: 'fb-stamp', ms: 380, at: t.cardAt + (quick ? 260 : 480) }}
          style={{ ...box(merged ? 1_250 : 1_290, 728, 300), transform: 'rotate(-8deg)' }}
        >
          <Stamp text={merged ? 'SHINY!' : 'NEW!'} colour={merged ? '#a3620e' : STICKER.berry} />
        </MoveBox>
      )}
    </MoveBox>
  );
}

// ── Cards from chat ─────────────────────────────────────────────────────────

const inAndOut = (ms: number): Move[] => [
  { name: 'fb-pop', ms: 480 },
  { name: 'fb-leave', ms: 420, at: ms - 420, ease: 'ease-in' },
];

/** !showfrog: one frog, large. */
export function ShowScene({
  viewer,
  frog,
  copies,
  shinies,
  ms = 5_000,
}: {
  viewer: string;
  frog: FrogBoxResult['frog'];
  copies: number;
  shinies: number;
  ms?: number;
}) {
  const look = FROG_RARITY_LOOK[frog.rarity];
  const [enter, exit] = inAndOut(ms);
  return (
    <MoveBox moves={exit} style={FILL}>
      <MoveBox moves={enter} style={FILL}>
        <div style={box(MIDDLE - 345, 44, 690, 690)}>
          <Sunburst look={look} spin />
        </div>
        <div style={box(MIDDLE - 400, GROUND - 82, 800)}>
          <Pad />
        </div>
        <div style={box(MIDDLE - FROG_W / 2, GROUND - FROG_H + 34, FROG_W)}>
          <FrogArt id={frog.id} shiny={shinies > 0} />
        </div>
        <div style={box(MIDDLE - 500, 784, 1_000)}>
          <NameCard
            look={look}
            frog={frog}
            shiny={shinies > 0}
            top={<Named viewer={viewer}>{' shows off'}</Named>}
          >
            <span>
              {copies} {copies === 1 ? 'copy' : 'copies'}
            </span>
            {shinies > 0 && (
              <>
                <Dot />
                <span>{shinies} Shiny</span>
              </>
            )}
          </NameCard>
        </div>
      </MoveBox>
    </MoveBox>
  );
}

export interface FrogCell {
  id: number;
  rarity: FrogRarity;
  copies: number;
  shinies: number;
}

/** !frogs: everything they have, and the outlines of what they don't. */
export function CollectionScene({
  viewer,
  frogs,
  ms = 8_000,
}: {
  viewer: string;
  frogs: readonly FrogCell[];
  ms?: number;
}) {
  const owned = frogs.filter((f) => f.copies > 0 || f.shinies > 0).length;
  const shinies = frogs.reduce((sum, f) => sum + f.shinies, 0);
  // Always four rows at most, so a new frog needs no new layout.
  const columns = Math.max(6, Math.ceil(frogs.length / 4));
  const artWidth = Math.min(164, 1_610 / columns - 62);
  const [enter, exit] = inAndOut(ms);
  return (
    <MoveBox moves={exit} style={FILL}>
      <MoveBox moves={enter} style={box(110, 40, 1_700, 984)}>
        <div
          style={{
            ...card,
            height: '100%',
            display: 'flex',
            flexDirection: 'column',
            padding: `${u(22)} ${u(34)} ${u(28)}`,
            fontFamily: DISPLAY,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: u(30), marginBottom: u(18) }}>
            <div
              style={{
                display: 'flex',
                flex: '1 1 auto',
                minWidth: 0,
                fontSize: u(58),
                lineHeight: 1.25,
                fontWeight: 700,
              }}
            >
              <Named viewer={viewer}>’s frogs</Named>
            </div>
            <div style={{ flex: 'none', fontSize: u(48), fontWeight: 600, whiteSpace: 'nowrap' }}>
              {owned} of {frogs.length}
              {shinies > 0 && <span style={{ color: '#a3620e' }}> · {shinies} Shiny</span>}
            </div>
            <div
              style={{
                flex: `0 0 ${u(210)}`,
                height: u(38),
                boxSizing: 'border-box',
                border: `${u(6)} solid ${INK}`,
                borderRadius: u(20),
                overflow: 'hidden',
                background: '#f3e6cf',
              }}
            >
              <div
                style={{
                  width: `${frogs.length ? (owned / frogs.length) * 100 : 0}%`,
                  height: '100%',
                  background: STICKER.sage,
                }}
              />
            </div>
          </div>
          <div
            style={{
              flex: 1,
              minHeight: 0,
              display: 'grid',
              gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
              gridAutoRows: 'minmax(0, 1fr)',
              gap: u(14),
            }}
          >
            {frogs.map((frog, i) => (
              <MoveBox
                key={frog.id}
                moves={{ name: 'fb-cell', ms: 340, at: 300 + i * 26 }}
                style={{ minWidth: 0, minHeight: 0 }}
              >
                <Cell frog={frog} artWidth={artWidth} />
              </MoveBox>
            ))}
          </div>
        </div>
      </MoveBox>
    </MoveBox>
  );
}

function Cell({ frog, artWidth }: { frog: FrogCell; artWidth: number }) {
  const has = frog.copies > 0 || frog.shinies > 0;
  const look = FROG_RARITY_LOOK[frog.rarity];
  return (
    <div
      style={{
        position: 'relative',
        boxSizing: 'border-box',
        height: '100%',
        borderRadius: u(24),
        border: `${u(5)} ${has ? 'solid' : 'dashed'} ${has ? INK : '#c9b291'}`,
        background: has ? look.disc : '#faf1df',
        display: 'flex',
        alignItems: 'flex-end',
        justifyContent: 'center',
        paddingBottom: u(8),
      }}
    >
      <div style={{ width: u(artWidth), marginLeft: u(10) }}>
        {has ? (
          <FrogArt id={frog.id} shiny={frog.shinies > 0} />
        ) : (
          <FrogSilhouette id={frog.id} colour="#dcc7a3" />
        )}
      </div>
      <span
        style={{
          position: 'absolute',
          left: u(12),
          top: u(6),
          fontSize: u(38),
          fontWeight: 700,
          lineHeight: 1.05,
          color: has ? INK : '#8a6f52',
        }}
      >
        {frog.id}
      </span>
      <span
        style={{ position: 'absolute', left: u(12), bottom: u(12), display: 'grid', gap: u(2) }}
      >
        {Array.from({ length: look.pips }, (_, i) => (
          <Pip key={i} size={24} fill={has ? look.main : '#efe0c4'} />
        ))}
      </span>
      {has && (
        <span
          style={{
            position: 'absolute',
            right: u(10),
            top: u(6),
            display: 'grid',
            justifyItems: 'end',
            fontSize: u(36),
            fontWeight: 700,
            lineHeight: 1.05,
          }}
        >
          {frog.copies > 0 && <span>×{frog.copies}</span>}
          {frog.shinies > 0 && <span style={{ color: '#a3620e' }}>★{frog.shinies}</span>}
        </span>
      )}
    </div>
  );
}
