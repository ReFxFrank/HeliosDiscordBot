import { prisma } from '@refx/database';
import { pollsConfigSchema } from '@refx/shared';
import { guardGuildAccess } from '../../../../lib/auth-guards';
import { PollsForm } from '../../../../components/polls-form';
import { PageHeader } from '../../../../components/ui/page-header';

export const dynamic = 'force-dynamic';

export default async function PollsConfigPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await guardGuildAccess(id);

  const row = await prisma.guildModuleConfig.findUnique({
    where: { guildId_module: { guildId: id, module: 'POLLS' } },
    select: { config: true },
  });
  const initial = pollsConfigSchema.parse(row?.config ?? {});

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Polls"
        description={
          <>
            Appearance and defaults for <span className="font-mono text-[var(--color-fg-subtle)]">/poll</span> and <span className="font-mono text-[var(--color-fg-subtle)]">/vote</span>. Saved changes reach the bot in ~1s.
          </>
        }
      />
      <PollsForm guildId={id} initial={initial} />
    </div>
  );
}
