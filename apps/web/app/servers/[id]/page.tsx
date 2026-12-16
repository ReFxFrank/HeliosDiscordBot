import { prisma } from '@refx/database';
import { MODULES } from '@refx/shared';
import { guardGuildAccess } from '../../../lib/auth-guards';
import { MODULE_META } from '../../../lib/modules';
import { OverviewView } from '../../../components/overview-view';

export const dynamic = 'force-dynamic';

export default async function OverviewPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await guardGuildAccess(id);

  const [guild, configs, caseCount, recentCases] = await Promise.all([
    prisma.guild.findUnique({ where: { id } }),
    prisma.guildModuleConfig.findMany({
      where: { guildId: id },
      select: { module: true, enabled: true },
    }),
    prisma.moderationCase.count({ where: { guildId: id } }),
    prisma.moderationCase.findMany({
      where: { guildId: id },
      orderBy: { createdAt: 'desc' },
      take: 5,
      select: { caseNumber: true, type: true, targetId: true, createdAt: true },
    }),
  ]);
  // Kept out of the Promise.all above so the (stale-client) globalModuleFlag
  // type can't degrade the other results to `any`.
  const flagRows = await prisma.globalModuleFlag.findMany({
    where: { enabled: false },
    select: { module: true },
  });

  const disabledModules = (flagRows as { module: string }[]).map((f) => f.module);
  // Plain object so it serializes into the client <ModuleGrid />.
  const enabled: Record<string, boolean> = Object.fromEntries(
    configs.map((c) => [c.module, c.enabled]),
  );
  // Rows for removed legacy modules (dead Prisma enum values) don't count.
  const enabledCount = configs.filter(
    (c) => c.enabled && (MODULES as readonly string[]).includes(c.module),
  ).length;

  return (
    <OverviewView
      guildId={id}
      guildName={guild?.name ?? null}
      memberCount={guild?.memberCount ?? 0}
      enabled={enabled}
      disabledModules={disabledModules}
      enabledCount={enabledCount}
      moduleTotal={MODULE_META.length}
      caseCount={caseCount}
      recentCases={recentCases.map((c) => ({ ...c, type: String(c.type) }))}
      showQuickSetup={guild?.setupCompletedAt == null}
    />
  );
}
