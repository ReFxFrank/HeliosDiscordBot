import type { ReactNode } from 'react';
import { Art } from '../art';

/**
 * Every voice is a frog of its own: a colour (speak.css, data-tone) and a hat.
 * A voice that isn't listed here is the sage frog in the bowler.
 */

type Hat = 'bowler' | 'cap' | 'sunhat' | 'propeller';
type Tone = 'sage' | 'gold' | 'blush' | 'lilac' | 'mint' | 'sky' | 'peach';

const LOOKS: Record<string, [Tone, Hat]> = {
  'polly-brian': ['sage', 'bowler'],
  'en_US-joe-medium': ['gold', 'cap'],
  'polly-amy': ['blush', 'sunhat'],
  'polly-ivy': ['lilac', 'propeller'],
  'en_US-kristin-medium': ['sky', 'sunhat'],
  'en_US-norman-medium': ['peach', 'bowler'],
  'en_GB-cori-medium': ['mint', 'sunhat'],
  'polly-emma': ['lilac', 'sunhat'],
  'polly-geraint': ['mint', 'cap'],
  'polly-joey': ['sky', 'cap'],
  'polly-matthew': ['gold', 'bowler'],
  'polly-joanna': ['gold', 'sunhat'],
  'polly-kimberly': ['peach', 'sunhat'],
  'polly-salli': ['sage', 'sunhat'],
  'polly-russell': ['peach', 'cap'],
  'polly-nicole': ['sky', 'propeller'],
  'polly-raveena': ['blush', 'propeller'],
};

const look = (voice: string): [Tone, Hat] => LOOKS[voice] ?? ['sage', 'bowler'];

/** The colour of a voice's frog, for data-tone on something around it. */
export const voiceTone = (voice: string): Tone => look(voice)[0];

/** The young voices (Ivy) are smaller frogs. */
export const voiceSmall = (voice: string): boolean => voice === 'polly-ivy';

/** A voice's frog with its hat on. Colour it with data-tone={voiceTone(voice)} on an ancestor. */
export function VoiceFrog({
  voice,
  mood,
  className,
}: {
  voice: string;
  mood?: 'sleep';
  className?: string;
}) {
  return (
    <>
      <Art n="frog" mood={mood} className={className} />
      <VoiceHat hat={look(voice)[1]} />
    </>
  );
}

function VoiceHat({ hat }: { hat: Hat }) {
  return (
    <svg className="sp-hat" viewBox="-4 -34 248 254" aria-hidden="true">
      <path d="M92 40 H148 L138 76 H102 Z" className="sp-fill" />
      {HATS[hat]}
    </svg>
  );
}

const HATS: Record<Hat, ReactNode> = {
  bowler: (
    <>
      <g stroke="#4a2c24" strokeWidth="6" strokeLinejoin="round">
        <path d="M84 32 C82 -22 158 -22 156 32 Z" fill="#6b4632" />
        <path
          d="M84 32 C83 22 84 14 86 8 C108 16 132 16 154 8 C156 14 157 22 156 32 Z"
          fill="#e9a595"
        />
        <path d="M62 36 C84 24 156 24 178 36 C160 48 80 48 62 36 Z" fill="#6b4632" />
      </g>
      <path
        d="M99 5 C102 1.5 107 -0.5 113 -1"
        fill="none"
        stroke="#a87048"
        strokeWidth="4"
        strokeLinecap="round"
      />
      <g stroke="#4a2c24" strokeWidth="5" strokeLinejoin="round">
        <path d="M118 146 L94 134 V160 Z" fill="#e9a595" />
        <path d="M122 146 L146 134 V160 Z" fill="#e9a595" />
        <circle cx="120" cy="147" r="7" fill="#9b4a3c" />
      </g>
    </>
  ),
  cap: (
    <g stroke="#4a2c24" strokeWidth="6" strokeLinejoin="round">
      <path d="M80 40 C76 -14 162 -16 160 38 Q120 26 80 40 Z" fill="#3f6b36" />
      <path d="M112 32 C108 6 132 6 130 30 Z" fill="#fffaf0" />
      <path d="M126 30 C164 18 204 24 214 42 C190 50 156 50 126 44 Z" fill="#8dbb73" />
      <circle cx="120" cy="-9" r="6" fill="#8dbb73" />
    </g>
  ),
  sunhat: (
    <>
      <g stroke="#4a2c24" strokeWidth="6" strokeLinejoin="round">
        <path d="M84 28 C84 -20 156 -20 156 28 Z" fill="#f6ecd9" />
        <path
          d="M84 28 C84 20 84 14 86 9 C108 17 132 17 154 9 C156 14 156 20 156 28 Z"
          fill="#8dbb73"
        />
        <path d="M42 38 C64 20 176 20 198 38 C176 54 64 54 42 38 Z" fill="#f6ecd9" />
      </g>
      <g transform="translate(152 10)">
        <g stroke="#4a2c24" strokeWidth="5" strokeLinejoin="round" fill="#fffaf0">
          <circle cx="0" cy="-11" r="8" />
          <circle cx="11" cy="-2" r="8" />
          <circle cx="7" cy="10" r="8" />
          <circle cx="-7" cy="10" r="8" />
          <circle cx="-11" cy="-2" r="8" />
        </g>
        <circle r="6" fill="#f3c969" stroke="#4a2c24" strokeWidth="4" />
      </g>
    </>
  ),
  propeller: (
    <g stroke="#4a2c24" strokeWidth="6" strokeLinejoin="round">
      <path d="M78 40 C76 -12 164 -12 162 40 Q120 26 78 40 Z" fill="#f3c969" />
      <path d="M100 34 C102 8 110 -2 120 -5 C130 -2 138 8 140 34 Q120 28 100 34 Z" fill="#e9a595" />
      <path d="M120 -5 V-24" fill="none" />
      <g className="sp-prop">
        <path d="M120 -26 C108 -38 88 -38 82 -28 C90 -18 108 -18 120 -26 Z" fill="#6fc9a4" />
        <path d="M120 -26 C132 -38 152 -38 158 -28 C150 -18 132 -18 120 -26 Z" fill="#fffaf0" />
      </g>
      <circle cx="120" cy="-26" r="5" fill="#4a2c24" />
    </g>
  ),
};
