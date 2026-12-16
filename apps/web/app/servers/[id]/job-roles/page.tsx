import { prisma } from '@refx/database';
import { jobCatalogSchema, jobRolesConfigSchema } from '@refx/shared';
import { guardGuildAccess } from '../../../../lib/auth-guards';
import { getGuildEntities } from '../../../../lib/discord-guild';
import { JobRolesForm } from '../../../../components/job-roles-form';
import { PageHeader } from '../../../../components/ui/page-header';

export const dynamic = 'force-dynamic';

export default async function JobRolesPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await guardGuildAccess(id);

  const [row, catalogRow, synced, { roles, channels }] = await Promise.all([
    prisma.guildModuleConfig.findUnique({
      where: { guildId_module: { guildId: id, module: 'JOB_ROLES' } },
      select: { config: true, enabled: true },
    }),
    prisma.gameJobCatalog.findUnique({ where: { id: 'default' } }),
    prisma.gameJobSnapshot.count(),
    getGuildEntities(id),
  ]);
  const catalog = catalogRow ? jobCatalogSchema.safeParse(catalogRow.data) : null;

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Game Job Roles"
        description="Department and rank roles that follow each member’s in-game jobs. The city tells the bot whenever someone is hired, promoted, demoted or fired, and the roles change to match. Only the roles mapped here are ever touched."
      />
      <JobRolesForm
        guildId={id}
        initial={jobRolesConfigSchema.parse(row?.config ?? {})}
        enabled={Boolean(row?.enabled)}
        catalog={catalog?.success ? catalog.data.departments : []}
        catalogUpdatedAt={catalogRow?.updatedAt.toISOString() ?? null}
        syncedUsers={synced}
        roles={roles}
        channels={channels}
      />
    </div>
  );
}
