import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { prisma } from '@refx/database';
import { MinecraftControl } from '../../../../components/minecraft-control/control';
import { PageHeader } from '../../../../components/ui/page-header';
import { guardGuildAccess, isOwner } from '../../../../lib/auth-guards';
import { homeGuildId } from '../../../../lib/dashboard-paths';
import { isMinecraftAdminId } from '../../../../lib/minecraft-control-run';
import { loadMcView } from '../../../../lib/minecraft-control-view';
import { getRedis } from '../../../../lib/redis';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Minecraft server' };

/** The game server's page, for the homepage's own Discord server only. */
export default async function MinecraftServerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { session } = await guardGuildAccess(id);
  if (id !== homeGuildId()) notFound();

  const view = await loadMcView({ db: prisma, store: getRedis(), guildId: id });
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Minecraft server"
        description="Who is playing, how the server is doing, and what to do about it."
      />
      <MinecraftControl
        guildId={id}
        admin={isOwner(session) || isMinecraftAdminId(session.user?.id ?? '')}
        view={view}
      />
    </div>
  );
}
