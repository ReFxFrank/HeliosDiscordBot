import { Art } from '../art';

/** The Minecraft page's own drawings. All decoration: the words beside them say it. */

const INK = '#4a2c24';
const DARK = '#2b1a15';

/** The four little pictures on the facts board. */
export function FactIcon({ n }: { n: 'pack' | 'version' | 'players' | 'day' }) {
  return (
    <svg viewBox="0 0 40 40" aria-hidden="true">
      <g stroke={INK} strokeWidth="3" strokeLinejoin="round" strokeLinecap="round">
        {(n === 'pack' || n === 'version') && (
          <>
            <path d="M20 4 L35 11 L20 18 L5 11 Z" fill={n === 'pack' ? '#e0b487' : '#a9d28f'} />
            <path d="M5 11 V28 L20 36 V18 Z" fill={n === 'pack' ? '#c98f63' : '#a9714b'} />
            <path d="M35 11 V28 L20 36 V18 Z" fill={n === 'pack' ? '#a87048' : '#8f5b3b'} />
          </>
        )}
        {n === 'players' && (
          <>
            <rect x="6" y="6" width="28" height="28" rx="3" fill="#8dbb73" />
            <path d="M12 14 h6 v7 h-6 z M22 14 h6 v7 h-6 z" fill={INK} stroke="none" />
            <path d="M13 28 h14" />
          </>
        )}
        {n === 'day' && (
          <>
            <rect x="10" y="10" width="20" height="20" fill="#f3c969" />
            <path d="M20 2 v3 M20 35 v3 M2 20 h3 M35 20 h3" fill="none" />
          </>
        )}
      </g>
    </svg>
  );
}

