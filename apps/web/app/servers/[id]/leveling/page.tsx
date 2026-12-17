import { prisma } from '@refx/database';
import { levelingConfigSchema, xpProgress } from '@refx/shared';
import { guardGuildAccess } from '../../../../lib/auth-guards';
import { getGuildEntities } from '../../../../lib/discord-guild';
import { LevelingForm } from '../../../../components/leveling-form';
import { EmptyState } from '../../../../components/ui/empty-state';
import { GlassCard } from '../../../../components/ui/glass-card';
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
      select: { userId: true, xp: true },
    }),
    getGuildEntities(id),
  ]);
  const initial = levelingConfigSchema.parse(row?.config ?? {});

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Leveling / XP"
        description={
          <>
            Text XP, announcements, and role rewards.
          </>
        }
      />

      <LevelingForm guildId={id} initial={initial} roles={roles} channels={channels} />

      <div>
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-[var(--color-fg)]">Top members</h3>
          <a
            href={dashboardHref(id, '/leaderboard')}
            className="text-xs font-medium text-[var(--color-accent)] hover:text-[var(--color-accent-hover)]"
          >
            See full leaderboard →
          </a>
        </div>
        <GlassCard className="divide-y divide-[var(--color-line-soft)] p-0">
          {top.length === 0 ? (
            <EmptyState compact title="No XP earned yet" description="Members show up here once they start chatting." />
          ) : (
            top.map((entry, index) => {
              const { level } = xpProgress(entry.xp);
              return (
                <div
                  key={entry.userId}
                  className="flex items-center justify-between px-4 py-2.5 text-sm"
                >
                  <span className="font-mono text-[var(--color-fg-subtle)]">#{index + 1}</span>
                  <span className="font-mono text-[var(--color-fg-secondary)]">{entry.userId}</span>
                  <span className="text-[var(--color-fg-secondary)]">Level {level}</span>
                  <span className="font-mono text-[var(--color-fg-muted)]">{entry.xp.toLocaleString()} XP</span>
                </div>
              );
            })
          )}
        </GlassCard>
      </div>
    </div>
  );
}
