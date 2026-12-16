import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Trophy } from 'lucide-react';
import { BRAND, levelingConfigSchema } from '@refx/shared';
import { prisma } from '@refx/database';
import { guildIconUrl } from '../../../lib/discord';
import { LeaderboardList, type LeaderboardRow } from '../../../components/leaderboard-list';
import { BrandMark } from '../../../components/ui/brand-mark';
import { Card } from '../../../components/ui/glass-card';
import { publicPageAllowed } from '../../../lib/public-rate-limit';
import { SlowDown } from '../slow-down';

export const dynamic = 'force-dynamic';

/**
 * The server, only when its leaderboard is public. A private (or unknown)
 * one is a plain 404 that names nothing, so this page can't be used to find
 * out which servers use the bot or what a private server is called.
 */
async function loadPublicGuild(guildId: string) {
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
          <span className="text-sm font-medium text-[var(--color-fg-muted)]">{BRAND.community}</span>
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
            <p className="text-sm text-[var(--color-fg-muted)]">Ranked by total XP · top 100 members</p>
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
