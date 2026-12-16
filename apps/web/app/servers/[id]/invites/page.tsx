import { prisma } from '@refx/database';
import { inviteTrackingConfigSchema } from '@refx/shared';
import { guardGuildAccess } from '../../../../lib/auth-guards';
import { getGuildEntities } from '../../../../lib/discord-guild';
import { InviteTrackingForm } from '../../../../components/invite-tracking-form';
import { GlassCard } from '../../../../components/ui/glass-card';
import { PageHeader } from '../../../../components/ui/page-header';

export const dynamic = 'force-dynamic';

export default async function InvitesPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await guardGuildAccess(id);

  const [row, tracked, { roles, channels }] = await Promise.all([
    prisma.guildModuleConfig.findUnique({
      where: { guildId_module: { guildId: id, module: 'INVITE_TRACKING' } },
      select: { config: true },
    }),
    prisma.inviteUse.count({ where: { guildId: id, inviterId: { not: null } } }),
    getGuildEntities(id),
  ]);
  const initial = inviteTrackingConfigSchema.parse(row?.config ?? {});

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Invite tracking"
        description={
          <>
            See who invited whom and a leaderboard via <code className="font-mono">/invites</code>.{' '}
            <span className="font-mono text-[var(--color-fg-muted)]">{tracked} attributed</span>
          </>
        }
      />
      <GlassCard className="p-5">
        <InviteTrackingForm guildId={id} initial={initial} roles={roles} channels={channels} />
      </GlassCard>
    </div>
  );
}
