import { prisma } from '@refx/database';
import { autoroleConfigSchema } from '@refx/shared';
import { guardGuildAccess } from '../../../../lib/auth-guards';
import { getGuildEntities } from '../../../../lib/discord-guild';
import { AutoroleForm } from '../../../../components/autorole-form';
import { GlassCard } from '../../../../components/ui/glass-card';
import { PageHeader } from '../../../../components/ui/page-header';

export const dynamic = 'force-dynamic';

export default async function AutoroleConfigPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await guardGuildAccess(id);

  const [row, { roles }] = await Promise.all([
    prisma.guildModuleConfig.findUnique({
      where: { guildId_module: { guildId: id, module: 'AUTOROLE' } },
      select: { config: true },
    }),
    getGuildEntities(id),
  ]);
  const initial = autoroleConfigSchema.parse(row?.config ?? {});

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Autoroles"
        description="Roles automatically granted when a member joins."
      />
      <GlassCard className="p-5">
        <AutoroleForm guildId={id} initial={initial} roles={roles} />
      </GlassCard>
    </div>
  );
}
