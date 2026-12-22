import type { CSSProperties, ReactNode, Ref } from 'react';
import { Art } from '../art';

/** What the big frog around the mods' deck shows on its face. */
export type FrogFace = 'cry' | 'love' | 'angry' | null;

/** Where leaves sit and flowers open along the two stems, in percent of the frog: x, y, turn. */
const LEAVES: [number, number, number][] = [
  [-2.6, 84, 60],
  [1.6, 70, -70],
  [-2.8, 55, 70],
  [1.4, 41, -60],
  [-2, 20, 60],
  [101.4, 86, -60],
  [98, 67, 60],
  [102.4, 52, -70],
  [98.2, 36, 60],
  [101.4, 18, -50],
];
const BLOOMS: [number, number][] = [
  [0.8, 77],
  [99, 60],
  [0.2, 31],
  [101, 28],
  [-1, 63],
  [101.8, 78],
  [6, 5],
  [94, 5.4],
  [0.2, 48],
  [99.6, 44],
];
const STEMS = [
  'M10 610 C-18 520 30 470 6 390 C-14 320 28 270 8 190 C-6 120 18 40 74 26',
  'M690 612 C722 540 672 470 694 380 C716 310 676 250 692 160 C700 110 690 60 640 30',
];

function Eye({ side }: { side: 'l' | 'r' }) {
  return (
    <span className={`eye eye-${side}`} aria-hidden>
      <span className="pupil" />
      <svg className="hrt" viewBox="0 0 100 92">
        <path
          d="M50 88 C18 64 4 46 4 28 C4 12 16 3 28 3 C38 3 46 9 50 18 C54 9 62 3 72 3 C84 3 96 12 96 28 C96 46 82 64 50 88 Z"
          fill="#e2576c"
          stroke="#4a2c24"
          strokeWidth="6"
          strokeLinejoin="round"
        />
        <path
          d="M20 30 C20 22 25 18 31 18"
          fill="none"
          stroke="#f9c4cd"
          strokeWidth="7"
          strokeLinecap="round"
        />
      </svg>
      <span className="lid" />
    </span>
  );
}

const Tear = ({ side }: { side: 'l' | 'r' }) => (
  <svg className={`drip drip-${side}`} viewBox="0 0 40 56" aria-hidden>
    <path
      d="M20 3 C29 18 37 28 37 38 C37 48 29 53 20 53 C11 53 3 48 3 38 C3 28 11 18 20 3 Z"
      fill="#8fc7de"
      stroke="#4a2c24"
      strokeWidth="5"
      strokeLinejoin="round"
    />
    <path d="M12 37 c0 5 3 7 6 8" fill="none" stroke="#fff" strokeWidth="4" strokeLinecap="round" />
  </svg>
);

const Foot = ({ style }: { style: CSSProperties }) => (
  <svg className="foot" style={style} viewBox="0 0 116 46" aria-hidden>
    <path
      d="M8 40 C4 26 16 18 28 22 C34 6 52 4 58 18 C66 4 84 6 88 22 C100 18 112 26 108 40 Z"
      fill="#8dbb73"
      stroke="#4a2c24"
      strokeWidth="5"
      strokeLinejoin="round"
    />
  </svg>
);

const Lip = ({ name, d }: { name: string; d: string }) => (
  <g className={name}>
    <path d={d} fill="none" stroke="#4a2c24" strokeWidth="7" strokeLinecap="round" />
  </g>
);

/**
 * The big frog that holds the mods' deck in its mouth: overgrown with vines,
 * on a lily pad. `children` go in the cream panel. Its face, open mouth and
 * flowers are only decoration; everything it "says" is text in the panel.
 */
export function FrogBody({
  face = null,
  asleep = false,
  talking = false,
  blooms = 2,
  ref,
  children,
}: {
  face?: FrogFace;
  asleep?: boolean;
  /** Its mouth is open. */
  talking?: boolean;
  blooms?: number;
  ref?: Ref<HTMLDivElement>;
  children: ReactNode;
}) {
  return (
    <div
      ref={ref}
      className="frog"
      data-face={face ?? undefined}
      data-sleep={asleep && !face ? 'true' : undefined}
      data-talk={talking ? 'true' : undefined}
    >
      <span className="frog-pad" aria-hidden />
      <span className="shape line s-l" aria-hidden />
      <span className="shape line s-r" aria-hidden />
      <span className="shape line s-body" aria-hidden />
      <span className="shape s-l" aria-hidden />
      <span className="shape s-r" aria-hidden />
      <span className="shape s-body" aria-hidden />
      <span className="shine" aria-hidden />
      <Eye side="l" />
      <Eye side="r" />
      <Tear side="l" />
      <Tear side="r" />
      <svg className="stems" viewBox="0 0 700 600" preserveAspectRatio="none" aria-hidden>
        {STEMS.flatMap((d) =>
          [
            { stroke: '#4a2c24', width: 11 },
            { stroke: '#5a8a4b', width: 5 },
          ].map(({ stroke, width }) => (
            <path
              key={d + stroke}
              d={d}
              fill="none"
              stroke={stroke}
              strokeWidth={width}
              strokeLinecap="round"
              vectorEffect="non-scaling-stroke"
            />
          )),
        )}
      </svg>
      {LEAVES.map(([x, y, turn], i) => (
        <span key={`${x} ${y}`} className="bud" style={{ left: `${x}%`, top: `${y}%` }} aria-hidden>
          <span data-in="pop" style={{ '--d': `${0.5 + i * 0.09}s` } as CSSProperties}>
            <Art n="leaf" style={{ rotate: `${turn}deg` }} />
          </span>
        </span>
      ))}
      {BLOOMS.slice(0, blooms).map(([x, y], i) => (
        <span key={`${x} ${y}`} className="bud" style={{ left: `${x}%`, top: `${y}%` }} aria-hidden>
          <span data-in="pop" style={{ '--d': i < 2 ? '1.2s' : '0s' } as CSSProperties}>
            <Art n="blossom" tone={i % 2 ? 'pink' : 'cream'} />
          </span>
        </span>
      ))}
      <div className="plate">
        <div className="panel on-paper">{children}</div>
      </div>
      <span className="cheek cheek-l" aria-hidden />
      <span className="cheek cheek-r" aria-hidden />
      <svg className="smile" viewBox="0 0 92 44" aria-hidden>
        <Lip name="m-smile" d="M8 11 C26 35 66 35 84 11" />
        <Lip name="m-sad" d="M12 34 C30 12 62 12 80 34" />
        <Lip name="m-cross" d="M16 28 C32 18 60 18 76 28" />
        <g className="m-open">
          <path
            d="M18 9 C34 5 58 5 74 9 C78 30 64 40 46 40 C28 40 14 30 18 9 Z"
            fill="#7a3b38"
            stroke="#4a2c24"
            strokeWidth="6"
            strokeLinejoin="round"
          />
          <path
            d="M31 33 C37 25 55 25 61 33 C57 36 52 37 46 37 C40 37 35 36 31 33 Z"
            fill="#e9a595"
          />
        </g>
      </svg>
      <Foot style={{ left: '22%' }} />
      <Foot style={{ right: '22%' }} />
    </div>
  );
}
