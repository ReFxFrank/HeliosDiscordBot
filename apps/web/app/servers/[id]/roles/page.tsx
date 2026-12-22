import { prisma } from '@refx/database';
import type { RolePanelOption } from '@refx/shared';
import { guardGuildAccess } from '../../../../lib/auth-guards';
import { getGuildEntities } from '../../../../lib/discord-guild';
import { RolePanels, type PanelSummary } from '../../../../components/role-panels';
import { PageHeader } from '../../../../components/ui/page-header';

export const dynamic = 'force-dynamic';

export default async function RolesPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await guardGuildAccess(id);

  const [rows, { roles, channels }] = await Promise.all([
    prisma.reactionRolePanel.findMany({
      where: { guildId: id },
      orderBy: { createdAt: 'desc' },
    }),
    getGuildEntities(id),
  ]);
  const panels: PanelSummary[] = rows.map((panel) => ({
    id: panel.id,
    title: panel.title,
    description: panel.description,
    mode: panel.mode,
    type: panel.type,
    channelId: panel.channelId,
    messageId: panel.messageId,
    options: panel.options as RolePanelOption[],
  }));

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Self-assignable roles"
        description={
          <>
            Button and select-menu role panels. Creating a panel posts it to the channel; editing
            one updates the posted message in place.
          </>
        }
      />
      <RolePanels guildId={id} panels={panels} roles={roles} channels={channels} />
    </div>
  );
}
