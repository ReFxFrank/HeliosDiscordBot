import {
  Bangers,
  Bebas_Neue,
  Fredoka,
  Luckiest_Guy,
  Nunito,
  Press_Start_2P,
} from 'next/font/google';
import type { StreamAlertFont } from '@refx/shared';

/**
 * The fonts a Stream Alert or the Raid Party's text can use. Self-hosted by
 * next/font (so the overlay's `font-src 'self'` allows them) and never
 * preloaded: only a page that shows an alert in that font fetches it, and
 * OBS keeps it cached after the first time.
 */

const fredoka = Fredoka({
  subsets: ['latin'],
  weight: ['400', '600', '700'],
  display: 'swap',
  preload: false,
});
const bangers = Bangers({ subsets: ['latin'], weight: '400', display: 'swap', preload: false });
const luckiestGuy = Luckiest_Guy({
  subsets: ['latin'],
  weight: '400',
  display: 'swap',
  preload: false,
});
const pressStart = Press_Start_2P({
  subsets: ['latin'],
  weight: '400',
  display: 'swap',
  preload: false,
});
const bebasNeue = Bebas_Neue({
  subsets: ['latin'],
  weight: '400',
  display: 'swap',
  preload: false,
});
const nunito = Nunito({
  subsets: ['latin'],
  weight: ['400', '600', '800'],
  display: 'swap',
  preload: false,
});

const SYSTEM = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

const FAMILIES: Record<StreamAlertFont, string> = {
  fredoka: `${fredoka.style.fontFamily}, ${SYSTEM}`,
  bangers: `${bangers.style.fontFamily}, ${SYSTEM}`,
  'luckiest-guy': `${luckiestGuy.style.fontFamily}, ${SYSTEM}`,
  'press-start-2p': `${pressStart.style.fontFamily}, ui-monospace, monospace`,
  'bebas-neue': `${bebasNeue.style.fontFamily}, ${SYSTEM}`,
  nunito: `${nunito.style.fontFamily}, ${SYSTEM}`,
  system: SYSTEM,
};

/** Fonts that come in one weight only (a bold version would be smeared by the browser). */
const SINGLE_WEIGHT: ReadonlySet<StreamAlertFont> = new Set([
  'bangers',
  'luckiest-guy',
  'press-start-2p',
  'bebas-neue',
]);

/** Fredoka has no 800; its heaviest is 700. */
const MAX_WEIGHT: Partial<Record<StreamAlertFont, number>> = { fredoka: 700 };

/** The CSS font-family for a font name (unknown names get the system font). */
export function streamAlertFontFamily(font: StreamAlertFont | string): string {
  return FAMILIES[font as StreamAlertFont] ?? SYSTEM;
}

/** The weight to ask for: single-weight fonts stay at their own weight. */
export function streamAlertFontWeight(font: StreamAlertFont | string, weight: number): number {
  if (SINGLE_WEIGHT.has(font as StreamAlertFont)) return 400;
  const max = MAX_WEIGHT[font as StreamAlertFont];
  return max ? Math.min(max, weight) : weight;
}

/**
 * Press Start 2P is very wide and Bebas Neue very narrow; this keeps a size
 * setting looking about the same whichever font is picked.
 */
export function streamAlertFontScale(font: StreamAlertFont | string): number {
  if (font === 'press-start-2p') return 0.62;
  if (font === 'bebas-neue') return 1.15;
  return 1;
}
