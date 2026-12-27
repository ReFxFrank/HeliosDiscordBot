'use client';

import { useId, type CSSProperties, type ReactNode } from 'react';
import { INK } from './drawings';

/**
 * The mystery box: a round picnic hatbox in the pond's pink gingham, with a
 * lily pad for a lid and a blossom to lift it by. In three layers on one
 * canvas (BOX_RATIO), so something can look out from between them.
 */

const VIEW = '0 0 360 340';
export const BOX_RATIO = 360 / 340;

const CREAM = '#fffaf0';
const PINK = '#e9a595';
const SAGE = '#8dbb73';
const SAGE_DARK = '#6f9e5d';

const LAYER: CSSProperties = {
  position: 'absolute',
  inset: 0,
  display: 'block',
  width: '100%',
  height: '100%',
  overflow: 'visible',
};

function Layer({ children }: { children: ReactNode }) {
  return (
    <svg viewBox={VIEW} aria-hidden focusable="false" style={LAYER}>
      {children}
    </svg>
  );
}

/** The inside of the box, behind whoever looks out. */
export function BoxBack() {
  return (
    <Layer>
      <ellipse cx="180" cy="142" rx="122" ry="32" fill="#3a211b" stroke={INK} strokeWidth="12" />
    </Layer>
  );
}

/** Two eyes in the dark under the lid. */
export function BoxEyes() {
  return (
    <Layer>
      {[148, 212].map((x) => (
        <g key={x}>
          <circle cx={x} cy="126" r="19" fill={CREAM} stroke={INK} strokeWidth="6" />
          <circle cx={x + 3} cy="128" r="9.5" fill={INK} />
          <circle cx={x + 7} cy="123" r="3.4" fill={CREAM} />
        </g>
      ))}
    </Layer>
  );
}

const WALL =
  'M58 142C58 160 112 174 180 174C248 174 302 160 302 142V282C302 304 248 318 180 318C112 318 58 304 58 282Z';

export function BoxFront() {
  const clip = useId();
  return (
    <Layer>
      <path d={WALL} fill={INK} stroke={INK} strokeWidth="13" strokeLinejoin="round" />
      <clipPath id={clip}>
        <path d={WALL} />
      </clipPath>
      <g clipPath={`url(#${clip})`}>
        <path d={WALL} fill={CREAM} />
        <g fill={PINK} opacity=".55">
          {[70, 118, 166, 214, 262].map((x) => (
            <rect key={x} x={x} y="130" width="24" height="200" />
          ))}
          {[186, 234, 282].map((y) => (
            <path
              key={y}
              d={`M50 ${y - 20}C70 ${y} 130 ${y + 6} 180 ${y + 6}C230 ${y + 6} 290 ${y} 310 ${y - 20}V${y + 2}C290 ${y + 22} 230 ${y + 28} 180 ${y + 28}C130 ${y + 28} 70 ${y + 22} 50 ${y + 2}Z`}
            />
          ))}
        </g>
        <path d="M262 130H310V330H252C262 270 264 200 262 130Z" fill={INK} opacity=".1" />
      </g>
      {/* The tag. */}
      <circle cx="180" cy="246" r="45" fill={SAGE} stroke={INK} strokeWidth="9" />
      <circle
        cx="180"
        cy="246"
        r="35"
        fill="none"
        stroke={CREAM}
        strokeWidth="3"
        strokeDasharray="5 7"
      />
      <g transform="translate(180 246) scale(.88) translate(-181 -247)">
        <path
          d="M165 235C165 215 197 215 197 234C197 247 181 246 181 259"
          fill="none"
          stroke={CREAM}
          strokeWidth="10"
          strokeLinecap="round"
        />
        <circle cx="181" cy="274" r="6.5" fill={CREAM} />
      </g>
    </Layer>
  );
}

const PETALS = [0, 72, 144, 216, 288];

export function BoxLid() {
  return (
    <Layer>
      <path
        d="M38 116V136C38 158 102 174 180 174C258 174 322 158 322 136V116Z"
        fill={SAGE_DARK}
        stroke={INK}
        strokeWidth="11"
        strokeLinejoin="round"
      />
      {/* The pad on top, with its notch. */}
      <path
        d="M180 112L262 78C299 86 322 100 322 116C322 138 258 154 180 154C102 154 38 138 38 116C38 94 102 78 180 78C191 78 202 78.2 212 79Z"
        fill={SAGE}
        stroke={INK}
        strokeWidth="11"
        strokeLinejoin="round"
      />
      <g fill="none" stroke={SAGE_DARK} strokeWidth="5" strokeLinecap="round">
        <path d="M164 116L76 106" />
        <path d="M166 124L96 138" />
        <path d="M184 128L186 144" />
        <path d="M200 122L268 136" />
        <path d="M204 116L292 114" />
      </g>
      <path
        d="M62 104C82 94 112 89 140 87"
        fill="none"
        stroke={CREAM}
        strokeWidth="6"
        strokeLinecap="round"
        opacity=".55"
      />
      <g transform="translate(180 76)" strokeLinejoin="round">
        {[INK, null].map((ink) => (
          <g key={String(ink)} fill="#f4b9c4" stroke={ink ?? 'none'} strokeWidth="13">
            {PETALS.map((turn) => (
              <ellipse key={turn} cx="0" cy="-26" rx="16" ry="21" transform={`rotate(${turn})`} />
            ))}
          </g>
        ))}
        <circle r="13" fill="#f3c969" stroke={INK} strokeWidth="6" />
      </g>
    </Layer>
  );
}
