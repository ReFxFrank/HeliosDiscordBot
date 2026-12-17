import type { CSSProperties, ReactNode } from 'react';
import { Frog } from '../twitch/leaderboard/art';

/**
 * Original stickers and marks for the homepage, drawn to echo the channel's
 * look (salmon ribbons, cream stars, sage leaves, thick cocoa outlines)
 * without copying any of its panel art. Everything decorative is aria-hidden.
 */

const COCOA = '#4a2c24';
const CREAM = '#f6ecd9';

interface ArtProps {
  className?: string;
  style?: CSSProperties;
}

const STAR =
  'M12 2.1 L14.94 8.55 L21.99 9.36 L16.76 14.15 L18.17 21.09 L12 17.6 L5.83 21.09 L7.24 14.15 L2.01 9.36 L9.06 8.55 Z';

/** A soft five-point cream star with a cocoa outline. */
export function StarSticker({ className, style }: ArtProps) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden focusable="false" className={className} style={style}>
      <path d={STAR} fill={CREAM} stroke={COCOA} strokeWidth="2.2" strokeLinejoin="round" />
    </svg>
  );
}

/** One swallow-tail end of a ribbon, tucked behind the ribbon's face. */
function RibbonTail({ side }: { side: 'left' | 'right' }) {
  return (
    <svg
      viewBox="0 0 44 48"
      aria-hidden
      focusable="false"
      className={`hp-ribbon-tail hp-ribbon-tail-${side}`}
      preserveAspectRatio="none"
    >
      <path
        d="M42 3 H3 L15 24 L3 45 H42 Z"
        fill="var(--hp-rib)"
        stroke={COCOA}
        strokeWidth="3"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
      {/* The fold where the tail tucks under the face. */}
      <path d="M42 3 L30 3 L42 12 Z" fill={COCOA} opacity="0.35" />
    </svg>
  );
}

export type RibbonTone = 'salmon' | 'blush' | 'sage';

/**
 * A section heading on a ribbon banner, like the panel headers on the
 * channel: a real <h2> on the ribbon's face, stars at two corners and, for a
 * couple of sections, a little frog sitting on top.
 */
export function RibbonHeading({
  id,
  tone = 'salmon',
  frog = false,
  children,
}: {
  id: string;
  tone?: RibbonTone;
  frog?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={`hp-ribbon hp-tone-${tone}`}>
      <RibbonTail side="left" />
      <RibbonTail side="right" />
      <div className="hp-ribbon-face">
        <h2 id={id} className="hp-ribbon-label">
          {children}
        </h2>
      </div>
      <StarSticker className="hp-ribbon-star hp-ribbon-star-a" />
      <StarSticker className="hp-ribbon-star hp-ribbon-star-b" />
      {frog && <Frog className="hp-ribbon-frog" />}
    </div>
  );
}

// ── Platform glyphs ─────────────────────────────────────────────────────────
// Simple single-colour marks (currentColor), always shown next to a text
// label, so they only need to be recognisable at 20px.

export type GlyphName =
  | 'twitch'
  | 'discord'
  | 'youtube'
  | 'tiktok'
  | 'twitter'
  | 'instagram'
  | 'bluesky'
  | 'kofi'
  | 'shield';

