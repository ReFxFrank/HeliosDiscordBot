import { prisma } from '@refx/database';
import { suggestionsConfigSchema } from '@refx/shared';
import { guardGuildAccess } from '../../../../lib/auth-guards';
import { getGuildEntities } from '../../../../lib/discord-guild';
import { SuggestionsForm } from '../../../../components/suggestions-form';
import { GlassCard } from '../../../../components/ui/glass-card';
import { PageHeader } from '../../../../components/ui/page-header';

export const dynamic = 'force-dynamic';

export default async function SuggestionsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await guardGuildAccess(id);

  const [row, pending, { roles, channels }] = await Promise.all([
    prisma.guildModuleConfig.findUnique({
      where: { guildId_module: { guildId: id, module: 'SUGGESTIONS' } },
      select: { config: true },
    }),
    prisma.suggestion.count({ where: { guildId: id, status: 'PENDING' } }),
    getGuildEntities(id),
  ]);
  const initial = suggestionsConfigSchema.parse(row?.config ?? {});

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Suggestions"
        description={
          <>
            Members submit with <code className="font-mono">/suggest</code>; staff triage with{' '} <code className="font-mono">/suggestion</code>.{' '} <span className="font-mono text-[var(--color-fg-subtle)]">{pending} pending</span>
          </>
        }
      />
      <GlassCard className="p-5">
        <SuggestionsForm guildId={id} initial={initial} roles={roles} channels={channels} />
      </GlassCard>
    </div>
  );
}
