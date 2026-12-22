import type { CSSProperties } from 'react';
import { Art } from '../art';
import { BLOCKS, HULLS, HULL_SHORT, HULL_TALL, KINDS } from './island-data';

const INK = '#4a2c24';
const COUNT = BLOCKS.length / 3;

/** When a block drops into place: the island builds itself from the bottom up. */
const after = (part: number) => ({ '--d': `${(0.1 + part).toFixed(2)}s` }) as CSSProperties;

function hulls(spots: number[], d: string) {
  return Array.from({ length: spots.length / 2 }, (_, i) => (
    <g key={i} transform={`translate(${spots[i * 2]} ${spots[i * 2 + 1]})`}>
      <path className="hu" style={after((i * 2) / spots.length)} d={d} />
    </g>
  ));
}

/** The island in the sky, drawn once on the server, with the frog who lives on it. */
export function Island() {
  return (
    <div className="mc-isle" data-float="9" data-sway="0.3">
      <svg className="mc-blocks" viewBox="-226 -271 452 515" aria-hidden="true" focusable="false">
        <defs>
          {KINDS.map((faces, k) => (
            <g key={k} id={`mc-block-${k}`}>
              {faces.map(([fill, d, detail], i) => (
                <path key={i} d={d} fill={fill} stroke={detail ? 'none' : undefined} />
              ))}
            </g>
          ))}
        </defs>
        <g fill={INK} stroke={INK} strokeWidth="10" strokeLinejoin="round">
          {hulls(HULLS.tall, HULL_TALL)}
          {hulls(HULLS.short, HULL_SHORT)}
        </g>
        <g stroke={INK} strokeWidth="1.6" strokeLinejoin="round">
          {Array.from({ length: COUNT }, (_, i) => (
            <g key={i} transform={`translate(${BLOCKS[i * 3]} ${BLOCKS[i * 3 + 1]})`}>
              <g className="cu" style={after(i / COUNT)}>
                <use href={`#mc-block-${BLOCKS[i * 3 + 2]}`} />
              </g>
            </g>
          ))}
        </g>
        {/* Two lily pads on the pond, and the water going over the edge. */}
        <g fill="#6f9e5d" stroke={INK} strokeWidth="3" strokeLinejoin="round">
          <path transform="translate(4 67)" d="M0 0L17 -5A20 10 0 1 1 8 -9Z" />
          <path transform="translate(-54 67)" d="M0 0L11.9 -3.5A14 7 0 1 1 5.6 -6.3Z" />
        </g>
        <g className="mc-fall" transform="translate(90 82)">
          <clipPath id="mc-fall-clip">
            <path d="M2 14L28 1V150L21 162L16 152L14 170L8 158L2 166Z" />
          </clipPath>
          <path
            d="M2 14L28 1V150L21 162L16 152L14 170L8 158L2 166Z"
            fill="#a9dad5"
            stroke={INK}
            strokeWidth="4"
            strokeLinejoin="round"
          />
          <g clipPath="url(#mc-fall-clip)">
            <g className="mc-flow" stroke="#eaf7f1" strokeWidth="4" strokeLinecap="round">
              <path d="M10 -42V150" strokeDasharray="12 20" />
              <path d="M20 -48V146" strokeDasharray="12 20" />
            </g>
          </g>
        </g>
      </svg>
      <span className="mc-isle-frog">
        <Art n="frog" className="isle-frog" />
      </span>
    </div>
  );
}
