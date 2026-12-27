'use client';

import { useId, type CSSProperties } from 'react';
import { FROG_DRAWINGS, FROG_VIEW, INK } from './drawings';
import { MovePart, type Move } from './motion';

export const FROG_RATIO = FROG_VIEW.w / FROG_VIEW.h;
const VIEW_BOX = `${FROG_VIEW.x} ${FROG_VIEW.y} ${FROG_VIEW.w} ${FROG_VIEW.h}`;
const SIZE: CSSProperties = {
  display: 'block',
  width: '100%',
  height: 'auto',
  overflow: 'visible',
};

/** A plain frog shape for an id this page has no drawing for (an overlay left open across an update). */
const STAND_IN = [
  'M20 206C20 146 82 112 160 112C238 112 300 146 300 206C300 262 246 296 160 296C74 296 20 262 20 206Z',
  'M58 104a42 42 0 1 0 84 0a42 42 0 1 0 -84 0Z',
  'M178 104a42 42 0 1 0 84 0a42 42 0 1 0 -84 0Z',
];

/** Where a Shiny twinkles: x, y, size, and when. */
const TWINKLES = [
  [22, 66, 40, 0],
  [304, 44, 32, 500],
  [322, 250, 38, 1_050],
  [-2, 254, 28, 1_500],
] as const;
const twinkle = (x: number, y: number, s: number) =>
  `M${x} ${y - s / 2}C${x + s * 0.06} ${y - s * 0.12} ${x + s * 0.12} ${y - s * 0.06} ${x + s / 2} ${y}C${x + s * 0.12} ${y + s * 0.06} ${x + s * 0.06} ${y + s * 0.12} ${x} ${y + s / 2}C${x - s * 0.06} ${y + s * 0.12} ${x - s * 0.12} ${y + s * 0.06} ${x - s / 2} ${y}C${x - s * 0.12} ${y - s * 0.06} ${x - s * 0.06} ${y - s * 0.12} ${x} ${y - s / 2}Z`;

const GLEAM: Move = { name: 'fb-gleam', ms: 3_200, at: 400, ease: 'ease-in-out', times: Infinity };

/** One frog, as wide as its box. Shiny works on every drawing: other colours, a gleam, sparkles. */
export function FrogArt({ id, shiny = false }: { id: number; shiny?: boolean }) {
  const clip = useId();
  const drawing = FROG_DRAWINGS[id];
  if (!drawing) return <FrogSilhouette id={id} colour="#8dbb73" outline={INK} />;
  return (
    <svg viewBox={VIEW_BOX} aria-hidden focusable="false" style={SIZE}>
      {drawing.draw(shiny ? drawing.shiny : drawing.colours)}
      {shiny && (
        <>
          <clipPath id={clip}>
            {drawing.shape.map((d) => (
              <path key={d} d={d} />
            ))}
          </clipPath>
          <g clipPath={`url(#${clip})`}>
            <MovePart moves={GLEAM}>
              <path d="M96 -20H150L90 340H36Z" fill="#fff" opacity=".5" />
              <path d="M172 -20H190L130 340H112Z" fill="#fff" opacity=".5" />
            </MovePart>
          </g>
          {TWINKLES.map(([x, y, s, at]) => (
            <MovePart
              key={at}
              moves={{ name: 'fb-twinkle', ms: 2_100, at, ease: 'ease-in-out', times: Infinity }}
            >
              <path
                d={twinkle(x, y, s)}
                fill="#fff3bf"
                stroke={INK}
                strokeWidth="4"
                strokeLinejoin="round"
              />
            </MovePart>
          ))}
        </>
      )}
    </svg>
  );
}

/** A frog not found yet: just its outline, filled in. */
export function FrogSilhouette({
  id,
  colour,
  outline,
}: {
  id: number;
  colour: string;
  outline?: string;
}) {
  const shape = FROG_DRAWINGS[id]?.shape ?? STAND_IN;
  return (
    <svg viewBox={VIEW_BOX} aria-hidden focusable="false" style={SIZE}>
      {outline && (
        <g fill={outline} stroke={outline} strokeWidth="13" strokeLinejoin="round">
          {shape.map((d) => (
            <path key={d} d={d} />
          ))}
        </g>
      )}
      <g fill={colour}>
        {shape.map((d) => (
          <path key={d} d={d} />
        ))}
      </g>
    </svg>
  );
}
