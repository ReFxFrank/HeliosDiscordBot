import { Fredoka } from 'next/font/google';

/**
 * The pond's display type: headings, buttons and big numbers, by day and by
 * night. Self-hosted by Next at build time, one variable file for every weight.
 */
export const fredoka = Fredoka({ subsets: ['latin'], variable: '--font-fredoka', display: 'swap' });
