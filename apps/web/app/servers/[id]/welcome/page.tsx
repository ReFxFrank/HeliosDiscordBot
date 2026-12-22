import { prisma } from '@refx/database';
import { welcomeConfigSchema } from '@refx/shared';
import { guardGuildAccess } from '../../../../lib/auth-guards';
import { getGuildEntities } from '../../../../lib/discord-guild';
import { WelcomeForm } from '../../../../components/welcome-form';
import { PageHeader } from '../../../../components/ui/page-header';

export const dynamic = 'force-dynamic';

export default async function WelcomeConfigPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { guilds } = await guardGuildAccess(id);
  const serverName = guilds.find((g) => g.id === id)?.name;

  const [row, { roles, channels }] = await Promise.all([
    prisma.guildModuleConfig.findUnique({
      where: { guildId_module: { guildId: id, module: 'WELCOME' } },
      select: { config: true },
    }),
    getGuildEntities(id),
  ]);
  const initial = welcomeConfigSchema.parse(row?.config ?? {});

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Welcome &amp; Leave"
        description={
          <>Greet new members and announce departures. Saved changes reach the bot in ~1s.</>
        }
      />
      <WelcomeForm
        guildId={id}
        initial={initial}
        roles={roles}
        channels={channels}
        serverName={serverName}
      />
    </div>
  );
}