/** A parcel, a heart in a speech bubble and a server in a list: the three steps to join. */
export function StepArt({ n }: { n: 'modpack' | 'discord' | 'server' }) {
  if (n === 'modpack') {
    return (
      <svg viewBox="0 0 140 120" aria-hidden="true">
        <g stroke={INK} strokeWidth="5" strokeLinejoin="round">
          <path d="M70 8 L126 34 L70 60 L14 34 Z" fill="#efd3a4" />
          <path d="M14 34 V86 L70 114 V60 Z" fill="#dfb884" />
          <path d="M126 34 V86 L70 114 V60 Z" fill="#c4965f" />
          <path d="M42 21 L98 47 V66 L84 60 V54 L28 28 Z" fill="#e9a595" />
        </g>
        <path
          d="M86 88 l22 -11 v14 l-22 11 z"
          fill="#8dbb73"
          stroke={INK}
          strokeWidth="4"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  if (n === 'discord') {
    return (
      <svg viewBox="0 0 140 120" aria-hidden="true">
        <path
          d="M24 18 H116 Q126 18 126 28 V78 Q126 88 116 88 H74 L48 112 V88 H24 Q14 88 14 78 V28 Q14 18 24 18 Z"
          fill="#5865f2"
          stroke={INK}
          strokeWidth="5"
          strokeLinejoin="round"
        />
        <path
          d="M70 72 C58 60 48 54 52 44 C56 36 66 38 70 46 C74 38 84 36 88 44 C92 54 82 60 70 72 Z"
          fill="#f4b9c4"
          stroke={INK}
          strokeWidth="4"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 180 120" aria-hidden="true">
      <g stroke={INK} strokeWidth="5" strokeLinejoin="round" strokeLinecap="round">
        <rect x="8" y="10" width="164" height="100" rx="10" fill="#6d625d" />
        <rect x="22" y="26" width="136" height="38" rx="5" fill={DARK} />
        <rect x="29" y="33" width="24" height="24" rx="3" fill="#8dbb73" strokeWidth="4" />
        <rect x="52" y="78" width="76" height="20" rx="5" fill="#e0b487" strokeWidth="4" />
      </g>
      <path d="M35 41 h5 v6 h-5 z M43 41 h5 v6 h-5 z" fill={INK} />
      <path d="M64 40 H116 M64 51 H98" stroke="#fffaf0" strokeWidth="5" strokeLinecap="round" />
      <path d="M134 54 v-6 M141 54 v-11 M148 54 v-16" stroke="#8dbb73" strokeWidth="5" />
    </svg>
  );
}

/** The frog ranks: a tadpole, a froglet, a frog and a bullfrog with a crown. */
export function RankArt({ rank }: { rank: string }) {
  if (rank === 'tadpole') {
    return (
      <svg viewBox="0 0 120 84" aria-hidden="true">
        <g stroke={INK} strokeWidth="5" strokeLinejoin="round">
          <path d="M56 42 C74 24 90 56 114 34 C110 66 84 66 56 56 Z" fill="#6b4632" />
          <circle cx="38" cy="46" r="28" fill="#8a6a55" />
        </g>
        <circle cx="28" cy="42" r="5" fill="#fffaf0" />
        <circle cx="50" cy="42" r="5" fill="#fffaf0" />
        <path d="M34 56 q6 5 12 0" stroke="#fffaf0" strokeWidth="4" fill="none" />
      </svg>
    );
  }
  if (rank === 'froglet') {
    return (
      <svg viewBox="0 0 120 84" aria-hidden="true">
        <g stroke={INK} strokeWidth="5" strokeLinejoin="round" strokeLinecap="round">
          <path d="M80 52 C96 44 104 58 116 50 C112 70 96 72 80 66 Z" fill="#6f9e5d" />
          <path d="M22 70 l-10 8 M66 72 l10 8" fill="none" />
          <path
            d="M10 48 C4 26 26 4 46 8 C70 6 88 26 84 50 C82 72 60 76 46 76 C30 76 14 70 10 48 Z"
            fill="#8dbb73"
          />
        </g>
        <circle cx="32" cy="40" r="6" fill={INK} />
        <circle cx="62" cy="40" r="6" fill={INK} />
        <path d="M40 52 q7 6 14 0" stroke={INK} strokeWidth="4" fill="none" strokeLinecap="round" />
      </svg>
    );
  }
  return <Art n="frog" wear={rank === 'bullfrog' ? 'crown' : undefined} />;
}

/** A goal reward: a gem for diamonds, an apple for apples, else a block. */
export function RewardArt({ item }: { item: string }) {
  if (/diamond|emerald|gem|crystal/i.test(item)) {
    return (
      <svg viewBox="0 0 40 40" aria-hidden="true">
        <path
          d="M11 6 H29 L37 16 L20 36 L3 16 Z"
          fill={/emerald/i.test(item) ? '#5fcf86' : '#8fe0d3'}
          stroke={INK}
          strokeWidth="3.5"
          strokeLinejoin="round"
        />
        <path d="M12 15 L18 9" stroke="#eafbf7" strokeWidth="4" strokeLinecap="round" />
      </svg>
    );
  }
  if (/apple/i.test(item)) {
    return (
      <svg viewBox="0 0 40 40" aria-hidden="true">
        <path
          d="M20 12 C10 6 3 14 5 23 C7 33 14 38 20 35 C26 38 33 33 35 23 C37 14 30 6 20 12 Z"
          fill={/golden/i.test(item) ? '#f3c969' : '#e9a595'}
          stroke={INK}
          strokeWidth="3.5"
          strokeLinejoin="round"
        />
        <path
          d="M20 12 C20 8 21 5 24 3"
          stroke={INK}
          strokeWidth="3.5"
          fill="none"
          strokeLinecap="round"
        />
        <path
          d="M11 20 q1 -4 4 -4"
          stroke="#fff3cf"
          strokeWidth="3.5"
          fill="none"
          strokeLinecap="round"
        />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 40 40" aria-hidden="true">
      <g stroke={INK} strokeWidth="3.5" strokeLinejoin="round">
        <path d="M20 4 L35 11 L20 18 L5 11 Z" fill="#f6e3ad" />
        <path d="M5 11 V28 L20 36 V18 Z" fill="#f3c969" />
        <path d="M35 11 V28 L20 36 V18 Z" fill="#d9a63f" />
      </g>
    </svg>
  );
}

const ORES = {
  copper: [
    'M7 14h14v7h7v7H14v-7H7zM35 7h14v14h-7v-7h-7zM28 35h14v7h7v7H35v-7h-7zM7 35h7v14H7z',
    '#e58f5f',
    'M14 14h7v7h-7zM42 7h7v7h-7zM35 42h7v7h-7z',
    '#8fd0b5',
  ],
  iron: [
    'M7 7h14v7h7v7H7zM35 14h14v14h-7v-7h-7zM14 35h14v7h-7v7h-7zM35 42h14v7H35z',
    '#f0c9a8',
    'M7 7h7v7H7zM42 14h7v7h-7zM14 42h7v7h-7z',
    '#fdebdc',
  ],
  gold: [
    'M14 7h14v7h7v7H21v-7h-7zM7 28h14v14H7zM35 28h14v7h-7v7h-7zM28 42h7v7h-7z',
    '#f3c969',
    'M14 7h7v7h-7zM7 28h7v7H7zM42 28h7v7h-7z',
    '#fdf0c4',
  ],
  diamond: [
    'M7 14h14v14h-7v-7H7zM28 7h14v7h7v7H35v-7h-7zM21 35h14v14h-7v-7h-7zM42 35h7v7h-7zM7 42h7v7H7z',
    '#8fe0d3',
    'M14 14h7v7h-7zM28 7h7v7h-7zM28 35h7v7h-7z',
    '#eafbf7',
  ],
  emerald: [
    'M21 7h14v7h7v14h-7v7H21v-7h-7V14h7zM7 42h14v7H7zM42 42h7v7h-7z',
    '#5fcf86',
    'M21 7h7v14h-7zM7 42h7v7H7z',
    '#d5f6e0',
  ],
} as const;

/** A block of ore in the side of a layer: deeper layers hold rarer ones. */
export function Ore({ n, top }: { n: keyof typeof ORES; top?: number }) {
  const [rock, colour, shine, light] = ORES[n];
  return (
    <span className="mc-ore" style={top === undefined ? undefined : { top }} aria-hidden="true">
      <svg viewBox="0 0 56 56">
        <path d={rock} fill={colour} />
        <path d={shine} fill={light} />
      </svg>
    </span>
  );
}
