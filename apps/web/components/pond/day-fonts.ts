import { Nunito } from 'next/font/google';
import { fredoka } from './fredoka';

/** The public pages' body text. */
export const nunito = Nunito({ subsets: ['latin'], variable: '--font-nunito', display: 'swap' });

/** Class names that make the public pages' fonts available: put them beside "day". */
export const dayFonts = `${fredoka.variable} ${nunito.variable}`;
