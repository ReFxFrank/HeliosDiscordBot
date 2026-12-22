import type { Thing } from './items';

/**
 * What stands on the shop's shelves. A reward has no picture of its own on the
 * web, so the ones we know by name get a drawing, one with an uploaded alert
 * icon wears that on a card, and anything else is a parcel with its emoji on.
 */

/**
 * The drawings, once per page; <ThingArt> points at them. Some reach past their box, and a
 * stylesheet can't say so for a <symbol> that is used elsewhere: only its own style goes along.
 */
export function ThingDrawings() {
  return (
    <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden>
      <symbol id="thing-hydrate" viewBox="0 0 120 120" style={{ overflow: 'visible' }}>
        <g stroke="#4a2c24" strokeWidth="5" strokeLinejoin="round" strokeLinecap="round">
          <path d="M66 60 L82 3 L98 7" fill="none" strokeWidth="13" />
          <path d="M66 60 L82 3 L98 7" fill="none" stroke="#e9a595" strokeWidth="5" />
          <path d="M26 24 L35 110 Q36 116 42 116 H78 Q84 116 85 110 L94 24 Z" fill="#f3faf9" />
          <path
            d="M29.5 44 Q45 37 60 44 T90.5 44 L84 108 Q83 113 77 113 H43 Q37 113 36 108 Z"
            fill="#a9d3e0"
            stroke="none"
          />
          <path d="M29.5 44 Q45 37 60 44 T90.5 44" fill="none" stroke="#fffaf0" strokeWidth="4" />
          <path d="M26 24 L35 110 Q36 116 42 116 H78 Q84 116 85 110 L94 24 Z" fill="none" />
          <circle cx="31" cy="24" r="17" fill="#f3c969" />
          <g stroke="#fffaf0" strokeWidth="3">
            <path d="M31 13 V35 M20 24 H42 M23 16 L39 32 M39 16 L23 32" />
          </g>
          <path d="M39 56 L43 94" stroke="#fffaf0" strokeWidth="5" opacity=".8" />
        </g>
        <g fill="#4a2c24">
          <circle cx="50" cy="76" r="4.5" />
          <circle cx="72" cy="76" r="4.5" />
        </g>
        <path
          d="M56 83 q5 5 10 0"
          fill="none"
          stroke="#4a2c24"
          strokeWidth="4"
          strokeLinecap="round"
        />
        <g fill="#e9a595">
          <ellipse cx="43" cy="84" rx="5" ry="3.2" />
          <ellipse cx="79" cy="84" rx="5" ry="3.2" />
        </g>
      </symbol>
      <symbol id="thing-survivor" viewBox="0 0 120 120" style={{ overflow: 'visible' }}>
        <g stroke="#4a2c24" strokeWidth="5" strokeLinejoin="round" strokeLinecap="round">
          <rect
            x="40"
            y="16"
            width="64"
            height="92"
            rx="9"
            transform="rotate(11 72 62)"
            fill="#e9a595"
          />
          <g transform="rotate(-6 52 66)">
            <rect x="18" y="18" width="70" height="98" rx="10" fill="#fffaf0" />
            <rect x="26" y="26" width="54" height="66" rx="5" fill="#33413a" strokeWidth="4" />
            <path
              d="M31 90 C31 72 42 68 53 68 C64 68 75 72 75 90 Z"
              fill="#8dbb73"
              strokeWidth="4"
            />
            <circle cx="53" cy="52" r="15" fill="#f6ecd9" strokeWidth="4" />
            <path
              d="M37 50 C36 32 70 32 69 50 C62 44 48 42 37 50 Z"
              fill="#9b4a3c"
              strokeWidth="4"
            />
            <path d="M35 104 H71" strokeWidth="5" />
          </g>
          <g transform="rotate(38 88 92)">
            <rect x="80" y="86" width="17" height="30" rx="5" fill="#f3c969" />
            <path d="M75 72 H102 L97 87 H80 Z" fill="#9b4a3c" />
          </g>
        </g>
        <text
          x="51"
          y="59"
          fontFamily="Fredoka, sans-serif"
          fontWeight="700"
          fontSize="22"
          fill="#4a2c24"
          textAnchor="middle"
        >
          ?
        </text>
      </symbol>
      <symbol id="thing-hug" viewBox="0 0 120 120" style={{ overflow: 'visible' }}>
        <g stroke="#4a2c24" strokeWidth="5" strokeLinejoin="round" strokeLinecap="round">
          <path
            d="M60 112 C18 86 6 62 10 42 C14 20 44 14 60 38 C76 14 106 20 110 42 C114 62 102 86 60 112 Z"
            fill="#e8808a"
          />
        </g>
        <path
          d="M23 48 C23 38 30 33 37 34"
          fill="none"
          stroke="#fbd3d2"
          strokeWidth="6"
          strokeLinecap="round"
        />
        <g fill="#4a2c24">
          <circle cx="45" cy="56" r="4.8" />
          <circle cx="75" cy="56" r="4.8" />
        </g>
        <path
          d="M53 64 q7 6 14 0"
          fill="none"
          stroke="#4a2c24"
          strokeWidth="4"
          strokeLinecap="round"
        />
        <g fill="none" strokeLinecap="round">
          <path d="M8 70 C12 90 34 94 54 86" stroke="#4a2c24" strokeWidth="22" />
          <path d="M8 70 C12 90 34 94 54 86" stroke="#8dbb73" strokeWidth="12" />
          <path d="M112 70 C108 92 86 98 64 90" stroke="#4a2c24" strokeWidth="22" />
          <path d="M112 70 C108 92 86 98 64 90" stroke="#8dbb73" strokeWidth="12" />
          <path d="M66 86 l-5 -3 M65 91 h-6 M67 96 l-5 3" stroke="#4a2c24" strokeWidth="3.5" />
        </g>
      </symbol>
      <symbol id="thing-song" viewBox="0 0 120 120" style={{ overflow: 'visible' }}>
        <g stroke="#4a2c24" strokeWidth="5" strokeLinejoin="round" strokeLinecap="round">
          <circle cx="76" cy="66" r="41" fill="#3a2620" />
          <g fill="none" stroke="#6b5348" strokeWidth="2.5">
            <circle cx="76" cy="66" r="32" />
            <circle cx="76" cy="66" r="25" />
          </g>
          <path
            d="M101 45 A33 33 0 0 1 108 60"
            fill="none"
            stroke="#fffaf0"
            strokeWidth="4"
            opacity=".7"
          />
          <circle cx="76" cy="66" r="15" fill="#f3c969" strokeWidth="4" />
          <circle cx="76" cy="66" r="2.5" fill="#4a2c24" strokeWidth="2" />
          <rect x="6" y="24" width="76" height="90" rx="7" fill="#8dbb73" />
          <path d="M34 88 V56 L60 50 V80" fill="none" strokeWidth="7" />
          <ellipse cx="28" cy="89" rx="8.5" ry="7" fill="#4a2c24" strokeWidth="3" />
          <ellipse cx="54" cy="82" rx="8.5" ry="7" fill="#4a2c24" strokeWidth="3" />
          <path d="M15 36 H42" stroke="#cbe0b8" strokeWidth="4" />
        </g>
      </symbol>
    </svg>
  );
}

