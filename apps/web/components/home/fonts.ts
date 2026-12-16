import { Fredoka } from 'next/font/google';

/**
 * Chunky rounded display type for the homepage's headings, ribbons and
 * buttons (the closest legible match to the bubble lettering on the
 * channel's panels). Body text is Nunito (components/twitch/public-theme.ts).
 * Kept in its own file so only the homepage preloads it.
 */
export const fredoka = Fredoka({
  subsets: ['latin'],
  weight: ['500', '600', '700'],
  variable: '--font-fredoka',
  display: 'swap',
});
