import { prisma } from '@refx/database';
import { levelingConfigSchema } from '@refx/shared';
import { guardGuildAccess } from '../../../../lib/auth-guards';
import { getGuildEntities } from '../../../../lib/discord-guild';
import { LevelingForm } from '../../../../components/leveling-form';
import type { LeaderboardRow } from '../../../../components/leaderboard-list';
import { MemberTable } from '../../../../components/discord/member-table';
import { buttonClass } from '../../../../components/ui/button';
import { PageHeader } from '../../../../components/ui/page-header';
import { dashboardHref } from '../../../../lib/dashboard-paths';

export const dynamic = 'force-dynamic';

export default async function LevelingConfigPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await guardGuildAccess(id);

  const [row, top, { roles, channels }] = await Promise.all([
    prisma.guildModuleConfig.findUnique({
      where: { guildId_module: { guildId: id, module: 'LEVELING' } },
      select: { config: true },
    }),
    prisma.userLevel.findMany({
      where: { guildId: id },
      orderBy: { xp: 'desc' },
      take: 10,
      select: {
        userId: true,
        xp: true,
        username: true,
        avatar: true,
        messages: true,
        voiceMinutes: true,
      },
    }),
    getGuildEntities(id),
  ]);
  const initial = levelingConfigSchema.parse(row?.config ?? {});

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Leveling / XP"
        description={<>Text XP, announcements, and role rewards.</>}
      />

      <LevelingForm guildId={id} initial={initial} roles={roles} channels={channels} />

      <section className="flex flex-col gap-3" aria-label="Top members">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="n-h2">Top of the leaderboard</h2>
          <a href={dashboardHref(id, '/leaderboard')} className={buttonClass('secondary', 'sm')}>
            See full leaderboard
          </a>
        </div>
        <MemberTable rows={top as unknown as LeaderboardRow[]} />
      </section>
    </div>
  );
}
