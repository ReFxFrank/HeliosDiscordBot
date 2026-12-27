import {
  TWITCH_BROADCASTER_ID_PREFIX,
  prisma,
  twitchChannelLogin,
  twitchChannelOwner,
} from '@refx/database';
import {
  deckModsOpen,
  viewerSiteOpen,
  viewerSitePagePath,
  viewerTtsOpen,
  type TwitchChatConfig,
  type ViewerSitePage,
} from '@refx/shared';
import { frogPageOpen } from './frog-page';
import { homepageChannel } from './homepage-env';
import { modsHubOpen } from './mods-hub';
import { ttsQueueOpen } from './tts-queue';
import { loadPublicChannel } from './twitch-public-channel';

/**
 * The viewer rewards site's gates. The site lives at /c/<channel> (the
 * homepage channel's at /rewards, /rewards/me, /tts and /frogs), but
 * everything behind it is keyed by server id. Null (→ a plain 404, the same
 * as for a server without Hopps) unless Twitch chat is on with a channel,
 * Points are on, the site is switched on and at least one reward is allowed
 * on it (viewerSiteOpen).
 */

export type ViewerSite = NonNullable<Awaited<ReturnType<typeof loadPublicChannel>>>;

/**
 * Which part of the site a caller needs open: the rewards catalogue
 * (viewerSiteOpen), the TTS page (viewerTtsOpen), the mods' TTS queue
 * (ttsQueueOpen), the mods' Frog Deck (deckModsOpen), the mods' hub
 * (modsHubOpen), the frog collection (frogPageOpen, which needs neither the
 * site's switch nor a reward), or any of them (sign-in and its callback, which serve all:
 * the hub's sign-in has to work even before any mod tool is switched on).
 */
export type ViewerSitePart = 'rewards' | 'tts' | 'ttsqueue' | 'deck' | 'mods' | 'frogs' | 'any';

/** The mods' TTS queue's gate (TTS on, a channel, the site switched on): see tts-queue.ts. */
export { ttsQueueOpen };

/** Whether that part of the site is open by these settings. */
export function viewerSitePartOpen(config: TwitchChatConfig, part: ViewerSitePart): boolean {
  if (part === 'rewards') return viewerSiteOpen(config);
  if (part === 'tts') return viewerTtsOpen(config);
  if (part === 'ttsqueue') return ttsQueueOpen(config);
  if (part === 'deck') return deckModsOpen(config);
  if (part === 'mods') return modsHubOpen(config);
  if (part === 'frogs') return frogPageOpen(config);
  return (
    viewerSiteOpen(config) ||
    viewerTtsOpen(config) ||
    ttsQueueOpen(config) ||
    deckModsOpen(config) ||
    modsHubOpen(config) ||
    frogPageOpen(config)
  );
}

/** A server's site, open by its own settings (not yet checked against the channel's owner). */
async function openSite(guildId: string, part: ViewerSitePart): Promise<ViewerSite | null> {
  const channel = await loadPublicChannel(guildId);
  if (!channel || !viewerSitePartOpen(channel.config, part)) return null;
  return channel;
}

/**
 * The site for a server id (sign-in, the state endpoint, Redeem): open, and
 * only when this server is the one its channel belongs to, exactly as
 * /c/<channel> would pick it. Another server that merely names the same
 * channel has no site, so nobody can spend in it.
 */
export async function loadViewerSite(
  guildId: string,
  part: ViewerSitePart = 'rewards',
): Promise<ViewerSite | null> {
  const site = await openSite(guildId, part);
  if (!site) return null;
  const owner = await twitchChannelOwner(prisma, site.channel);
  return owner?.guildId === guildId ? site : null;
}

/**
 * The site for a /c/<channel> address: the server the channel belongs to
 * (twitchChannelOwner, the same rule the bot uses to pick a server), and only
 * while its settings still name that channel.
 */
export async function viewerSiteByChannel(
  channel: string,
  part: ViewerSitePart = 'rewards',
): Promise<ViewerSite | null> {
  const login = twitchChannelLogin(channel);
  if (!login) return null;
  const owner = await twitchChannelOwner(prisma, login);
  if (!owner) return null;
  const site = await openSite(owner.guildId, part);
  return site && site.channel === login ? site : null;
}

/**
 * The site's own paths (relative; prefix with dashboardBase for a full URL):
 * the short ones for the homepage channel (HOMEPAGE_CHANNEL), else
 * /c/<channel>…. A channel's site is always the one of the server it belongs
 * to, so the homepage channel's is the homepage's: no owner check needed.
 */
export function viewerSitePath(
  channel: string,
  page: ViewerSitePage = 'rewards',
  home: string | null = homepageChannel(),
): string {
  return viewerSitePagePath(page, channel, home);
}

/**
 * The site's public address for the dashboard's copy card: the canonical
 * origin (DASHBOARD_URL, else AUTH_URL, the same one the sign-in callback
 * uses), or the request's host when neither is set. Null with no usable base.
 */
export function viewerSiteUrl(
  channel: string,
  host: string | null,
  env: Partial<Record<string, string>> = process.env,
  page: 'rewards' | 'tts' | 'ttsqueue' | 'deck' | 'frogs' = 'rewards',
): string | null {
  const raw = env.DASHBOARD_URL || env.AUTH_URL || (host ? `https://${host}` : '');
  let origin: string;
  try {
    origin = new URL(raw).origin;
  } catch {
    return null;
  }
  return `${origin}${viewerSitePath(channel, page, homepageChannel(env))}`;
}

/**
 * Whether the broadcaster's token can do the viewer site's extras: list mods
 * and VIPs (role pricing on the web), read bans and ask AutoMod (the bot's
 * checks of web text before it goes on stream). 'missing' = no broadcaster
 * connected to this server; 'reconnect' = connected before those scopes were
 * asked for.
 */
export type ViewerSiteAccess = 'ok' | 'reconnect' | 'missing';

const MOD_SCOPES = ['moderation:read', 'channel:manage:moderators'];
const VIP_SCOPES = ['channel:read:vips', 'channel:manage:vips'];
const BAN_SCOPES = ['moderation:read', 'moderator:manage:banned_users'];
/** Check AutoMod Status takes only this one. */
const AUTOMOD_SCOPES = ['moderation:read'];

/** What a broadcaster token's scopes allow on the viewer site. */
export function viewerSiteAccessFor(scopes: readonly string[] | null): ViewerSiteAccess {
  if (!scopes) return 'missing';
  const has = (any: string[]) => scopes.some((scope) => any.includes(scope));
  return has(MOD_SCOPES) && has(VIP_SCOPES) && has(BAN_SCOPES) && has(AUTOMOD_SCOPES) ? 'ok' : 'reconnect';
}

/** The broadcaster account bound to this server, the one viewer-roles uses. */
export async function viewerSiteAccess(guildId: string, channel: string | null): Promise<ViewerSiteAccess> {
  if (!channel) return 'missing';
  const row = await prisma.twitchAccount.findFirst({
    where: {
      id: { startsWith: TWITCH_BROADCASTER_ID_PREFIX },
      guildId,
      login: { equals: channel, mode: 'insensitive' },
    },
    select: { scopes: true },
  });
  return viewerSiteAccessFor(row?.scopes ?? null);
}
