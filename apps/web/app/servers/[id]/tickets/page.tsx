import { prisma } from '@refx/database';
import { ticketsConfigSchema } from '@refx/shared';
import { guardGuildAccess } from '../../../../lib/auth-guards';
import { getGuildEntities } from '../../../../lib/discord-guild';
import { TicketsForm } from '../../../../components/tickets-form';
import { PageHeader } from '../../../../components/ui/page-header';

export const dynamic = 'force-dynamic';

export default async function TicketsConfigPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await guardGuildAccess(id);

  const [row, openCount, { roles, channels }] = await Promise.all([
    prisma.guildModuleConfig.findUnique({
      where: { guildId_module: { guildId: id, module: 'TICKETS' } },
      select: { config: true },
    }),
    prisma.ticket.count({ where: { guildId: id, status: 'OPEN' } }),
    getGuildEntities(id),
  ]);
  const initial = ticketsConfigSchema.parse(row?.config ?? {});

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Tickets"
        description={
          <>
            Private support channels: ticket types, opening questions, claiming, transcripts and
            auto-close.{' '}
            <span className="font-mono text-[var(--color-fg-subtle)]">{openCount} open</span>
          </>
        }
      />
      <TicketsForm guildId={id} initial={initial} roles={roles} channels={channels} />
    </div>
  );
}
