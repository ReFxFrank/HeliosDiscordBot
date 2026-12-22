import { prisma } from '@refx/database';
import { moderationConfigSchema } from '@refx/shared';
import { guardGuildAccess } from '../../../../lib/auth-guards';
import { getGuildEntities } from '../../../../lib/discord-guild';
import { ModerationForm } from '../../../../components/moderation-form';
import { PageHeader } from '../../../../components/ui/page-header';

export const dynamic = 'force-dynamic';

export default async function ModerationConfigPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  await guardGuildAccess(id);

  const [row, { roles, channels }] = await Promise.all([
    prisma.guildModuleConfig.findUnique({
      where: { guildId_module: { guildId: id, module: 'MODERATION' } },
      select: { config: true },
    }),
    getGuildEntities(id),
  ]);
  const initial = moderationConfigSchema.parse(row?.config ?? {});

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Moderation"
        description={
          <>
            Roles, immunity, logging, ban behavior, and warn escalation. Saved changes reach the bot
            in ~1s.
          </>
        }
      />
      <ModerationForm guildId={id} initial={initial} roles={roles} channels={channels} />
    </div>
  );
}
