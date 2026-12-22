import Link from 'next/link';
import { ArrowLeft, ExternalLink, Trophy } from 'lucide-react';
import { prisma } from '@refx/database';
import { levelingConfigSchema } from '@refx/shared';
import { guardGuildAccess } from '../../../../lib/auth-guards';
import { PageHeader } from '../../../../components/ui/page-header';
import { buttonClass } from '../../../../components/ui/button';
import type { LeaderboardRow } from '../../../../components/leaderboard-list';
import { MemberTable } from '../../../../components/discord/member-table';
import { dashboardHref } from '../../../../lib/dashboard-paths';

export const dynamic = 'force-dynamic';

export default async function LeaderboardPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { guilds } = await guardGuildAccess(id);
  const guildName = guilds.find((g) => g.id === id)?.name ?? 'Server';

  const [rows, configRow] = await Promise.all([
    prisma.userLevel.findMany({
      where: { guildId: id },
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
    }),
    prisma.guildModuleConfig.findUnique({
      where: { guildId_module: { guildId: id, module: 'LEVELING' } },
      select: { config: true },
    }),
  ]);
  const isPublic = levelingConfigSchema.parse(configRow?.config ?? {}).publicLeaderboard;
  // Cast: the generated client picks up username/avatar after `prisma generate`.
  const leaderboard = rows as unknown as LeaderboardRow[];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={
          <span className="flex items-center gap-2">
            <Trophy className="h-6 w-6 text-[var(--color-gold)]" /> {guildName} Leaderboard
          </span>
        }
        description="Ranked by total XP earned. Top 100 members."
        actions={
          <>
            {isPublic && (
              <a
                href={`/leaderboard/${id}`}
                target="_blank"
                rel="noopener noreferrer"
                className={buttonClass('secondary')}
              >
                <ExternalLink className="h-4 w-4" /> Public page
              </a>
            )}
            <Link href={dashboardHref(id, '/leveling')} className={buttonClass('secondary')}>
              <ArrowLeft className="h-4 w-4" /> Leveling
            </Link>
          </>
        }
      />

      <MemberTable rows={leaderboard} />
    </div>
  );
}
