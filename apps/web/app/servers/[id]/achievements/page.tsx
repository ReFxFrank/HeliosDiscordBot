import { prisma } from '@refx/database';
import { achievementsConfigSchema } from '@refx/shared';
import { guardGuildAccess } from '../../../../lib/auth-guards';
import { getGuildEntities } from '../../../../lib/discord-guild';
import { AchievementsForm } from '../../../../components/achievements-form';
import { PageHeader } from '../../../../components/ui/page-header';

export const dynamic = 'force-dynamic';

export default async function AchievementsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await guardGuildAccess(id);

  const [row, { roles, channels }] = await Promise.all([
    prisma.guildModuleConfig.findUnique({
      where: { guildId_module: { guildId: id, module: 'ACHIEVEMENTS' } },
      select: { config: true },
    }),
    getGuildEntities(id),
  ]);
  const initial = achievementsConfigSchema.parse(row?.config ?? {});

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Achievements"
        description="Milestone rewards for level, messages, and voice time."
      />
      <AchievementsForm guildId={id} initial={initial} roles={roles} channels={channels} />
    </div>
  );
}
