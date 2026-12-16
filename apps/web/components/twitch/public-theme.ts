import { Nunito } from 'next/font/google';

/**
 * Shared look of the public Twitch pages (leaderboard, commands). Both use
 * the .tlb shell from the leaderboard's stylesheet.
 */

/** Rounded type for the cosy themes; self-hosted by Next at build time. */
export const nunito = Nunito({
  subsets: ['latin'],
  weight: ['400', '500', '600', '700', '800'],
  variable: '--font-nunito',
  display: 'swap',
});

export type PublicTheme = 'brand' | 'froggo';

/**
 * Channel-specific looks, keyed by the Twitch login the guild's chat bot
 * watches. Anything not listed uses the instance's brand colour.
 */
const CHANNEL_THEMES: ReadonlyMap<string, PublicTheme> = new Map([['thesleepyfroggo', 'froggo']]);

export function publicTheme(channel: string | null | undefined): PublicTheme {
  return (channel && CHANNEL_THEMES.get(channel.toLowerCase())) || 'brand';
}

/**
 * The mobile browser bar's colour for a public page: the homepage's cream
 * on the froggo theme (its pages are light); otherwise the dashboard's own.
 */
export function publicThemeViewport(channel: string | null | undefined): { themeColor?: string } {
  return publicTheme(channel) === 'froggo' ? { themeColor: '#fbf3e4' } : {};
}
