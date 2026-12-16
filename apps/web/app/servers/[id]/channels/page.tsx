import { guardGuildAccess } from '../../../../lib/auth-guards';
import { getGuildChannels } from '../../../../lib/discord-guild';
import { ChannelManager } from '../../../../components/channel-manager';
import { PageHeader } from '../../../../components/ui/page-header';

export const dynamic = 'force-dynamic';

export default async function ChannelsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await guardGuildAccess(id);
  const channels = await getGuildChannels(id);

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title="Channels"
        description={
          <>
            Select channels and delete them in bulk — handy for cleaning up after a raid or a
            template import. Deletions are permanent. Deleting a category leaves its channels in
            place (just uncategorized). Requires the bot to have{' '}
            <span className="text-[var(--color-fg-secondary)]">Manage Channels</span>.
          </>
        }
      />
      <ChannelManager guildId={id} channels={channels} />
    </div>
  );
}
