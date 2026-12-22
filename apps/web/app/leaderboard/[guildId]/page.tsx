import type { Metadata, Viewport } from 'next';
import { cache } from 'react';
import { notFound } from 'next/navigation';
import { Trophy } from 'lucide-react';
import {
  BRAND,
  levelingConfigSchema,
  publicPagePath,
  twitchChatConfigSchema,
  viewerSiteOpen,
} from '@refx/shared';
import { prisma } from '@refx/database';
import { guildIconUrl } from '../../../lib/discord';
import { LeaderboardList, type LeaderboardRow } from '../../../components/leaderboard-list';
import { BrandMark } from '../../../components/ui/brand-mark';
import { Card } from '../../../components/ui/glass-card';
import { publicPageAllowed } from '../../../lib/public-rate-limit';
import { withoutDeckDevices } from '../../../lib/deck-device-config';
import { linkHome } from '../../../lib/public-pages';
import { publicTheme, publicThemeViewport } from '../../../components/twitch/public-theme';
import { discordBoard } from '../../../components/pond/leaderboard/model';
import { boardTabs, PondLeaderboard } from '../../../components/pond/leaderboard/pond-leaderboard';
import { pondSite } from '../../../components/pond/site';
import { SlowDown } from '../slow-down';

export const dynamic = 'force-dynamic';

/**
 * The server, only when its leaderboard is public. A private (or unknown)
 * one is a plain 404 that names nothing, so this page can't be used to find
 * out which servers use the bot or what a private server is called.
 */
const loadPublicGuild = cache(async (guildId: string) => {
  if (!/^\d{5,25}$/.test(guildId)) return null;
  const [guild, configRow] = await Promise.all([
    prisma.guild.findUnique({
      where: { id: guildId },
      select: { id: true, name: true, icon: true },
    }),
    prisma.guildModuleConfig.findUnique({
      where: { guildId_module: { guildId, module: 'LEVELING' } },
      select: { config: true },
    }),
  ]);
  if (!guild) return null;
  const parsed = levelingConfigSchema.safeParse(configRow?.config ?? {});
  return parsed.success && parsed.data.publicLeaderboard ? guild : null;
});

/**
 * The homepage channel's Twitch settings, only for the server that channel
 * belongs to and only when its look is the pond's: that server's board gets
 * the site's frame, every other server's keeps the plain page.
 */
const loadPond = cache(async (guildId: string) => {
  const home = await linkHome(guildId);
  if (!home || publicTheme(home) !== 'froggo') return null;
  const row = await prisma.guildModuleConfig.findUnique({
    where: { guildId_module: { guildId, module: 'TWITCH_CHAT' } },
    select: { config: true, enabled: true },
  });
  const parsed = twitchChatConfigSchema.safeParse(row?.config ?? {});
  if (!parsed.success || parsed.data.channel?.toLowerCase() !== home) return null;
  // Without the Frog Deck devices: a public page never sees them.
  const config = withoutDeckDevices(parsed.data);
  return { home, config, chatOn: row?.enabled ?? false };
});

export async function generateViewport({
  params,
}: {
  params: Promise<{ guildId: string }>;
}): Promise<Viewport> {
  const { guildId } = await params;
  if (!(await publicPageAllowed('leaderboard'))) return {};
  if (!(await loadPublicGuild(guildId))) return {};
  return publicThemeViewport((await loadPond(guildId))?.home);
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ guildId: string }>;
}): Promise<Metadata> {
  const { guildId } = await params;
  if (!(await publicPageAllowed('leaderboard')))
    return { title: 'Leaderboard', robots: { index: false } };
  const guild = await loadPublicGuild(guildId);
  if (!guild) return { title: 'Leaderboard', robots: { index: false } };
  const name = guild.name ?? 'Server';
  return {
    title: `${name} Leaderboard`,
    description: `The XP leaderboard for ${name}, powered by ${BRAND.name}.`,
  };
}

