import { overlayLinkKey, prisma } from '@refx/database';
import { headers } from 'next/headers';
import { loadTwitchPage } from '../../../../../lib/twitch-page';
import { CountersEditor } from '../../../../../components/twitch/data-editors';
import { PageHeader } from '../../../../../components/twitch/ui';

export const dynamic = 'force-dynamic';

export default async function TwitchCountersPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { config } = await loadTwitchPage(id);
  const rows = await prisma.twitchCounter.findMany({
    where: { guildId: id },
    orderBy: { name: 'asc' },
  });
  const names = new Map(config.commands.map((c) => [`cmd:${c.id}`, `cmd:!${c.name}`]));
  const host = (await headers()).get('host') ?? '';
  const base = (process.env.AUTH_URL ?? `https://${host}`).replace(/\/+$/, '');
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Counters">
        Named counters for things like deaths or wins. In responses, $(count deaths) adds one and
        $(getcount deaths) just shows it. Pick a counter to set it, reset it or put it on stream.
      </PageHeader>
      <CountersEditor
        guildId={id}
        overlayUrl={`${base}/overlay/counter/${await overlayLinkKey(id, 'counters')}`}
        counters={rows.map((r) => ({
          name: r.name,
          label: names.get(r.name) ?? r.name,
          value: r.value,
          resetEachStream: r.resetEachStream,
        }))}
      />
    </div>
  );
}
