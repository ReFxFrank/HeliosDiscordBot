import { prisma } from '@refx/database';
import { automodConfigSchema } from '@refx/shared';
import { guardGuildAccess } from '../../../../lib/auth-guards';
import { getGuildEntities } from '../../../../lib/discord-guild';
import { AutomodForm } from '../../../../components/automod-form';
import { GlassCard } from '../../../../components/ui/glass-card';
import { PageHeader } from '../../../../components/ui/page-header';

export const dynamic = 'force-dynamic';

export default async function AutomodPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await guardGuildAccess(id);

  const [row, { roles, channels }] = await Promise.all([
    prisma.guildModuleConfig.findUnique({
      where: { guildId_module: { guildId: id, module: 'AUTOMOD' } },
      select: { config: true },
    }),
    getGuildEntities(id),
  ]);
  const initial = automodConfigSchema.parse(row?.config ?? {});

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Auto-moderation"
        description="Filter messages for invites, links, spam, mass mentions, caps, and blocked words — plus raid protection and a button verification gate."
      />
      <GlassCard className="p-5">
        <AutomodForm guildId={id} initial={initial} roles={roles} channels={channels} />
      </GlassCard>
    </div>
  );
}
