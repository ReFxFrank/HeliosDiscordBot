import { prisma } from '@refx/database';
import { starboardConfigSchema } from '@refx/shared';
import { guardGuildAccess } from '../../../../lib/auth-guards';
import { getGuildEntities } from '../../../../lib/discord-guild';
import { StarboardForm } from '../../../../components/starboard-form';
import { GlassCard } from '../../../../components/ui/glass-card';
import { PageHeader } from '../../../../components/ui/page-header';

export const dynamic = 'force-dynamic';

export default async function StarboardConfigPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await guardGuildAccess(id);

  const [row, { channels }] = await Promise.all([
    prisma.guildModuleConfig.findUnique({
      where: { guildId_module: { guildId: id, module: 'STARBOARD' } },
      select: { config: true },
    }),
    getGuildEntities(id),
  ]);
  const initial = starboardConfigSchema.parse(row?.config ?? {});

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Starboard"
        description={
          <>
            Highlight messages that reach a star threshold.
          </>
        }
      />
      <GlassCard className="p-5">
        <StarboardForm guildId={id} initial={initial} channels={channels} />
      </GlassCard>
    </div>
  );
}
