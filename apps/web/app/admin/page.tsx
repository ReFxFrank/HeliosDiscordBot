import Link from 'next/link';
import { prisma } from '@refx/database';
import { guardOwnerPage } from '../../lib/auth-guards';
import { MODULE_META, moduleGroup } from '../../lib/modules';
import { NightPage } from '../../components/dash/night-page';
import { PageHeader } from '../../components/ui/page-header';
import { AdminPanel, type BlacklistEntry } from '../../components/admin-panel';
import { AuditLog, type AuditEntry } from '../../components/discord/audit-log';
import { buttonClass } from '../../components/ui/button';

export const dynamic = 'force-dynamic';

export default async function AdminPage() {
  // Redirects non-owners (and signed-out users) to /servers before any query runs.
  await guardOwnerPage();

  const [totalServers, blacklistedCount, blacklistRows, flagRows, auditRows] = await Promise.all([
    prisma.guild.count(),
    prisma.blacklist.count(),
    prisma.blacklist.findMany({ orderBy: { createdAt: 'desc' }, take: 100 }),
    prisma.globalModuleFlag.findMany({ select: { module: true, enabled: true } }),
    // Global audit trail across every guild — owner-only surface. Dashboard
    // changes are still recorded per guild; clients have no audit page.
    prisma.dashboardAuditLog.findMany({
      orderBy: { createdAt: 'desc' },
      take: 100,
      include: { guild: { select: { name: true } } },
    }),
  ]);

  const features = MODULE_META.map((meta) => ({
    module: meta.module,
    name: meta.name,
    group: moduleGroup(meta.module),
  }));
  const disabledModules = (flagRows as { module: string; enabled: boolean }[])
    .filter((flag) => !flag.enabled)
    .map((flag) => flag.module);

  const blacklist: BlacklistEntry[] = (
    blacklistRows as {
      id: string;
      type: 'GUILD' | 'USER';
      targetId: string;
      reason: string | null;
      createdAt: Date;
    }[]
  ).map((entry) => ({
    id: entry.id,
    type: entry.type,
    targetId: entry.targetId,
    reason: entry.reason,
    createdAt: entry.createdAt.toISOString(),
  }));

  const auditEntries: AuditEntry[] = (
    auditRows as {
      id: string;
      guildId: string;
      userId: string;
      action: string;
      module: string | null;
      createdAt: Date;
      guild: { name: string | null } | null;
    }[]
  ).map((entry) => ({
    id: entry.id,
    guildId: entry.guildId,
    guildName: entry.guild?.name ?? null,
    userId: entry.userId,
    action: entry.action,
    module: entry.module,
    createdAt: entry.createdAt.toISOString().replace('T', ' ').slice(0, 16),
  }));

  return (
    <NightPage>
      <div className="pg-admin flex flex-col gap-6">
        <PageHeader
          title="Admin"
          description="Only the bot's owner can open this. What you change here changes for every server."
          actions={
            <>
              <dl className="facts">
                <div>
                  <dt>{totalServers === 1 ? 'server' : 'servers'}</dt>
                  <dd>{totalServers.toLocaleString()}</dd>
                </div>
                <div>
                  <dt>blacklisted</dt>
                  <dd>{blacklistedCount.toLocaleString()}</dd>
                </div>
              </dl>
              <Link href="/servers" prefetch={false} className={buttonClass('secondary', 'sm')}>
                Your servers
              </Link>
            </>
          }
        />

        <AdminPanel blacklist={blacklist} features={features} disabledModules={disabledModules}>
          <AuditLog entries={auditEntries} />
        </AdminPanel>
      </div>
    </NightPage>
  );
}
