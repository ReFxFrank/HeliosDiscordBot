import { cache } from 'react';
import { prisma, twitchChannelOwner } from '@refx/database';
import {
  publicPagePath,
  twitchChatConfigSchema,
  twitchHomepageSchema,
  viewerTtsOpen,
  type TwitchChatConfig,
  type TwitchHomepageConfig,
} from '@refx/shared';
import {
  getChannelProfile,
  getLiveState,
  getTopClips,
  type ClipCard,
  type LiveState,
} from './twitch-channel-info';
import { cardSettings, loadPondCards, type CardSettings, type PondCards } from './homepage-cards';
import { frogPageOpen } from './frog-page';
import { homepageChannel, siteOrigin, viewerSiteEnabled } from './homepage-env';
import { modsHubOpen } from './mods-hub';

export { homepageChannel, siteOrigin, viewerSiteEnabled };

/**
 * The public homepage at "/" for one streamer (HOMEPAGE_CHANNEL). Instances
 * that don't set it, or whose channel no server holds, keep sending "/"
 * straight to the dashboard sign-in as before.
 *
 * Server only.
 */

/** How long a resolved channel → server + settings is reused. */
export const HOMEPAGE_SOURCE_TTL_MS = 15_000;
/** Longest the page waits on the database before serving the defaults instead. */
export const HOMEPAGE_DB_BUDGET_MS = 1_500;
/** Longest the page waits on Twitch in all (profile + live, then clips). */
export const HOMEPAGE_TWITCH_BUDGET_MS = 1_200;
/** Fewer clips than this and the section stays hidden (a lone clip looks empty). */
export const MIN_CLIPS = 3;

export interface PondPage {
  key: 'commands' | 'emotes' | 'leaderboard' | 'rewards' | 'tts' | 'frogs';
  href: string;
  title: string;
  description: string;
}

export interface HomepageSource {
  channel: string;
  /** Null when the database couldn't be read (the page then shows the defaults). */
  guildId: string | null;
  homepage: TwitchHomepageConfig;
  pages: PondPage[];
  /**
   * The top bar's Mods button (the mods' hub, /mods), or null while the hub
   * doesn't open (no viewer site, Twitch off, or the settings unreadable).
   */
  modsHref: string | null;
  /** What viewers earn ("Ribbits"), or null while Points are off. */
  currency: string | null;
  /** For the cards about those pages (homepage-cards.ts); null while they are closed. */
  cards: CardSettings | null;
}

/**
 * The public pages a channel has switched on, in the order the homepage
 * lists them. `home` is the homepage channel: the homepage's own channel
 * (the default), so its links are the short addresses (/commands, /rewards…).
 */
export function pondPages(
  guildId: string,
  channel: string,
  config: Pick<TwitchChatConfig, 'channel' | 'defaults' | 'points' | 'rewards' | 'tts' | 'frogBox'>,
  viewerSite: boolean,
  home: string | null = channel,
): PondPage[] {
  const currency = config.points.name || 'points';
  const path = (page: PondPage['key']) => publicPagePath(page, guildId, channel, home);
  const pages: PondPage[] = [];
  if (viewerSite && config.rewards.enabled && config.points.enabled) {
    pages.push({
      key: 'rewards',
      href: path('rewards'),
      title: 'Pond rewards',
      description: `Earn ${currency} while you watch and spend them on perks.`,
    });
  }
  // The TTS page, when it's open (TTS and its website option on, and the site).
  if (viewerSite && viewerTtsOpen(config)) {
    pages.push({
      key: 'tts',
      href: path('tts'),
      title: 'Pond TTS',
      description: `Send a message to be read aloud on stream with your ${currency}.`,
    });
  }
  // Its own switch, not the viewer site's.
  if (frogPageOpen(config)) {
    pages.push({
      key: 'frogs',
      href: path('frogs'),
      title: 'Frog collection',
      description: 'Open mystery boxes in chat and collect every frog.',
    });
  }
  if (config.points.enabled && config.points.publicLeaderboard) {
    pages.push({
      key: 'leaderboard',
      href: path('leaderboard'),
      title: 'Leaderboard',
      description: `Who has the most ${currency} and watch time.`,
    });
  }
  pages.push({
    key: 'commands',
    href: path('commands'),
    title: 'Chat commands',
    description: 'Every !command you can use in chat.',
  });
  if (config.defaults.emotes.enabled) {
    pages.push({
      key: 'emotes',
      href: path('emotes'),
      title: 'Emotes',
      description: 'The channel’s Twitch, 7TV, BTTV and FFZ emotes.',
    });
  }
  return pages;
}

