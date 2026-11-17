import type { CSSProperties } from 'react';

/**
 * Hand-drawn style stickers for the frog-themed leaderboard, in the palette of
 * the thesleepyfroggo channel art: sage frogs with cream bellies and blush
 * cheeks, a thick cocoa outline, cream blossoms. Purely decorative: every
 * sticker is aria-hidden and never takes pointer events.
 */

const COCOA = '#4a2c24';
const SAGE = '#8dbb73';
const SAGE_DARK = '#6f9e5d';
const CREAM = '#f6ecd9';
const BLUSH = '#eab4a6';

interface StickerProps {
  className?: string;
  style?: CSSProperties;
}

/** A round little frog. `awake` swaps the sleepy closed eyes for open ones. */
export function Frog({ awake = false, className, style }: StickerProps & { awake?: boolean }) {
  return (
    <svg
      viewBox="0 0 120 106"
      aria-hidden
      focusable="false"
      className={className}
      style={style}
    >
      {/* Cocoa outline: the silhouette drawn fat underneath the fills. */}
      <g fill={COCOA} stroke={COCOA} strokeWidth="8" strokeLinejoin="round">
        <circle cx="38" cy="30" r="18" />
        <circle cx="82" cy="30" r="18" />
        <ellipse cx="60" cy="64" rx="50" ry="35" />
        <ellipse cx="30" cy="96" rx="14" ry="7" />
        <ellipse cx="90" cy="96" rx="14" ry="7" />
      </g>
      <g fill={SAGE_DARK}>
        <ellipse cx="30" cy="96" rx="14" ry="7" />
        <ellipse cx="90" cy="96" rx="14" ry="7" />
      </g>
      <g fill={SAGE}>
        <circle cx="38" cy="30" r="18" />
        <circle cx="82" cy="30" r="18" />
        <ellipse cx="60" cy="64" rx="50" ry="35" />
      </g>
      <ellipse cx="60" cy="76" rx="31" ry="20" fill={CREAM} />
      <g fill={CREAM} opacity="0.55">
        <ellipse cx="32" cy="22" rx="5" ry="3" />
        <ellipse cx="76" cy="22" rx="5" ry="3" />
      </g>
      {awake ? (
        <g>
          <circle cx="38" cy="32" r="6.5" fill={COCOA} />
          <circle cx="82" cy="32" r="6.5" fill={COCOA} />
          <circle cx="40.5" cy="29.5" r="2.2" fill={CREAM} />
          <circle cx="84.5" cy="29.5" r="2.2" fill={CREAM} />
        </g>
      ) : (
        <g fill="none" stroke={COCOA} strokeWidth="3.6" strokeLinecap="round">
          <path d="M28 31 q10 8 20 0" />
          <path d="M72 31 q10 8 20 0" />
        </g>
      )}
      <g fill={BLUSH} opacity="0.9">
        <ellipse cx="27" cy="56" rx="8" ry="5" />
        <ellipse cx="93" cy="56" rx="8" ry="5" />
      </g>
      <path
        d="M52 56 q8 6 16 0"
        fill="none"
        stroke={COCOA}
        strokeWidth="3.2"
        strokeLinecap="round"
      />
    </svg>
  );
}

/** A sage leaf with a cocoa outline and a cream vein. */
export function Leaf({ className, style }: StickerProps) {
  return (
    <svg viewBox="0 0 80 110" aria-hidden focusable="false" className={className} style={style}>
      <path
        d="M40 104 C8 82 4 40 40 6 C76 40 72 82 40 104 Z"
        fill={SAGE}
        stroke={COCOA}
        strokeWidth="7"
        strokeLinejoin="round"
      />
      <path
        d="M40 96 C38 70 39 44 40 18"
        fill="none"
        stroke={CREAM}
        strokeOpacity="0.7"
        strokeWidth="3"
        strokeLinecap="round"
      />
    </svg>
  );
}

/** A five-petal cream blossom with a blush heart. */
export function Blossom({ className, style }: StickerProps) {
  const petals = [0, 72, 144, 216, 288];
  return (
    <svg viewBox="0 0 100 100" aria-hidden focusable="false" className={className} style={style}>
      <g stroke={COCOA} strokeWidth="7" strokeLinejoin="round" fill={CREAM}>
        {petals.map((deg) => (
          <ellipse key={deg} cx="50" cy="27" rx="15" ry="19" transform={`rotate(${deg} 50 50)`} />
        ))}
      </g>
      <g fill={CREAM}>
        {petals.map((deg) => (
          <ellipse key={deg} cx="50" cy="27" rx="15" ry="19" transform={`rotate(${deg} 50 50)`} />
        ))}
      </g>
      <circle cx="50" cy="50" r="11" fill={BLUSH} stroke={COCOA} strokeWidth="4" />
    </svg>
  );
}