const LINE = {
  stroke: '#4a2c24',
  strokeWidth: 5,
  strokeLinejoin: 'round',
  strokeLinecap: 'round',
} as const;

function Insides({ thing }: { thing: Thing }) {
  if (thing.kind === 'icon') {
    return (
      <g transform="rotate(-4 60 66)">
        <rect x="14" y="16" width="92" height="98" rx="12" fill="#fffaf0" {...LINE} />
        <rect x="23" y="25" width="74" height="74" rx="8" fill="#e4efd6" />
        <image href={thing.src} x="25" y="27" width="70" height="70" />
      </g>
    );
  }
  if (thing.kind !== 'parcel') return <use href={`#thing-${thing.kind}`} />;
  return (
    <>
      <g {...LINE}>
        <path d="M14 46 H106 V106 Q106 114 98 114 H22 Q14 114 14 106 Z" fill="#e9a595" />
        <path d="M52 46 H68 V114 H52 Z" fill="#fffaf0" />
        <rect x="7" y="30" width="106" height="22" rx="7" fill="#eab4a6" />
        <path d="M52 30 H68 V52 H52 Z" fill="#fffaf0" />
        <path d="M60 30 C44 4 22 8 28 22 C32 30 48 30 60 30 Z" fill="#8dbb73" />
        <path d="M60 30 C76 4 98 8 92 22 C88 30 72 30 60 30 Z" fill="#8dbb73" />
        <circle cx="60" cy="82" r="22" fill="#fffaf0" />
      </g>
      {thing.emoji ? (
        <text x="60" y="83" fontSize="25" textAnchor="middle" dominantBaseline="central">
          {thing.emoji}
        </text>
      ) : (
        <g>
          <circle cx="52" cy="79" r="4" fill="#4a2c24" />
          <circle cx="68" cy="79" r="4" fill="#4a2c24" />
          <path d="M53 88 q7 6 14 0" fill="none" {...LINE} strokeWidth={4} />
        </g>
      )}
    </>
  );
}

export function ThingArt({ thing, className }: { thing: Thing; className?: string }) {
  return (
    <svg className={className} viewBox="0 0 120 120" aria-hidden focusable="false">
      <Insides thing={thing} />
    </svg>
  );
}