export interface HomepageDb {
  ownerOf(login: string): Promise<string | null>;
  settings(guildId: string): Promise<{ config: unknown; enabled: boolean } | null>;
}

const prismaDb: HomepageDb = {
  async ownerOf(login) {
    return (await twitchChannelOwner(prisma, login))?.guildId ?? null;
  },
  async settings(guildId) {
    return prisma.guildModuleConfig.findUnique({
      where: { guildId_module: { guildId, module: 'TWITCH_CHAT' } },
      select: { config: true, enabled: true },
    });
  },
};

/** Only the homepage itself is open: Twitch is off for the server, or its settings can't be read. */
const CLOSED = { pages: [], modsHref: null, currency: null, cards: null };

/** `promise`, or a rejection once `ms` passes (the work itself isn't cancelled). */
function within<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('homepage lookup timed out')), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

/**
 * The server and settings behind the homepage. Null (→ "/" redirects to the
 * dashboard) only when no server holds the channel or its settings name
 * another channel, i.e. HOMEPAGE_CHANNEL points at nothing on this instance.
 *
 * Otherwise a page is always served, so visitors are never asked to sign in:
 * - Twitch switched off for the server, or no settings saved yet: the saved
 *   homepage section (else the defaults), without links to the leaderboard,
 *   commands and emotes pages, which aren't public then.
 * - The database can't be read, or is slower than `budgetMs`: the default
 *   content, no links, and nothing remembered so the next view tries again.
 */
export async function resolveHomepage(
  channel: string,
  db: HomepageDb = prismaDb,
  viewerSite: boolean = viewerSiteEnabled(),
  budgetMs: number = HOMEPAGE_DB_BUDGET_MS,
): Promise<HomepageSource | null> {
  try {
    // One budget for both queries together.
    const found = await within(
      (async () => {
        const owner = await db.ownerOf(channel);
        return owner ? { guildId: owner, row: await db.settings(owner) } : null;
      })(),
      budgetMs,
    );
    if (!found) return null;
    const { guildId, row } = found;
    if (!row) {
      return { ...CLOSED, channel, guildId, homepage: twitchHomepageSchema.parse(undefined) };
    }
    const parsed = twitchChatConfigSchema.safeParse(row.config ?? {});
    // A settings blob that no longer parses as a whole (an old clash between
    // two commands, say) still has a usable homepage section most of the time.
    const config = parsed.success ? parsed.data : null;
    const rawChannel = (row.config as { channel?: unknown } | null)?.channel;
    const named = config?.channel ?? (typeof rawChannel === 'string' ? rawChannel.toLowerCase() : null);
    if (named !== channel) return null;
    const homepage = config
      ? config.homepage
      : (twitchHomepageSchema.safeParse((row.config as { homepage?: unknown }).homepage).data ??
        twitchHomepageSchema.parse(undefined));
    if (!config || !row.enabled) return { ...CLOSED, channel, guildId, homepage };
    return {
      channel,
      guildId,
      homepage,
      pages: pondPages(guildId, channel, config, viewerSite),
      // The hub's own gate (not VIEWER_SITE_ENABLED, which only adds the
      // homepage's rewards and TTS cards): the button shows exactly when /mods opens.
      modsHref: modsHubOpen(config) ? publicPagePath('mods', guildId, channel, channel) : null,
      currency: config.points.enabled ? config.points.name || 'points' : null,
      cards: cardSettings(config),
    };
  } catch {
    return {
      ...CLOSED,
      channel,
      guildId: null,
      homepage: twitchHomepageSchema.parse(undefined),
    };
  }
}

