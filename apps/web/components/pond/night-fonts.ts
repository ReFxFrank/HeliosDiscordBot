import { Geist, Geist_Mono } from 'next/font/google';
import { fredoka } from './fredoka';

/** The dashboard's body text, and its type for keys, addresses and codes. */
export const geist = Geist({ subsets: ['latin'], variable: '--font-geist', display: 'swap' });
export const geistMono = Geist_Mono({
  subsets: ['latin'],
  variable: '--font-geist-mono',
  display: 'swap',
  preload: false,
});

/** Class names that make the dashboard's fonts available: put them beside "night". */
export const nightFonts = `${fredoka.variable} ${geist.variable} ${geistMono.variable}`;
