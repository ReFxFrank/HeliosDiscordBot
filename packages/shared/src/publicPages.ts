/**
 * Addresses of a channel's public pages (chat commands, emotes, the Twitch
 * leaderboard, the viewer site and its frogs), shared by the web app and the bot so a
 * link in chat and a link on the site always agree.
 *
 * Every channel has the long addresses:
 *   /commands/<guildId>, /emotes/<guildId>, /leaderboard/<guildId>/twitch,
 *   /c/<channel>, /c/<channel>/me, /c/<channel>/tts, /c/<channel>/tts/queue,
 *   /c/<channel>/deck, /c/<channel>/mods, /c/<channel>/frogs
 * The channel that owns this site's homepage (HOMEPAGE_CHANNEL) gets short
 * ones instead: /commands, /emotes, /leaderboard, /rewards, /rewards/me, /tts,
 * /frogs (the frog box's collection), /tts/queue (the mods' TTS approval page), /deck (the mods' Frog Deck) and
 * /mods (the way in for mods and the streamer, behind the top bar's Mods
 * button); those last three are never indexed or linked as a tab. Its long
 * addresses permanently redirect to the short ones, so links posted before
 * keep working. No imports, so anything can use it cheaply.
 */

export const PUBLIC_PAGES = ['commands', 'emotes', 'leaderboard', 'rewards', 'me', 'tts', 'ttsqueue', 'deck', 'mods', 'frogs'] as const;
export type PublicPage = (typeof PUBLIC_PAGES)[number];

/** The viewer site's pages (keyed by channel; the others are keyed by server id). */
export type ViewerSitePage = Extract<PublicPage, 'rewards' | 'me' | 'tts' | 'ttsqueue' | 'deck' | 'mods' | 'frogs'>;

/** The homepage channel's short addresses. */
export const SHORT_PUBLIC_PATHS: Readonly<Record<PublicPage, string>> = {
  commands: '/commands',
  emotes: '/emotes',
  leaderboard: '/leaderboard',
  rewards: '/rewards',
  me: '/rewards/me',
  tts: '/tts',
  ttsqueue: '/tts/queue',
  deck: '/deck',
  mods: '/mods',
  frogs: '/frogs',
};

const TWITCH_LOGIN = /^[a-z0-9_]{3,25}$/;

/** HOMEPAGE_CHANNEL as a Twitch login ("twitch.tv/Name" → "name"), or null when unset/invalid. */
export function homepageChannelLogin(
  env: Record<string, string | undefined> = process.env,
): string | null {
  const login = (env.HOMEPAGE_CHANNEL ?? '')
    .trim()
    .toLowerCase()
    .replace(/^(https?:\/\/)?(www\.)?twitch\.tv\//, '')
    .replace(/^@/, '')
    .replace(/[/?#].*$/, '');
  return TWITCH_LOGIN.test(login) ? login : null;
}

/**
 * Whether a channel's pages use the short addresses: it is the homepage
 * channel. For the server-keyed pages the caller only passes the homepage
 * channel when that server is the one the channel belongs to (another server
 * may merely name the same channel).
 */
export function usesShortPublicPaths(
  channel: string | null | undefined,
  homepageChannel: string | null | undefined,
): boolean {
  return Boolean(channel && homepageChannel && channel.toLowerCase() === homepageChannel.toLowerCase());
}

export interface PublicPageOptions {
  /** The leaderboard's order: 'watch' adds ?sort=watch (points is the default). */
  sort?: 'points' | 'watch';
}

/** A viewer site page's path (relative; prefix the site's origin for a full URL). */
export function viewerSitePagePath(
  page: ViewerSitePage,
  channel: string,
  homepageChannel: string | null | undefined,
): string {
  if (usesShortPublicPaths(channel, homepageChannel)) return SHORT_PUBLIC_PATHS[page];
  const base = `/c/${encodeURIComponent(channel)}`;
  if (page === 'rewards') return base;
  // The mods' approval page sits under the TTS page it moderates.
  return page === 'ttsqueue' ? `${base}/tts/queue` : `${base}/${page}`;
}

/**
 * A public page's path (relative; prefix the site's origin for a full URL):
 * the short address when `channel` is the homepage channel, else the long
 * one. `guildId` is used by the commands, emotes and leaderboard pages,
 * `channel` by the viewer site's.
 */
export function publicPagePath(
  page: PublicPage,
  guildId: string,
  channel: string,
  homepageChannel: string | null | undefined,
  options: PublicPageOptions = {},
): string {
  if (page === 'rewards' || page === 'me' || page === 'tts' || page === 'ttsqueue' || page === 'deck' || page === 'mods' || page === 'frogs') {
    return viewerSitePagePath(page, channel, homepageChannel);
  }
  const query = page === 'leaderboard' && options.sort === 'watch' ? '?sort=watch' : '';
  if (usesShortPublicPaths(channel, homepageChannel)) return `${SHORT_PUBLIC_PATHS[page]}${query}`;
  if (page === 'leaderboard') return `/leaderboard/${guildId}/twitch${query}`;
  return `/${page}/${guildId}`;
}
