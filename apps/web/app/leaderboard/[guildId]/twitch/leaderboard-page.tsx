import type { Metadata, Viewport } from 'next';
import { cache } from 'react';
import { notFound, permanentRedirect } from 'next/navigation';
import {
  BRAND,
  levelingConfigSchema,
  publicPagePath,
  twitchChatConfigSchema,
  viewerSiteOpen,
} from '@refx/shared';
import { prisma } from '@refx/database';
import { withoutDeckDevices } from '../../../../lib/deck-device-config';
import { getTwitchAvatars } from '../../../../lib/twitch-avatars';
import { publicPageAllowed } from '../../../../lib/public-rate-limit';
import {
  linkHome,
  publicCanonical,
  resolveGuildRoute,
  shortPathWithQuery,
  type GuildRoute,
  type SearchParams,
} from '../../../../lib/public-pages';
import { SlowDown } from '../../slow-down';
import { publicTheme, publicThemeViewport } from '../../../../components/twitch/public-theme';
import { twitchBoard } from '../../../../components/pond/leaderboard/model';
import {
  boardTabs,
  PondLeaderboard,
} from '../../../../components/pond/leaderboard/pond-leaderboard';
import { pondSite } from '../../../../components/pond/site';
import { TwitchLeaderboard, toView, type Sort, type ViewerRow } from './leaderboard-view';

/**
 * The public Twitch leaderboard, for both its addresses: the long
 * /leaderboard/<guild>/twitch (page.tsx) and the homepage channel's short
 * /leaderboard (app/leaderboard/page.tsx). See lib/public-pages.ts.
 */

/**
 * The server and its Twitch settings, only when the board is public (a
 * channel is linked, points are on and the board is public). Anything else
 * is a plain 404 that names nothing, so this page can't be used to find out
 * which servers use the bot or what a private server is called.
 */
const loadPublicBoard = cache(async (guildId: string) => {
  if (!/^\d{5,25}$/.test(guildId)) return null;
  const [guild, configRow] = await Promise.all([
    prisma.guild.findUnique({
      where: { id: guildId },
      select: { id: true, name: true, icon: true },
    }),
    prisma.guildModuleConfig.findUnique({
      where: { guildId_module: { guildId, module: 'TWITCH_CHAT' } },
      select: { config: true, enabled: true },
    }),
  ]);
  if (!guild) return null;
  const parsed = twitchChatConfigSchema.safeParse(configRow?.config ?? {});
  // Without the Frog Deck devices: a public page never sees them.
  const config = parsed.success ? withoutDeckDevices(parsed.data) : null;
  if (!config?.channel || !config.points.enabled || !config.points.publicLeaderboard) return null;
  return { guild, config, channel: config.channel, chatOn: configRow?.enabled ?? false };
});

/** The mobile browser bar in the page's colour (cream on the froggo theme). */
export async function leaderboardViewport(route: GuildRoute): Promise<Viewport> {
  if (!(await publicPageAllowed('leaderboard'))) return {};
  const board = (await resolveGuildRoute(route, loadPublicBoard))?.data;
  return publicThemeViewport(board?.channel);
}

export async function leaderboardMetadata(route: GuildRoute): Promise<Metadata> {
  if (!(await publicPageAllowed('leaderboard'))) {
    return { title: 'Twitch Leaderboard', robots: { index: false } };
  }
  const board = (await resolveGuildRoute(route, loadPublicBoard))?.data;
  if (!board) return { title: 'Twitch Leaderboard', robots: { index: false } };
  const name = board.guild.name ?? 'Server';
  return {
    title: `${name} Twitch Leaderboard`,
    description: `The Twitch points leaderboard for ${name}, powered by ${BRAND.name}.`,
    ...publicCanonical(
      publicPagePath('leaderboard', board.guild.id, board.channel, await linkHome(board.guild.id)),
    ),
  };
}

export async function LeaderboardPage({
  route,
  searchParams,
}: {
  route: GuildRoute;
  searchParams: SearchParams;
}) {
  const sort: Sort = searchParams.sort === 'watch' ? 'watch' : 'points';
  if (!(await publicPageAllowed('leaderboard'))) return <SlowDown />;
  const resolved = await resolveGuildRoute(route, loadPublicBoard);
  if (!resolved) notFound();
  if (resolved.action === 'redirect')
    permanentRedirect(shortPathWithQuery('leaderboard', searchParams));
  const { guild, config, channel, chatOn } = resolved.data;
  const guildId = guild.id;
  const currency = config.points.name;

  const rows: ViewerRow[] = await prisma.twitchViewer.findMany({
    where: {
      guildId,
      ...(sort === 'watch' ? { watchSeconds: { gt: 0 } } : { points: { gt: 0 } }),
      login: { notIn: config.points.ignored },
    },
    orderBy:
      sort === 'watch'
        ? [{ watchSeconds: 'desc' }, { login: 'asc' }]
        : [{ points: 'desc' }, { login: 'asc' }],
    take: 100,
    select: {
      userId: true,
      login: true,
      displayName: true,
      points: true,
      watchSeconds: true,
    },
  });

  const avatars = await getTwitchAvatars(rows.map((row) => row.userId));
  const viewers = rows.map((row, index) =>
    toView(row, index, sort, currency, avatars.get(row.userId)),
  );
  const home = await linkHome(guildId);

  if (publicTheme(channel) === 'froggo') {
    const path = (query?: { sort: Sort }) =>
      publicPagePath('leaderboard', guildId, channel, home, query);
    const [site, discord] = await Promise.all([
      pondSite({ page: 'leaderboard', guild, channel, config, home, chatOn }),
      discordBoardPublic(guildId),
    ]);
    return (
      <PondLeaderboard
        site={site}
        board={twitchBoard(viewers, rows, sort, currency)}
        tabs={boardTabs(
          sort,
          currency,
          { points: path(), watch: path({ sort: 'watch' }) },
          discord ? `/leaderboard/${guildId}` : null,
        )}
        lead={
          <>
            Ranked by {sort === 'watch' ? 'watch time' : currency}. The top 100 viewers of{' '}
            <a
              href={`https://twitch.tv/${encodeURIComponent(channel)}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              twitch.tv/{channel}
              <span className="sr"> (opens in a new tab)</span>
            </a>
          </>
        }
        // The shop closes with the chat module; the leaderboard stays up without it.
        shop={
          chatOn && viewerSiteOpen(config)
            ? {
                href: publicPagePath('rewards', guildId, channel, home),
                label: `Spend your ${currency}`,
              }
            : null
        }
      />
    );
  }

  return (
    <TwitchLeaderboard
      guild={guild}
      channel={channel}
      config={config}
      sort={sort}
      viewers={viewers}
      home={home}
    />
  );
}

/** Whether the server's Discord XP leaderboard is public, so there is a board to link to. */
async function discordBoardPublic(guildId: string): Promise<boolean> {
  const row = await prisma.guildModuleConfig.findUnique({
    where: { guildId_module: { guildId, module: 'LEVELING' } },
    select: { config: true },
  });
  const parsed = levelingConfigSchema.safeParse(row?.config ?? {});
  return parsed.success && parsed.data.publicLeaderboard;
}
