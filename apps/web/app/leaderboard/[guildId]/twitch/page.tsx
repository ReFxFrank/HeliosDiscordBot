import type { Metadata, Viewport } from 'next';
import { cache } from 'react';
import { notFound } from 'next/navigation';
import { BRAND, twitchChatConfigSchema } from '@refx/shared';
import { prisma } from '@refx/database';
import { getTwitchAvatars } from '../../../../lib/twitch-avatars';
import { publicPageAllowed } from '../../../../lib/public-rate-limit';
import { SlowDown } from '../../slow-down';
import { publicThemeViewport } from '../../../../components/twitch/public-theme';
import { TwitchLeaderboard, toView, type Sort, type ViewerRow } from './leaderboard-view';
import './leaderboard.css';

export const dynamic = 'force-dynamic';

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
  const config = parsed.success ? parsed.data : null;
  if (!config?.channel || !config.points.enabled || !config.points.publicLeaderboard) return null;
  return { guild, config, channel: config.channel, chatOn: configRow?.enabled ?? false };
});

/** The mobile browser bar in the page's colour (cream on the froggo theme). */
export async function generateViewport({
  params,
}: {
  params: Promise<{ guildId: string }>;
}): Promise<Viewport> {
  if (!(await publicPageAllowed('leaderboard'))) return {};
  const board = await loadPublicBoard((await params).guildId);
  return publicThemeViewport(board?.channel);
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ guildId: string }>;
}): Promise<Metadata> {
  const { guildId } = await params;
  if (!(await publicPageAllowed('leaderboard'))) {
    return { title: 'Twitch Leaderboard', robots: { index: false } };
  }
  const board = await loadPublicBoard(guildId);
  if (!board) return { title: 'Twitch Leaderboard', robots: { index: false } };
  const name = board.guild.name ?? 'Server';
  return {
    title: `${name} Twitch Leaderboard`,
    description: `The Twitch points leaderboard for ${name}, powered by ${BRAND.name}.`,
  };
}

export default async function PublicTwitchLeaderboardPage({
  params,
  searchParams,
}: {
  params: Promise<{ guildId: string }>;
  searchParams: Promise<{ sort?: string }>;
}) {
  const { guildId } = await params;
  const sort: Sort = (await searchParams).sort === 'watch' ? 'watch' : 'points';
  if (!(await publicPageAllowed('leaderboard'))) return <SlowDown />;
  const board = await loadPublicBoard(guildId);
  if (!board) notFound();
  const { guild, config, channel, chatOn } = board;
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
  return (
    <TwitchLeaderboard
      guild={guild}
      channel={channel}
      config={config}
      sort={sort}
      viewers={viewers}
      chatOn={chatOn}
    />
  );
}
