import { prisma } from '@refx/database';
import { guardGuildAccess } from '../../../../lib/auth-guards';
import { getApplicationCommands } from '../../../../lib/discord-commands';
import { CommandToggles } from '../../../../components/command-toggles';
import { Card } from '../../../../components/ui/glass-card';
import { EmptyState } from '../../../../components/ui/empty-state';
import { PageHeader } from '../../../../components/ui/page-header';

export const dynamic = 'force-dynamic';

export default async function SlashCommandsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await guardGuildAccess(id);

  const [commands, guild] = await Promise.all([
    getApplicationCommands(),
    prisma.guild.findUnique({ where: { id }, select: { disabledCommands: true } }),
  ]);
  const disabled = guild?.disabledCommands ?? [];

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Slash Commands"
        description="Turn individual commands on or off for this server. A disabled command refuses everyone — moderators included — within ~1s of the change."
      />
      {commands === null ? (
        <Card>
          <EmptyState
            art="pad"
            title="Couldn't reach Discord"
            description="Couldn't load the command list. Check that the bot token is configured, then reload."
          />
        </Card>
      ) : commands.length === 0 ? (
        <Card>
          <EmptyState
            title="No commands registered yet"
            description={
              <>
                Run the deploy step (<code className="font-mono">pnpm deploy:commands</code>) and
                reload.
              </>
            }
          />
        </Card>
      ) : (
        <CommandToggles guildId={id} commands={commands} initialDisabled={disabled} />
      )}
    </div>
  );
}
