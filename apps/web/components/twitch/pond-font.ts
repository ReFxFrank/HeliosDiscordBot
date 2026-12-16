import { Fredoka } from 'next/font/google';

/**
 * The homepage's Fredoka (components/home/fonts.ts) for the froggo frame of
 * the public channel pages (pond-shell.tsx), without a preload. Every
 * channel's public pages import that frame (the theme is picked at request
 * time), so a preload here would make every other channel's pages fetch a
 * font they never use. The homepage keeps its own preloaded copy; the same
 * file serves both, so it comes from the cache after a visit to "/".
 */
export const pondFredoka = Fredoka({
  subsets: ['latin'],
  weight: ['500', '600', '700'],
  variable: '--font-fredoka',
  display: 'swap',
  preload: false,
});
