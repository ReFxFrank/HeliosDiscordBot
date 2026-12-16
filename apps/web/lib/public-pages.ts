import { cache } from 'react';
import type { Metadata } from 'next';
import { prisma, twitchChannelOwner } from '@refx/database';
import { SHORT_PUBLIC_PATHS, type PublicPage } from '@refx/shared';
import { homepageChannel, siteOrigin } from './homepage-env';

/**
 * Short addresses for the homepage channel's public pages (/commands,
 * /emotes, /leaderboard, /rewards, /rewards/me, /tts; the paths themselves
 * are built by publicPagePath in @refx/shared, which the bot uses too).
 *
 * - A short address shows the page of the server HOMEPAGE_CHANNEL belongs to
 *   (twitchChannelOwner, the rule the homepage and the viewer site use), and
 *   only while that server's settings still name the channel. Otherwise, or
 *   with HOMEPAGE_CHANNEL unset, it is a plain 404.
 * - That server's long addresses permanently redirect (308) to the short
 *   ones, query string kept, so links posted before keep working.
 * - Every other server's and channel's long addresses work as before.
 *
 * Server only.
 */

export interface PublicHome {
  channel: string;
  guildId: string;
}

/** How long the homepage channel's owner is reused (the homepage itself caches as long). */
export const PUBLIC_HOME_TTL_MS = 15_000;

export type OwnerLookup = (login: string) => Promise<string | null>;

const prismaOwner: OwnerLookup = async (login) =>
  (await twitchChannelOwner(prisma, login))?.guildId ?? null;

let memo: { channel: string; at: number; guildId: string | null } | null = null;

/**
 * The homepage channel and the server it belongs to, or null when there is
 * no homepage channel or no server holds it. A failed lookup throws and is
 * not remembered.
 */
export async function resolvePublicHome(
  channel: string | null,
  ownerOf: OwnerLookup = prismaOwner,
  now: number = Date.now(),
): Promise<PublicHome | null> {
  if (!channel) return null;
  if (!memo || memo.channel !== channel || now - memo.at >= PUBLIC_HOME_TTL_MS) {
    memo = { channel, at: now, guildId: await ownerOf(channel) };
  }
  return memo.guildId ? { channel, guildId: memo.guildId } : null;
}

/** Drop the remembered owner (tests). */
export function forgetPublicHome(): void {
  memo = null;
}

/** This instance's homepage channel and its server, once per request. */
export const loadPublicHome = cache(
  (): Promise<PublicHome | null> => resolvePublicHome(homepageChannel()),
);

/**
 * The homepage channel to hand publicPagePath for links on (or about) this
 * server's pages: only when this server is the one the channel belongs to.
 * Never throws (a failed lookup just keeps the long links, which redirect).
 */
export async function linkHome(guildId: string): Promise<string | null> {
  try {
    const home = await loadPublicHome();
    return home && home.guildId === guildId ? home.channel : null;
  } catch {
    return null;
  }
}

/** Which address a request came in on. */
export type PublicRouteKind = 'long' | 'short';
export type PublicRouteAction = 'render' | 'redirect' | 'not-found';

/**
 * What to do with a request for a page showing `shown` (null: the page has
 * nothing public to show, a 404 either way): the homepage channel's long
 * address redirects and its short one renders; any other page's long address
 * renders and its short one (which can only be the homepage's) 404s.
 */
export function publicRouteAction(
  kind: PublicRouteKind,
  shown: { guildId: string; channel: string } | null,
  home: PublicHome | null,
): PublicRouteAction {
  if (!shown) return 'not-found';
  const isHome =
    home !== null && shown.guildId === home.guildId && shown.channel.toLowerCase() === home.channel;
  if (kind === 'short') return isHome ? 'render' : 'not-found';
  return isHome ? 'redirect' : 'render';
}

/** A route to one of the server-keyed pages (commands, emotes, leaderboard). */
export type GuildRoute = { kind: 'long'; guildId: string } | { kind: 'short' };

/** A route to one of the viewer site's pages (rewards, me, tts). */
export type ChannelRoute = { kind: 'long'; channel: string } | { kind: 'short' };

interface Shown {
  guild: { id: string };
  channel: string;
}

/**
 * Load what a server-keyed route shows, and whether it renders or redirects.
 * Null → 404. The short address shows the homepage channel's server; a
 * failed owner lookup there throws (the error page), while on a long address
 * it just means no redirect.
 */
export async function resolveGuildRoute<T extends Shown>(
  route: GuildRoute,
  load: (guildId: string) => Promise<T | null>,
): Promise<{ data: T; action: 'render' | 'redirect' } | null> {
  const home = route.kind === 'short' ? await loadPublicHome() : await loadPublicHome().catch(() => null);
  const guildId = route.kind === 'long' ? route.guildId : home?.guildId;
  const data = guildId ? await load(guildId) : null;
  const action = publicRouteAction(route.kind, data && { guildId: data.guild.id, channel: data.channel }, home);
  return data && action !== 'not-found' ? { data, action } : null;
}

/**
 * The same for the viewer site. Its loader (viewerSiteByChannel) already
 * picks the server the channel belongs to, so the homepage channel's site is
 * by definition the homepage's: no owner lookup of its own.
 */
export async function resolveChannelRoute<T extends Shown>(
  route: ChannelRoute,
  load: (channel: string) => Promise<T | null>,
): Promise<{ data: T; action: 'render' | 'redirect' } | null> {
  const homeChannel = homepageChannel();
  const channel = route.kind === 'long' ? route.channel : homeChannel;
  const data = channel ? await load(channel) : null;
  const home = data && homeChannel ? { channel: homeChannel, guildId: data.guild.id } : null;
  const action = publicRouteAction(route.kind, data && { guildId: data.guild.id, channel: data.channel }, home);
  return data && action !== 'not-found' ? { data, action } : null;
}

/** The channel a viewer site route is for (the short ones: the homepage channel), or null. */
export function routeChannel(route: ChannelRoute): string | null {
  return route.kind === 'long' ? route.channel : homepageChannel();
}

export type SearchParams = Record<string, string | string[] | undefined>;

/** The short address with the request's query string kept (?sort=watch, ?signin=…). */
export function shortPathWithQuery(page: PublicPage, search: SearchParams = {}): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(search)) {
    if (value === undefined) continue;
    for (const one of Array.isArray(value) ? value : [value]) query.append(key, one);
  }
  const text = query.toString();
  return `${SHORT_PUBLIC_PATHS[page]}${text ? `?${text}` : ''}`;
}

/** The canonical link for a public page's metadata, when the site's origin is known. */
export function publicCanonical(path: string, origin: string | null = siteOrigin()): Pick<Metadata, 'alternates'> {
  return origin ? { alternates: { canonical: `${origin}${path}` } } : {};
}