let memo: { channel: string; at: number; source: HomepageSource | null } | null = null;

async function cachedSource(channel: string, now: number): Promise<HomepageSource | null> {
  if (memo && memo.channel === channel && now - memo.at < HOMEPAGE_SOURCE_TTL_MS) return memo.source;
  const source = await resolveHomepage(channel);
  // A database failure isn't remembered, so the next view tries again.
  if (!source || source.guildId) memo = { channel, at: now, source };
  return source;
}

/** The homepage's server and settings for this instance, or null when "/" opens the dashboard. */
export async function loadHomepageSource(now: number = Date.now()): Promise<HomepageSource | null> {
  const channel = homepageChannel();
  return channel ? cachedSource(channel, now) : null;
}

/** Drop the remembered settings (after a save, so it shows straight away). */
export function forgetHomepageCache(): void {
  memo = null;
}

/** Everything the homepage renders; plain data, safe to hand to client islands. */
export interface HomepageView {
  channel: string;
  displayName: string;
  avatar: string | null;
  banner: string | null;
  homepage: TwitchHomepageConfig;
  live: LiveState;
  /** Empty unless clips are on and there are at least MIN_CLIPS. */
  clips: ClipCard[];
  pages: PondPage[];
  /** The top bar's Mods button, when the mods' hub opens (HomepageSource.modsHref). */
  modsHref: string | null;
  /** What viewers earn ("Ribbits"), or null while Points are off. */
  currency: string | null;
  /** A look inside the pages above: top viewers, rewards, commands, emotes. */
  cards: PondCards;
  /** Epoch ms the page was rendered at (client islands start from it). */
  now: number;
  /** Canonical origin, when known. */
  origin: string | null;
}

/** Twitch's view of the channel, each part on its own so one failure never hides the rest. */
export async function channelExtras(
  channel: string,
  showClips: boolean,
  now: number,
  budgetMs: number = HOMEPAGE_TWITCH_BUDGET_MS,
): Promise<Pick<HomepageView, 'displayName' | 'avatar' | 'banner' | 'live' | 'clips'>> {
  const started = Date.now();
  const [profile, live] = await Promise.all([
    getChannelProfile(channel, now, budgetMs).catch(() => null),
    getLiveState(channel, now, budgetMs).catch((): LiveState => ({ status: 'unknown' })),
  ]);
  // Clips need the profile's id, so they get whatever budget is left: past it
  // the page shows the cached clips (or none) and the lookup carries on for
  // the next view, so a slow Twitch never holds the page for longer in all.
  const left = Math.max(0, budgetMs - (Date.now() - started));
  const clips =
    showClips && profile ? await getTopClips(profile.id, now, left).catch((): ClipCard[] => []) : [];
  return {
    displayName: profile?.displayName ?? channel,
    avatar: profile?.avatar ?? null,
    banner: profile?.banner ?? null,
    live,
    clips: clips.length >= MIN_CLIPS ? clips : [],
  };
}

/** The homepage for this request (shared by the page and its metadata), or null → redirect. */
export const loadHomepageView = cache(async (): Promise<HomepageView | null> => {
  const now = Date.now();
  const source = await loadHomepageSource(now);
  if (!source) return null;
  const [extras, cards] = await Promise.all([
    channelExtras(source.channel, source.homepage.showClips, now),
    loadPondCards(source, now),
  ]);
  return {
    channel: source.channel,
    homepage: source.homepage,
    pages: source.pages,
    modsHref: source.modsHref,
    currency: source.currency,
    cards,
    now,
    origin: siteOrigin(),
    ...extras,
  };
});
