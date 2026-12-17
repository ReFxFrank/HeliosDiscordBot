import type { CSSProperties } from 'react';
import {
  Angry,
  Camera,
  Clapperboard,
  Clock,
  Coffee,
  CloudRain,
  Eye,
  EyeOff,
  Flower2,
  Folder,
  Frown,
  Gamepad2,
  Ghost,
  Gift,
  Heart,
  HeartCrack,
  Laugh,
  Leaf,
  Megaphone,
  MessageCircle,
  Mic,
  MicOff,
  Monitor,
  Moon,
  Music,
  PartyPopper,
  Pause,
  Play,
  Power,
  Radio,
  RefreshCw,
  SkipForward,
  Smile,
  Sparkles,
  Star,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { isDeckIcon, type TwitchDeckIcon } from '@refx/shared';

/**
 * The Frog Deck's icons (lucide, by the keys the config stores) and its
 * decorations: a leafy vine, little flowers, a mushroom and sparkles, drawn
 * here in the site's froggo palette. Decorations are aria-hidden and never
 * take pointer events.
 */

export const DECK_ICON_COMPONENTS: Record<TwitchDeckIcon, LucideIcon> = {
  radio: Radio,
  power: Power,
  mic: Mic,
  'mic-off': MicOff,
  video: Video,
  'video-off': VideoOff,
  camera: Camera,
  clapperboard: Clapperboard,
  monitor: Monitor,
  eye: Eye,
  'eye-off': EyeOff,
  music: Music,
  play: Play,
  pause: Pause,
  skip: SkipForward,
  volume: Volume2,
  'volume-off': VolumeX,
  refresh: RefreshCw,
  folder: Folder,
  star: Star,
  heart: Heart,
  'heart-crack': HeartCrack,
  sparkles: Sparkles,
  smile: Smile,
  laugh: Laugh,
  frown: Frown,
  angry: Angry,
  party: PartyPopper,
  moon: Moon,
  coffee: Coffee,
  clock: Clock,
  megaphone: Megaphone,
  message: MessageCircle,
  gift: Gift,
  zap: Zap,
  gamepad: Gamepad2,
  leaf: Leaf,
  flower: Flower2,
  rain: CloudRain,
  ghost: Ghost,
};

/** A button's icon: a lucide icon by key, or the emoji itself. */
export function DeckIcon({ icon, className }: { icon: string; className?: string }) {
  if (isDeckIcon(icon)) {
    const Icon = DECK_ICON_COMPONENTS[icon];
    return <Icon aria-hidden className={className} strokeWidth={2.4} />;
  }
  return (
    <span aria-hidden className={`fd-emoji ${className ?? ''}`}>
      {icon}
    </span>
  );
}

const COCOA = '#4a2c24';
const SAGE = '#8dbb73';
const SAGE_DARK = '#6f9e5d';
const CREAM = '#fbf1de';
const BLUSH = '#eab4a6';
const PINK = '#f4b9c4';

interface ArtProps {
  className?: string;
  style?: CSSProperties;
}

/** A curling vine with leaves, for the panel's top edge. */
export function DeckVine({ className, style }: ArtProps) {
  return (
    <svg viewBox="0 0 220 60" aria-hidden focusable="false" className={className} style={style}>
      <path
        d="M4 40 C 40 8, 70 56, 108 28 S 170 6, 216 30"
        fill="none"
        stroke={SAGE_DARK}
        strokeWidth="5"
        strokeLinecap="round"
      />
      {[
        [34, 22, -30],
        [74, 40, 30],
        [120, 22, -20],
        [160, 14, 25],
        [196, 26, -35],
      ].map(([x, y, r]) => (
        <g key={`${x}`} transform={`translate(${x} ${y}) rotate(${r})`}>
          <path
            d="M0 0 C 6 -12, 22 -12, 26 0 C 22 12, 6 12, 0 0 Z"
            fill={SAGE}
            stroke={COCOA}
            strokeWidth="3"
          />
          <path d="M3 0 L 22 0" stroke={SAGE_DARK} strokeWidth="2" strokeLinecap="round" />
        </g>
      ))}
    </svg>
  );
}

/** A five-petal flower. */
export function DeckFlower({ className, style, petal = PINK }: ArtProps & { petal?: string }) {
  return (
    <svg viewBox="0 0 40 40" aria-hidden focusable="false" className={className} style={style}>
      {[0, 72, 144, 216, 288].map((angle) => (
        <ellipse
          key={angle}
          cx="20"
          cy="10"
          rx="7"
          ry="9"
          fill={petal}
          stroke={COCOA}
          strokeWidth="2.5"
          transform={`rotate(${angle} 20 20)`}
        />
      ))}
      <circle cx="20" cy="20" r="6" fill="#f3c969" stroke={COCOA} strokeWidth="2.5" />
    </svg>
  );
}

/** A spotty toadstool. */
export function DeckMushroom({ className, style }: ArtProps) {
  return (
    <svg viewBox="0 0 48 52" aria-hidden focusable="false" className={className} style={style}>
      <path
        d="M17 28 L 15 48 Q 24 52 33 48 L 31 28 Z"
        fill={CREAM}
        stroke={COCOA}
        strokeWidth="3"
        strokeLinejoin="round"
      />
      <path
        d="M4 30 C 4 12, 44 12, 44 30 C 36 34, 12 34, 4 30 Z"
        fill="#e58f86"
        stroke={COCOA}
        strokeWidth="3"
        strokeLinejoin="round"
      />
      <circle cx="16" cy="22" r="3.5" fill={CREAM} />
      <circle cx="29" cy="19" r="4" fill={CREAM} />
      <circle cx="36" cy="27" r="2.5" fill={CREAM} />
      <circle cx="10" cy="28" r="2" fill={CREAM} />
    </svg>
  );
}

/** A four-point sparkle. */
export function DeckSparkle({
  className,
  style,
  color = '#f3c969',
}: ArtProps & { color?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden focusable="false" className={className} style={style}>
      <path
        d="M12 1 C 13 8, 16 11, 23 12 C 16 13, 13 16, 12 23 C 11 16, 8 13, 1 12 C 8 11, 11 8, 12 1 Z"
        fill={color}
        stroke={COCOA}
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export const DECK_ART_COLORS = { cocoa: COCOA, sage: SAGE, blush: BLUSH, cream: CREAM };