export default async function PublicLeaderboardPage({
  params,
}: {
  params: Promise<{ guildId: string }>;
}) {
  const { guildId } = await params;
  if (!(await publicPageAllowed('leaderboard'))) return <SlowDown />;
  const guild = await loadPublicGuild(guildId);
  if (!guild) notFound();

  const rows = (await prisma.userLevel.findMany({
    where: { guildId },
    orderBy: { xp: 'desc' },
    take: 100,
    select: {
      userId: true,
      xp: true,
      username: true,
      avatar: true,
      messages: true,
      voiceMinutes: true,
    },
    // Cast: the generated client gains username/avatar after `prisma generate`.
  })) as unknown as LeaderboardRow[];

  const pond = await loadPond(guildId);
  if (pond) {
    const { home, config, chatOn } = pond;
    // The Twitch board is only linked while it is public itself.
    const twitch =
      config.points.enabled && config.points.publicLeaderboard
        ? {
            points: publicPagePath('leaderboard', guildId, home, home),
            watch: publicPagePath('leaderboard', guildId, home, home, { sort: 'watch' }),
          }
        : null;
    const site = await pondSite({
      page: 'leaderboard',
      guild,
      channel: home,
      config,
      home,
      chatOn,
    });
    // The menu's "Leaderboard" is the Twitch one; while that is closed, it is this page.
    const tabs = site.tabs.map((tab) =>
      tab.key !== 'leaderboard'
        ? tab
        : twitch
          ? { ...tab, current: 'true' as const }
          : { ...tab, href: `/leaderboard/${guildId}` },
    );
    return (
      <PondLeaderboard
        site={{ ...site, tabs }}
        board={discordBoard(rows)}
        tabs={boardTabs('xp', config.points.name, twitch, `/leaderboard/${guildId}`)}
        lead={`Ranked by total XP. The top 100 members of ${guild.name ?? 'this server'} on Discord.`}
        shop={
          chatOn && viewerSiteOpen(config)
            ? {
                href: publicPagePath('rewards', guildId, home, home),
                label: `Spend your ${config.points.name}`,
              }
            : null
        }
      />
    );
  }

  const iconUrl = guildIconUrl(guild.id, guild.icon, 128);

  return (
    <div className="min-h-screen px-4 py-10 sm:px-6">
      <div className="mx-auto flex max-w-3xl flex-col gap-6">
        {/* Header */}
        <header className="flex items-center justify-between gap-3">
          <span className="flex items-center gap-2 font-semibold tracking-tight text-[var(--color-fg)]">
            <BrandMark size={26} />
            {BRAND.name}
          </span>
          <span className="text-sm font-medium text-[var(--color-fg-muted)]">
            {BRAND.community}
          </span>
        </header>

        {/* Guild banner */}
        <Card className="flex items-center gap-4 p-5">
          {iconUrl ? (
            <img
              src={iconUrl}
              alt=""
              aria-hidden
              className="h-16 w-16 shrink-0 rounded-2xl ring-1 ring-[var(--color-line)]"
            />
          ) : (
            <span className="grid h-16 w-16 shrink-0 place-items-center rounded-2xl bg-[var(--color-surface-raised)] text-xl font-semibold text-[var(--color-fg-muted)]">
              {(guild.name ?? '?').slice(0, 2).toUpperCase()}
            </span>
          )}
          <div className="min-w-0">
            <h1 className="flex items-center gap-2 text-xl font-semibold text-[var(--color-fg)] sm:text-2xl">
              <Trophy className="h-5 w-5 text-[var(--color-gold)]" />
              {guild.name ?? 'Server'} Leaderboard
            </h1>
            <p className="text-sm text-[var(--color-fg-muted)]">
              Ranked by total XP · top 100 members
            </p>
          </div>
        </Card>

        <LeaderboardList rows={rows} />

        <footer className="pt-2 text-center text-xs text-[var(--color-fg-subtle)]">
          Powered by <span className="text-[var(--color-fg-muted)]">{BRAND.name}</span>
        </footer>
      </div>
    </div>
  );
}