function glyphBody(name: GlyphName): ReactNode {
  switch (name) {
    case 'twitch':
      return (
        <>
          <path
            fillRule="evenodd"
            d="M5 2 L3 6 V20 H7.5 V22.5 H10 L12.5 20 H16 L21 15 V2 Z M6.6 3.8 H19.2 V14.2 L16.1 17.3 H12 L9.5 19.8 V17.3 H6.6 Z"
          />
          <path d="M11 7 H13 V12 H11 Z M15.4 7 H17.4 V12 H15.4 Z" />
        </>
      );
    case 'discord':
      return (
        <path
          fillRule="evenodd"
          d="M7.4 5.4 C8.9 4.8 10.4 4.5 12 4.5 C13.6 4.5 15.1 4.8 16.6 5.4 C18.8 8.5 19.7 11.7 19.4 15.3 C18 16.4 16.5 17.1 15 17.5 L14.1 16 C14.9 15.7 15.6 15.3 16.3 14.8 C13.4 16.1 10.6 16.1 7.7 14.8 C8.4 15.3 9.1 15.7 9.9 16 L9 17.5 C7.5 17.1 6 16.4 4.6 15.3 C4.3 11.7 5.2 8.5 7.4 5.4 Z M8.2 11.7 a1.45 1.6 0 1 0 2.9 0 a1.45 1.6 0 1 0 -2.9 0 Z M12.9 11.7 a1.45 1.6 0 1 0 2.9 0 a1.45 1.6 0 1 0 -2.9 0 Z"
        />
      );
    case 'youtube':
      return (
        <path
          fillRule="evenodd"
          d="M3 7.6 C3 5.9 4.3 4.9 6 4.8 C10 4.5 14 4.5 18 4.8 C19.7 4.9 21 5.9 21 7.6 V16.4 C21 18.1 19.7 19.1 18 19.2 C14 19.5 10 19.5 6 19.2 C4.3 19.1 3 18.1 3 16.4 Z M10 8.8 V15.2 L15.5 12 Z"
        />
      );
    case 'tiktok':
      return (
        <path d="M14 3 H17 C17.3 5.2 18.7 6.6 21 6.9 V10 C19.4 10 18 9.5 17 8.7 V15 C17 18.3 14.5 21 11.2 21 C8 21 5.5 18.6 5.5 15.5 C5.5 12.3 8.2 9.8 11.5 10.1 V13.3 C9.9 13 8.6 14.1 8.6 15.5 C8.6 16.9 9.8 17.9 11.2 17.9 C12.8 17.9 14 16.7 14 15 Z" />
      );
    case 'twitter':
      return (
        <path
          d="M4.5 4 L19.5 20 M19.5 4 L4.5 20"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.4"
          strokeLinecap="round"
        />
      );
    case 'instagram':
      return (
        <g fill="none" stroke="currentColor" strokeWidth="2">
          <rect x="3.5" y="3.5" width="17" height="17" rx="5" />
          <circle cx="12" cy="12" r="4" />
          <circle cx="17.2" cy="6.8" r="0.6" fill="currentColor" />
        </g>
      );
    case 'bluesky':
      return (
        <path d="M12 11 C10.5 8 7 4.5 4.5 4.5 C3 4.5 3 6 3.2 7.5 C3.5 10 4.5 12 7.5 12.3 C5 12.8 4 14.5 5.5 16.5 C7.5 19 10 17.5 12 13.5 C14 17.5 16.5 19 18.5 16.5 C20 14.5 19 12.8 16.5 12.3 C19.5 12 20.5 10 20.8 7.5 C21 6 21 4.5 19.5 4.5 C17 4.5 13.5 8 12 11 Z" />
      );
    case 'kofi':
      return (
        <>
          <path
            d="M4 7 H17 V13 C17 16 14.8 18.5 12 18.5 H9 C6.2 18.5 4 16 4 13 Z M17 8.6 H18.4 C19.9 8.6 21 9.7 21 11.1 C21 12.5 19.9 13.6 18.4 13.6 H17"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinejoin="round"
          />
          <path d="M10.5 15 C8.3 13.5 7.4 12.5 7.4 11.3 C7.4 10.3 8.1 9.7 8.9 9.7 C9.6 9.7 10.1 10.1 10.5 10.7 C10.9 10.1 11.4 9.7 12.1 9.7 C12.9 9.7 13.6 10.3 13.6 11.3 C13.6 12.5 12.7 13.5 10.5 15 Z" />
        </>
      );
    // The top bar's Mods button (mods and the streamer sign in there).
    case 'shield':
      return (
        <g fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinejoin="round" strokeLinecap="round">
          <path d="M12 3 L5 5.8 V11.2 C5 15.6 7.9 19 12 20.8 C16.1 19 19 15.6 19 11.2 V5.8 Z" />
          <path d="M8.9 12.1 L11.1 14.3 L15.2 9.9" />
        </g>
      );
  }
}

/** A platform mark sized by CSS (1.25em by default). */
export function Glyph({ name, className }: { name: GlyphName; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden
      focusable="false"
      fill="currentColor"
      className={className ?? 'hp-glyph'}
    >
      {glyphBody(name)}
    </svg>
  );
}
