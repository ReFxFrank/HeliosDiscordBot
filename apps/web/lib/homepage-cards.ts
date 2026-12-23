import { prisma } from '@refx/database';
import { minecraftStatsUrl, webRewards, type TwitchChatConfig } from '@refx/shared';
import { getTwitchAvatars, twitchAvatarAtSize } from './twitch-avatars';
import { peekChannelEmotes, type EmoteGroup } from './twitch-emotes';
import { buildSections } from './twitch-public-commands';

/**
 * What the homepage's "Around the pond" cards show of the channel's other
 * public pages: who leads the leaderboard, a few rewards, commands and
 * emotes. Real ones only: a card without any shows just its words. Server only.
 */

export interface PondCards {
  /** The leaderboard's top three, best first. */
  podium: { name: string; avatar: string | null }[];
  rewards: { title: string; cost: number }[];
  /** Names without the "!". */
  commands: string[];
  emotes: { name: string; url: string }[];
}

/** The part of the cards that comes straight from the settings. */
export interface CardSettings {
  rewards: PondCards['rewards'];
  commands: string[];
  /** Logins the leaderboard leaves out (bots). */
  ignored: string[];
}

export const NO_CARDS: PondCards = { podium: [], rewards: [], commands: [], emotes: [] };

const REWARDS = 3;
const COMMANDS = 8;
const EMOTES = 5;
/** Longer command names don't fit beside others on the card. */
const COMMAND_MAX = 14;
/** How long the top three are reused. */
const PODIUM_TTL_MS = 60_000;
/** Longest the homepage waits for the top three; past it the card goes without, until the next view. */
const PODIUM_BUDGET_MS = 400;

export function cardSettings(config: TwitchChatConfig): CardSettings {
  return {
    rewards: webRewards(config.rewards)
      .slice(0, REWARDS)
      .map(({ title, cost }) => ({ title, cost })),
    commands: sampleCommands(config),
    ignored: config.points.ignored,
  };
}

/** A few commands anyone can use, one from each group in turn, so the card shows how much there is. */
function sampleCommands(config: TwitchChatConfig): string[] {
  const groups = buildSections(config, Date.now(), {
    minecraft: minecraftStatsUrl(process.env) !== null,
  })
    .map((section) => section.commands.filter((c) => !c.permission && c.name.length <= COMMAND_MAX))
    .filter((commands) => commands.length > 0);
  const names = new Set<string>();
  const most = Math.max(0, ...groups.map((commands) => commands.length));
  for (let i = 0; i < most; i++) {
    for (const commands of groups) {
      const name = commands[i]?.name;
      if (name) names.add(name);
      if (names.size === COMMANDS) return [...names];
    }
  }
  return [...names];
}

/** The first few emotes (the channel's own Twitch ones come first), in the size the CDNs call large. */
export function sampleEmotes(groups: EmoteGroup[] | null): PondCards['emotes'] {
  return (groups ?? [])
    .flatMap((group) => group.emotes)
    .slice(0, EMOTES)
    .map(({ name, url }) => ({
      name,
      url: url
        .replace(/^(https:\/\/static-cdn\.jtvnw\.net\/.+)\/2\.0$/, '$1/3.0')
        .replace(/^(https:\/\/cdn\.7tv\.app\/.+)\/2x\.webp$/, '$1/4x.webp')
        .replace(/^(https:\/\/cdn\.betterttv\.net\/.+)\/2x$/, '$1/3x'),
    }));
}

let memo: { guildId: string; at: number; podium: PondCards['podium'] } | null = null;

async function readPodium(guildId: string, ignored: string[], now: number) {
  const rows = await prisma.twitchViewer.findMany({
    where: { guildId, points: { gt: 0 }, login: { notIn: ignored } },
    orderBy: [{ points: 'desc' }, { login: 'asc' }],
    take: 3,
    select: { userId: true, login: true, displayName: true },
  });
  const avatars = await getTwitchAvatars(
    rows.map((row) => row.userId),
    now,
  );
  const podium = rows.map((row) => {
    const avatar = avatars.get(row.userId);
    return {
      name: row.displayName || row.login,
      avatar: avatar ? twitchAvatarAtSize(avatar, 150) : null,
    };
  });
  memo = { guildId, at: now, podium };
}

async function podium(
  guildId: string,
  ignored: string[],
  now: number,
): Promise<PondCards['podium']> {
  const known = () => (memo?.guildId === guildId ? memo.podium : []);
  if (memo?.guildId === guildId && now - memo.at < PODIUM_TTL_MS) return memo.podium;
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    readPodium(guildId, ignored, now).catch(() => undefined),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, PODIUM_BUDGET_MS);
    }),
  ]);
  clearTimeout(timer);
  return known();
}

/** The cards for the pages that are open. Never throws, and never holds the page up for long. */
export async function loadPondCards(
  source: {
    channel: string;
    guildId: string | null;
    pages: { key: string }[];
    cards: CardSettings | null;
  },
  now: number,
): Promise<PondCards> {
  const { channel, guildId, cards } = source;
  if (!guildId || !cards) return NO_CARDS;
  const open = (key: string) => source.pages.some((page) => page.key === key);
  return {
    podium: open('leaderboard') ? await podium(guildId, cards.ignored, now) : [],
    rewards: open('rewards') ? cards.rewards : [],
    commands: open('commands') ? cards.commands : [],
    // Only what is remembered already: the providers can take seconds.
    emotes: open('emotes') ? sampleEmotes(peekChannelEmotes(channel, now)) : [],
  };
}
