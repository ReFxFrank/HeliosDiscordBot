import type { CSSProperties } from 'react';
import { Blossom, Frog, Leaf } from './art';

/**
 * The floating sticker layer behind the frog-themed leaderboard. Stickers sit
 * in the side gutters only (hidden when the window is too narrow to have
 * gutters), drift and bob on staggered loops, and stand still for visitors
 * who ask for reduced motion. Positions are measured from the content column
 * edge (`gx`) so they never cover the board.
 */

type Kind = 'frog' | 'frog-awake' | 'leaf' | 'blossom';
type Motion = 'bob' | 'hop' | 'sway' | 'spin';

interface Sticker {
  kind: Kind;
  side: 'left' | 'right';
  /** Gap from the content column, px. */
  gx: number;
  /** Distance from the top of the window, vh. */
  top: number;
  size: number;
  motion: Motion;
  /** Loop length and phase, seconds. */
  dur: number;
  delay: number;
  /** Resting tilt, degrees. */
  tilt: number;
  /** A sleepy frog that puffs little z's. */
  snore?: boolean;
}

const STICKERS: Sticker[] = [
  { kind: 'frog', side: 'left', gx: 150, top: 8, size: 76, motion: 'bob', dur: 6.5, delay: 0, tilt: -8, snore: true },
  { kind: 'leaf', side: 'left', gx: 48, top: 26, size: 42, motion: 'sway', dur: 7, delay: 1.2, tilt: -24 },
  { kind: 'frog-awake', side: 'left', gx: 70, top: 44, size: 64, motion: 'hop', dur: 5.5, delay: 2.1, tilt: 6 },
  { kind: 'blossom', side: 'left', gx: 190, top: 62, size: 38, motion: 'spin', dur: 16, delay: 0, tilt: 0 },
  { kind: 'frog', side: 'left', gx: 120, top: 80, size: 70, motion: 'bob', dur: 7.2, delay: 3.4, tilt: 10 },
  { kind: 'blossom', side: 'right', gx: 64, top: 6, size: 34, motion: 'spin', dur: 18, delay: 2, tilt: 0 },
  { kind: 'frog-awake', side: 'right', gx: 130, top: 18, size: 66, motion: 'bob', dur: 6, delay: 1.5, tilt: 8 },
  { kind: 'leaf', side: 'right', gx: 200, top: 40, size: 46, motion: 'sway', dur: 8, delay: 0.4, tilt: 28 },
  { kind: 'frog', side: 'right', gx: 56, top: 56, size: 72, motion: 'hop', dur: 6.8, delay: 4.2, tilt: -6, snore: true },
  { kind: 'frog', side: 'right', gx: 170, top: 78, size: 62, motion: 'bob', dur: 7.6, delay: 2.6, tilt: -10 },
];

function stickerStyle(s: Sticker): CSSProperties {
  const edge = `calc(50% + var(--tlb-column) / 2 + ${s.gx}px)`;
  return {
    top: `${s.top}vh`,
    width: s.size,
    height: s.size,
    ...(s.side === 'left' ? { right: edge } : { left: edge }),
    ['--tilt' as string]: `${s.tilt}deg`,
    ['--dur' as string]: `${s.dur}s`,
    ['--delay' as string]: `-${s.delay}s`,
  };
}

function Art({ kind }: { kind: Kind }) {
  if (kind === 'leaf') return <Leaf className="tlb-art" />;
  if (kind === 'blossom') return <Blossom className="tlb-art" />;
  return <Frog awake={kind === 'frog-awake'} className="tlb-art" />;
}

export function FrogField() {
  return (
    <div className="tlb-field" aria-hidden>
      {STICKERS.map((s, i) => (
        <div key={i} className={`tlb-sticker tlb-motion-${s.motion}`} style={stickerStyle(s)}>
          <Art kind={s.kind} />
          {s.snore && (
            <span className="tlb-snore">
              <span>z</span>
              <span>z</span>
              <span>z</span>
            </span>
          )}
        </div>
      ))}
    </div>
  );
}

/** The sleepy frog perched on the top edge of the header card. */
export function PerchedFrog() {
  return (
    <div className="tlb-perch" aria-hidden>
      <Frog className="tlb-art" />
      <span className="tlb-snore">
        <span>z</span>
        <span>z</span>
        <span>z</span>
      </span>
    </div>
  );
}
